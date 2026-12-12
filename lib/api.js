// Całe API systemu rezerwacji w stylu fetch (Request -> Response).
// Ten sam kod działa w Netlify Functions (netlify/functions/api.mjs) i lokalnie (server.js).
// Magazyn danych jest wymienny: Netlify Blobs albo plik JSON (lib/storage.js).
import { randomBytes, createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { createScheduler, isDate, isTime, addDays, nowLocal } from './schedule.js';

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const json = (status, body, headers = {}) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
});

const STATUSES = ['nowa', 'potwierdzona', 'zakonczona', 'anulowana'];
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const SESSION_S = 12 * 3600;
const emptyDb = () => ({ nextId: 1, bookings: [], blocks: [] });

export function createApi({ business, services, storage, ownerPassword, sessionSecret }) {
  const sched = createScheduler(business, services);
  const secret = sessionSecret || (ownerPassword ? createHash('sha256').update(`dz-session:${ownerPassword}`).digest('hex') : null);
  const loginAttempts = new Map(); // best-effort w obrębie jednej instancji

  // ---------- dane ----------
  async function read() {
    const r = await storage.read();
    return r?.db ? r : { db: emptyDb(), version: null };
  }
  /** Odczyt -> zmiana -> zapis warunkowy; przy równoczesnym zapisie powtarza od nowa. */
  async function transaction(fn) {
    for (let attempt = 0; attempt < 6; attempt++) {
      const { db, version } = await read();
      const result = fn(db);
      if (await storage.write(db, version)) return result;
      await new Promise((r) => setTimeout(r, 40 + Math.random() * 120));
    }
    throw new HttpError(503, 'Serwer jest chwilowo zajęty. Spróbuj ponownie.');
  }

  const busyOf = (db, exceptId = -1) => [
    ...db.bookings.filter((b) => b.status !== 'anulowana' && b.id !== exceptId),
    ...db.blocks,
  ].map((b) => ({ start: b.start, end: b.end }));

  function newCode(db) {
    for (;;) {
      const code = [...randomBytes(6)].map((b) => ALPHABET[b % ALPHABET.length]).join('');
      if (!db.bookings.some((b) => b.code === code)) return code;
    }
  }

  function addBooking(db, { q, start, end, customer, status, source }) {
    const booking = {
      id: db.nextId++, code: newCode(db), created_at: nowLocal(business.timezone), start, end,
      services: q.services, car_size: q.size.id, price: q.price, duration_min: q.durationMin,
      name: customer.name, phone: customer.phone, email: customer.email, car: customer.car, notes: customer.notes,
      status, owner_notes: null, source,
    };
    db.bookings.push(booking);
    return booking;
  }

  // ---------- walidacja ----------
  function cleanText(v, max, required, label) {
    const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
    if (required && !s) throw new HttpError(422, `Uzupełnij pole: ${label}.`);
    if (s.length > max) throw new HttpError(422, `Pole „${label}” jest za długie.`);
    return s || null;
  }
  function cleanCustomer(b) {
    const name = cleanText(b.name, 80, true, 'imię i nazwisko');
    const phone = cleanText(b.phone, 30, true, 'telefon');
    if (!/^\+?\d{9,13}$/.test(phone.replace(/[^\d+]/g, ''))) throw new HttpError(422, 'Podaj poprawny numer telefonu.');
    const email = cleanText(b.email, 120, false, 'e-mail');
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(422, 'Podaj poprawny adres e-mail.');
    const car = cleanText(b.car, 80, true, 'marka i model auta');
    const notes = typeof b.notes === 'string' ? b.notes.trim().slice(0, 1000) || null : null;
    return { name, phone, email, car, notes };
  }
  function quote(ids, size) {
    try { return sched.quote(ids, size); } catch (e) { throw new HttpError(422, e.message); }
  }
  const svcParam = (url) => String(url.searchParams.get('services') || '').split(',').filter(Boolean);
  const today = () => nowLocal(business.timezone).slice(0, 10);
  const lastDate = () => addDays(today(), business.maxDaysAhead);

  // ---------- sesja właściciela: podpisane ciasteczko (działa bez pamięci serwera) ----------
  const sign = (payload) => createHmac('sha256', secret).update(payload).digest('base64url');
  function makeToken() {
    const payload = `${Math.floor(Date.now() / 1000) + SESSION_S}.${randomBytes(8).toString('base64url')}`;
    return `${payload}.${sign(payload)}`;
  }
  // Token sesji przychodzi w nagłówku Authorization (główna droga — działa też tam,
  // gdzie przeglądarka nie odsyła ciasteczek) albo w ciasteczku dz_session (zapas).
  function validToken(token) {
    const parts = String(token || '').split('.');
    if (parts.length !== 3) return false;
    const payload = `${parts[0]}.${parts[1]}`;
    const a = Buffer.from(sign(payload));
    const b = Buffer.from(parts[2]);
    return a.length === b.length && timingSafeEqual(a, b) && Number(parts[0]) > Date.now() / 1000;
  }
  function isOwner(req) {
    if (!secret) return false;
    const auth = (req.headers.get('authorization') || '').match(/^Bearer\s+(\S+)$/i);
    if (auth && validToken(auth[1])) return true;
    const m = (req.headers.get('cookie') || '').match(/(?:^|;\s*)dz_session=([^;]+)/);
    return !!m && validToken(m[1]);
  }
  const cookie = (req, value, maxAge) => {
    const secure = new URL(req.url).protocol === 'https:' ? '; Secure' : '';
    return `dz_session=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure}`;
  };

  async function body(req) {
    const text = await req.text();
    if (text.length > 32_000) throw new HttpError(413, 'Za duże żądanie.');
    try { return JSON.parse(text || '{}'); } catch { throw new HttpError(400, 'Niepoprawny JSON.'); }
  }

  const publicConfig = {
    business: {
      name: business.name, owner: business.owner, city: business.city, postcode: business.postcode,
      phone: business.phone, phoneHref: business.phoneHref, website: business.website, hours: business.hours,
      maxDaysAhead: business.maxDaysAhead, minLeadHours: business.minLeadHours,
    },
    carSizes: business.carSizes,
    services,
  };

  // ---------- trasy ----------
  const routes = {
    'GET /api/config': () => publicConfig,

    'GET /api/availability': async (req, url) => {
      const q = quote(svcParam(url), url.searchParams.get('size') || 'S');
      let from = url.searchParams.get('from');
      if (!isDate(from) || from < today()) from = today();
      const days = Math.min(Number(url.searchParams.get('days')) || 42, 62);
      const { db } = await read();
      const busy = busyOf(db);
      const minStart = sched.minStartNow();
      const last = lastDate();
      const out = {};
      for (let i = 0; i < days; i++) {
        const d = addDays(from, i);
        if (!sched.dayFits(d, q)) out[d] = 'closed';
        else out[d] = d <= last && sched.optionsForDay(d, q, busy, minStart).length ? 'free' : 'full';
      }
      return { days: out, quote: q };
    },

    'GET /api/slots': async (req, url) => {
      const date = url.searchParams.get('date');
      if (!isDate(date)) throw new HttpError(400, 'Niepoprawna data.');
      const q = quote(svcParam(url), url.searchParams.get('size') || 'S');
      if (date > lastDate()) return { slots: [], quote: q };
      const { db } = await read();
      return { slots: sched.optionsForDay(date, q, busyOf(db), sched.minStartNow()), quote: q };
    },

    'POST /api/bookings': async (req) => {
      const b = await body(req);
      if (b.website) return { ok: true, code: 'OK' }; // honeypot
      if (!b.consent) throw new HttpError(422, 'Zaznacz zgodę na przetwarzanie danych.');
      if (!isDate(b.date) || !isTime(b.time)) throw new HttpError(422, 'Wybierz termin.');
      const q = quote(b.services, b.size);
      const customer = cleanCustomer(b);
      if (b.date > lastDate()) throw new HttpError(422, 'Ten termin jest zbyt odległy.');
      const booking = await transaction((db) => {
        const opt = sched.optionsForDay(b.date, q, busyOf(db), sched.minStartNow()).find((o) => o.time === b.time);
        if (!opt) throw new HttpError(409, 'Ten termin właśnie się zajął. Wybierz inny.');
        return addBooking(db, { q, start: opt.start, end: opt.end, customer, status: 'nowa', source: 'online' });
      });
      console.log(`[rezerwacja] ${booking.code} ${booking.start}`);
      return { ok: true, code: booking.code, start: booking.start, end: booking.end, price: booking.price, services: booking.services, car: booking.car };
    },

    'POST /api/admin/login': async (req) => {
      if (!secret) throw new HttpError(500, 'Panel nie jest skonfigurowany: ustaw zmienną OWNER_PASSWORD.');
      const ip = req.headers.get('x-nf-client-connection-ip') || req.headers.get('x-forwarded-for') || 'local';
      const a = loginAttempts.get(ip);
      if (a && a.until > Date.now()) throw new HttpError(429, 'Za dużo prób. Spróbuj za kilka minut.');
      const { password } = await body(req);
      const h = (s) => createHash('sha256').update(String(s)).digest();
      if (typeof password !== 'string' || !timingSafeEqual(h(password), h(ownerPassword))) {
        const count = (a?.count || 0) + 1;
        loginAttempts.set(ip, { count, until: count >= 5 ? Date.now() + 5 * 60_000 : 0 });
        await new Promise((r) => setTimeout(r, 400));
        throw new HttpError(401, 'Błędne hasło.');
      }
      loginAttempts.delete(ip);
      const token = makeToken();
      return [{ ok: true, token }, { 'Set-Cookie': cookie(req, token, SESSION_S) }];
    },
    'POST /api/admin/logout': (req) => [{ ok: true }, { 'Set-Cookie': cookie(req, '', 0) }],
    'GET /api/admin/me': (req) => ({ owner: isOwner(req), now: nowLocal(business.timezone) }),

    'GET /api/admin/bookings': async (req, url) => {
      const { db } = await read();
      const from = url.searchParams.get('from');
      const to = url.searchParams.get('to');
      let list = [...db.bookings];
      if (isDate(from) && isDate(to)) list = list.filter((b) => b.end >= `${from}T00:00` && b.start <= `${to}T23:59`);
      list.sort((x, y) => y.start.localeCompare(x.start));
      return { bookings: list.slice(0, 1000) };
    },

    'POST /api/admin/bookings': async (req) => {
      const b = await body(req);
      if (!isDate(b.date) || !isTime(b.time)) throw new HttpError(422, 'Podaj datę i godzinę.');
      const q0 = quote(b.services, b.size);
      const q = Number.isInteger(b.price) && b.price >= 0 ? { ...q0, price: b.price } : q0;
      const customer = cleanCustomer(b);
      const w = sched.windowFor(b.date, b.time, q);
      const booking = await transaction((db) => {
        if (!b.force && !sched.isFree(w.start, w.end, busyOf(db))) {
          throw new HttpError(409, 'Ten termin nachodzi na inną rezerwację lub blokadę. Zaznacz „zapisz mimo kolizji”, jeśli to celowe.');
        }
        return addBooking(db, { q, start: w.start, end: w.end, customer, status: 'potwierdzona', source: 'panel' });
      });
      return { booking };
    },

    'GET /api/admin/blocks': async () => {
      const { db } = await read();
      return { blocks: db.blocks.filter((x) => x.end >= today()).sort((a, b) => a.start.localeCompare(b.start)) };
    },
    'POST /api/admin/blocks': async (req) => {
      const b = await body(req);
      const fromTime = b.fromTime || '00:00';
      const toTime = b.toTime || '23:59';
      const toDate = b.toDate || b.fromDate;
      if (!isDate(b.fromDate) || !isDate(toDate) || !isTime(fromTime) || !isTime(toTime)) throw new HttpError(422, 'Niepoprawna data lub godzina.');
      const start = `${b.fromDate}T${fromTime}`;
      const end = `${toDate}T${toTime}`;
      if (end <= start) throw new HttpError(422, 'Koniec musi być po początku.');
      const reason = typeof b.reason === 'string' ? b.reason.trim().slice(0, 120) || null : null;
      const block = await transaction((db) => {
        const blk = { id: db.nextId++, start, end, reason, created_at: nowLocal(business.timezone) };
        db.blocks.push(blk);
        return blk;
      });
      return { block };
    },
  };

  const paramRoutes = [
    ['PATCH', /^\/api\/admin\/bookings\/(\d+)$/, async (req, m) => {
      const id = Number(m[1]);
      const b = await body(req);
      if (b.status !== undefined && !STATUSES.includes(b.status)) throw new HttpError(422, 'Nieznany status.');
      if (b.price !== undefined && (!Number.isInteger(b.price) || b.price < 0)) throw new HttpError(422, 'Niepoprawna cena.');
      const booking = await transaction((db) => {
        const row = db.bookings.find((x) => x.id === id);
        if (!row) throw new HttpError(404, 'Nie ma takiej rezerwacji.');
        if (b.status !== undefined) {
          if (row.status === 'anulowana' && b.status !== 'anulowana' && !sched.isFree(row.start, row.end, busyOf(db, id))) {
            throw new HttpError(409, 'Nie można przywrócić — termin jest już zajęty.');
          }
          row.status = b.status;
        }
        if (b.owner_notes !== undefined) row.owner_notes = String(b.owner_notes).slice(0, 2000) || null;
        if (b.price !== undefined) row.price = b.price;
        return row;
      });
      return { booking };
    }],
    ['DELETE', /^\/api\/admin\/bookings\/(\d+)$/, async (req, m) => {
      const id = Number(m[1]);
      await transaction((db) => {
        if (!db.bookings.some((x) => x.id === id)) throw new HttpError(404, 'Nie ma takiej rezerwacji.');
        db.bookings = db.bookings.filter((x) => x.id !== id);
      });
      return { ok: true };
    }],
    ['DELETE', /^\/api\/admin\/blocks\/(\d+)$/, async (req, m) => {
      const id = Number(m[1]);
      await transaction((db) => { db.blocks = db.blocks.filter((x) => x.id !== id); });
      return { ok: true };
    }],
  ];

  const OPEN_ADMIN = ['/api/admin/login', '/api/admin/me', '/api/admin/logout'];

  return async function handle(req) {
    const url = new URL(req.url);
    try {
      if (url.pathname.startsWith('/api/admin/') && !OPEN_ADMIN.includes(url.pathname) && !isOwner(req)) {
        throw new HttpError(401, 'Zaloguj się ponownie.');
      }
      if (['POST', 'PATCH'].includes(req.method) && (req.headers.get('content-type') || '').split(';')[0] !== 'application/json') {
        throw new HttpError(415, 'Oczekiwano JSON.');
      }
      let handler = routes[`${req.method} ${url.pathname}`];
      let match;
      if (!handler) {
        for (const [method, re, fn] of paramRoutes) {
          const m = req.method === method && url.pathname.match(re);
          if (m) { handler = fn; match = m; break; }
        }
      }
      if (!handler) throw new HttpError(404, 'Nie znaleziono.');
      const out = await handler(req, match || url);
      return Array.isArray(out) ? json(200, out[0], out[1]) : json(200, out);
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      return json(e.status || 500, { error: e instanceof HttpError ? e.message : `Błąd serwera. Zadzwoń: ${business.phone}` });
    }
  };
}
