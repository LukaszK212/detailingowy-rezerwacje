// Logika terminów: godziny otwarcia, wolne sloty, zlecenia wielodniowe.
// Wszystkie czasy to "naiwny" czas lokalny warsztatu (Europe/Warsaw) w formacie
// "YYYY-MM-DDTHH:MM" — taki zapis porównuje się poprawnie jako zwykły tekst.

export const pad = (n) => String(n).padStart(2, '0');
export const toMin = (hm) => {
  const [h, m] = hm.split(':').map(Number);
  return h * 60 + m;
};
export const minToHM = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
export const stamp = (date, min) => `${date}T${minToHM(min)}`;

const parseDate = (d) => {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day));
};
const fmtDate = (dt) => `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;

export const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && fmtDate(parseDate(s)) === s;
export const isTime = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

export function addDays(date, n) {
  const dt = parseDate(date);
  dt.setUTCDate(dt.getUTCDate() + n);
  return fmtDate(dt);
}
export const weekday = (date) => parseDate(date).getUTCDay(); // 0 = niedziela

/** Aktualny czas w strefie warsztatu jako "YYYY-MM-DDTHH:MM". */
export function nowLocal(tz) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date()).map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

export function addMinutes(ts, minutes) {
  const [d, t] = ts.split('T');
  const total = toMin(t) + minutes;
  const dayShift = Math.floor(total / 1440);
  return stamp(addDays(d, dayShift), ((total % 1440) + 1440) % 1440);
}

export const overlaps = (aStart, aEnd, bStart, bEnd) => aStart < bEnd && bStart < aEnd;

export function createScheduler(business, services) {
  const byId = new Map(services.map((s) => [s.id, s]));

  const hoursFor = (date) => {
    const h = business.hours[String(weekday(date))];
    return h ? [toMin(h[0]), toMin(h[1])] : null;
  };

  /** Sprawdza wybór usług i liczy cenę/czas. Rzuca Error z komunikatem po polsku. */
  function quote(serviceIds, sizeId) {
    if (!Array.isArray(serviceIds) || serviceIds.length === 0) throw new Error('Wybierz co najmniej jedną usługę.');
    const ids = [...new Set(serviceIds)];
    const chosen = ids.map((id) => {
      const s = byId.get(id);
      if (!s) throw new Error(`Nieznana usługa: ${id}`);
      return s;
    });
    for (const s of chosen) {
      const clash = s.excludes?.find((x) => ids.includes(x));
      if (clash) throw new Error(`Usług „${s.name}” i „${byId.get(clash).name}” nie łączymy — jedna zawiera drugą.`);
    }
    const size = business.carSizes.find((c) => c.id === sizeId);
    if (!size) throw new Error('Wybierz wielkość auta.');
    const base = chosen.reduce((sum, s) => sum + s.price, 0);
    const price = Math.round((base * size.priceMultiplier) / 10) * 10;
    const durationMin = chosen.reduce((sum, s) => sum + s.durationMin, 0);
    const multiDay = durationMin > business.workdayMinutes;
    const days = multiDay ? Math.ceil(durationMin / business.workdayMinutes) : 1;
    return {
      services: chosen.map((s) => ({ id: s.id, name: s.name, price: Math.round((s.price * size.priceMultiplier) / 10) * 10 })),
      size: { id: size.id, label: size.label },
      price, durationMin, multiDay, days,
    };
  }

  /**
   * Dla zleceń wielodniowych: auto zostawiane rano, zajmuje N kolejnych dni roboczych.
   * Dni zamknięte (niedziela) są pomijane — np. 2 dni od soboty kończą się w poniedziałek.
   */
  function dropoffWindow(date, days) {
    const first = hoursFor(date);
    if (!first) return null;
    let d = date;
    let counted = 1;
    let guard = 0;
    while (counted < days && guard++ < 30) {
      d = addDays(d, 1);
      if (hoursFor(d)) counted++;
    }
    const last = hoursFor(d);
    return { start: stamp(date, first[0]), end: stamp(d, last[1]), endDate: d };
  }

  const isFree = (start, end, busy) => !busy.some((b) => overlaps(start, end, b.start, b.end));

  /**
   * Wolne terminy w danym dniu.
   * busy: [{start, end}] — aktywne rezerwacje i blokady.
   * minStart: najwcześniejszy dopuszczalny początek (np. teraz + 12h); null = bez limitu.
   */
  function optionsForDay(date, q, busy, minStart) {
    const hours = hoursFor(date);
    if (!hours) return [];
    if (q.multiDay) {
      const w = dropoffWindow(date, q.days);
      if (!w) return [];
      if (minStart && w.start < minStart) return [];
      return isFree(w.start, w.end, busy) ? [{ time: minToHM(hours[0]), start: w.start, end: w.end }] : [];
    }
    const out = [];
    const [open, close] = hours;
    for (let t = open; t + q.durationMin <= close; t += business.slotStepMinutes) {
      const start = stamp(date, t);
      const end = stamp(date, t + q.durationMin);
      if (minStart && start < minStart) continue;
      if (isFree(start, end, busy)) out.push({ time: minToHM(t), start, end });
    }
    return out;
  }

  /** Dowolny (ręczny) termin — dla panelu właściciela. */
  function windowFor(date, time, q) {
    if (q.multiDay) {
      const w = dropoffWindow(date, q.days);
      if (w) return { start: stamp(date, toMin(time)), end: w.end };
      // start w dzień zamknięty (np. niedziela) z panelu: praca liczona od kolejnego dnia roboczego
      let next = date;
      for (let i = 0; i < 14 && !hoursFor(next); i++) next = addDays(next, 1);
      const w2 = dropoffWindow(next, q.days);
      if (w2) return { start: stamp(date, toMin(time)), end: w2.end };
      return { start: stamp(date, toMin(time)), end: addMinutes(stamp(date, toMin(time)), q.durationMin) };
    }
    return { start: stamp(date, toMin(time)), end: addMinutes(stamp(date, toMin(time)), q.durationMin) };
  }

  /** Czy ten zestaw usług w ogóle mieści się w godzinach tego dnia (niezależnie od zajętości). */
  function dayFits(date, q) {
    const h = hoursFor(date);
    if (!h) return false;
    if (q.multiDay) return true;
    return h[1] - h[0] >= q.durationMin;
  }

  function minStartNow() {
    return addMinutes(nowLocal(business.timezone), business.minLeadHours * 60);
  }

  return { quote, optionsForDay, windowFor, hoursFor, dayFits, minStartNow, isFree };
}
