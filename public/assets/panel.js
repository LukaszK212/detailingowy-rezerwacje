const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const pln = (n) => `${Number(n).toLocaleString('pl-PL')} zł`;
const pad = (n) => String(n).padStart(2, '0');
const DOW_SHORT = ['Nd', 'Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'Sb'];
const DOW = ['niedziela', 'poniedziałek', 'wtorek', 'środa', 'czwartek', 'piątek', 'sobota'];
const MONTHS_GEN = ['stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia'];
const STATUS_LABEL = { nowa: 'Nowa', potwierdzona: 'Potwierdzona', zakonczona: 'Zakończona', anulowana: 'Anulowana' };

const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const fmt = (dt) => `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
const addDays = (s, n) => { const d = parse(s); d.setUTCDate(d.getUTCDate() + n); return fmt(d); };
const dow = (s) => parse(s).getUTCDay();
const shortDate = (s) => `${s.slice(8, 10)}.${s.slice(5, 7)}`;
const longDate = (s) => `${DOW[dow(s)]}, ${Number(s.slice(8, 10))} ${MONTHS_GEN[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)}`;
const mondayOf = (s) => addDays(s, -((dow(s) + 6) % 7));

const state = { cfg: null, now: null, bookings: [], blocks: [], weekStart: null, tab: 'week' };

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), 2800);
}

// Token sesji trzymany w przeglądarce i wysyłany w nagłówku — nie polegamy tylko na ciasteczku,
// bo część przeglądarek (np. wbudowane w aplikacje) potrafi go nie odesłać.
const TOKEN_KEY = 'dz_owner_token';
const tokenStore = {
  get() { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } },
  set(t) { try { localStorage.setItem(TOKEN_KEY, t); } catch { /* brak dostępu — zostaje ciasteczko */ } },
  clear() { try { localStorage.removeItem(TOKEN_KEY); } catch { /* */ } },
};
let timer; // automatyczne odświeżanie panelu
let sessionEpoch = 0; // rośnie przy każdym logowaniu/wylogowaniu — stare odpowiedzi są ignorowane

async function api(path, opts = {}) {
  const token = tokenStore.get();
  const epoch = sessionEpoch;
  const res = await fetch(path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.endsWith('/login')) {
    // odpowiedź na zapytanie sprzed zalogowania nie może wylogować świeżej sesji
    if (epoch === sessionEpoch) { tokenStore.clear(); showLogin(); }
    throw new Error(data.error || 'Zaloguj się.');
  }
  if (!res.ok) throw new Error(data.error || 'Błąd.');
  return data;
}

// ---------- logowanie ----------
function showLogin() {
  clearInterval(timer);
  $('#appView').classList.add('hidden');
  $('#loginView').classList.remove('hidden');
  setTimeout(() => $('#pw').focus(), 30);
}
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#loginError');
  err.classList.add('hidden');
  try {
    const res = await api('/api/admin/login', { method: 'POST', body: JSON.stringify({ password: $('#pw').value }) });
    sessionEpoch++;
    if (res.token) tokenStore.set(res.token);
    $('#pw').value = '';
    await start();
  } catch (ex) { err.textContent = ex.message; err.classList.remove('hidden'); }
});
$('#logoutBtn').addEventListener('click', async () => {
  await api('/api/admin/logout', { method: 'POST', body: '{}' }).catch(() => {});
  sessionEpoch++;
  tokenStore.clear();
  showLogin();
});

// ---------- dane ----------
async function refresh() {
  const [{ bookings }, { blocks }, me] = await Promise.all([api('/api/admin/bookings'), api('/api/admin/blocks'), api('/api/admin/me')]);
  const prevNew = state.bookings.filter((b) => b.status === 'nowa').length;
  state.bookings = bookings;
  state.blocks = blocks;
  state.now = me.now;
  const nowNew = bookings.filter((b) => b.status === 'nowa').length;
  if (state.loaded && nowNew > prevNew) toast('Nowa rezerwacja online!');
  state.loaded = true;
  document.title = `${nowNew ? `(${nowNew}) ` : ''}Panel właściciela — Detailingowy`;
  render();
}

const active = (b) => b.status !== 'anulowana';
const onDay = (b, d) => b.start.slice(0, 10) <= d && b.end.slice(0, 10) >= d;

function render() {
  renderStats();
  if (state.tab === 'week') renderWeek();
  if (state.tab === 'list') renderList();
  if (state.tab === 'blocks') renderBlocks();
}

function renderStats() {
  const today = state.now.slice(0, 10);
  const ws = mondayOf(today), we = addDays(ws, 6);
  const todayB = state.bookings.filter((b) => active(b) && onDay(b, today));
  const weekB = state.bookings.filter((b) => active(b) && b.start.slice(0, 10) <= we && b.end.slice(0, 10) >= ws);
  const pending = state.bookings.filter((b) => b.status === 'nowa' && b.end >= state.now);
  const next = state.bookings.filter((b) => active(b) && b.start >= state.now).sort((a, b) => a.start.localeCompare(b.start))[0];
  $('#stats').innerHTML = `
    <div class="card stat"><span class="label">Dziś</span><strong>${todayB.length}</strong><small>${todayB.length ? todayB.map((b) => esc(b.car)).join(', ') : 'brak wizyt'}</small></div>
    <div class="card stat"><span class="label">Ten tydzień</span><strong>${weekB.length}</strong><small>szac. ${pln(weekB.reduce((a, b) => a + b.price, 0))}</small></div>
    <div class="card stat ${pending.length ? 'attn' : ''}"><span class="label">Do potwierdzenia</span><strong>${pending.length}</strong><small>${pending.length ? 'oddzwoń do klientów' : 'wszystko potwierdzone'}</small></div>
    <div class="card stat"><span class="label">Najbliższa wizyta</span><strong>${next ? `${shortDate(next.start)} · ${next.start.slice(11)}` : '—'}</strong><small>${next ? `${esc(next.name)} · ${esc(next.car)}` : 'brak zaplanowanych'}</small></div>`;
}

function renderWeek() {
  const today = state.now.slice(0, 10);
  if (!state.weekStart) state.weekStart = defaultWeek();
  const ws = state.weekStart;
  const we = addDays(ws, 6);
  $('#weekTitle').textContent = `${shortDate(ws)} — ${shortDate(we)}.${we.slice(0, 4)}`;
  const hours = state.cfg.business.hours;
  let html = '';
  for (let i = 0; i < 7; i++) {
    const d = addDays(ws, i);
    const h = hours[String(dow(d))];
    const items = state.bookings.filter((b) => onDay(b, d)).sort((a, b) => a.start.localeCompare(b.start));
    const blocks = state.blocks.filter((b) => b.start.slice(0, 10) <= d && b.end.slice(0, 10) >= d);
    html += `
      <div class="wday ${d === today ? 'today' : ''} ${h ? '' : 'closed'}">
        <div class="wday-head"><strong>${DOW_SHORT[dow(d)]}</strong><span>${shortDate(d)}</span></div>
        <div class="wday-body">
          <div class="wday-hours">${h ? `${h[0]}–${h[1]}` : 'nieczynne'}</div>
          ${blocks.map((b) => `<div class="blk">⛔ ${esc(b.reason || 'Zablokowane')}<br><span class="mono" style="font-size:10px">${b.start.slice(0, 10) === d ? b.start.slice(11) : '00:00'}–${b.end.slice(0, 10) === d ? b.end.slice(11) : '24:00'}</span></div>`).join('')}
          ${items.map((b) => bookingChip(b, d)).join('')}
        </div>
      </div>`;
  }
  $('#week').innerHTML = html;
}

// W sobotę po południu i w niedzielę ważniejszy jest nadchodzący tydzień.
function defaultWeek() {
  const today = state.now.slice(0, 10);
  const d = dow(today);
  const lateSaturday = d === 6 && state.now.slice(11) >= '14:00';
  return mondayOf(d === 0 || lateSaturday ? addDays(today, 2) : today);
}

function bookingChip(b, d) {
  const multi = b.start.slice(0, 10) !== b.end.slice(0, 10);
  let time = `${b.start.slice(11)}–${b.end.slice(11)}`;
  if (multi) {
    const startDay = b.start.slice(0, 10), endDay = b.end.slice(0, 10);
    time = d === startDay ? `${b.start.slice(11)} oddanie →` : d === endDay ? `→ odbiór ${b.end.slice(11)}` : '→ w pracy →';
  }
  return `<button class="bk ${b.status}" data-id="${b.id}">
    <span class="t">${time}</span>
    <span class="n">${esc(b.car)}</span>
    <span class="s">${esc(b.name)}</span>
    <span class="s">${b.services.map((s) => esc(s.name)).join(' · ')}</span>
  </button>`;
}

function renderList() {
  const q = $('#search').value.trim().toLowerCase();
  const st = $('#statusFilter').value;
  const when = $('#whenFilter').value;
  let rows = state.bookings.filter((b) => {
    if (st && b.status !== st) return false;
    if (when === 'upcoming' && b.end < state.now) return false;
    if (when === 'past' && b.end >= state.now) return false;
    if (q && ![b.name, b.phone, b.car, b.code, b.email].join(' ').toLowerCase().includes(q)) return false;
    return true;
  });
  rows.sort((a, b) => (when === 'past' ? b.start.localeCompare(a.start) : a.start.localeCompare(b.start)));
  $('#listBody').innerHTML = rows.length ? rows.map((b) => `
    <tr data-id="${b.id}">
      <td><strong>${shortDate(b.start)} ${b.start.slice(11)}</strong><div class="sub">${DOW[dow(b.start.slice(0, 10))]}${b.start.slice(0, 10) !== b.end.slice(0, 10) ? ` → ${shortDate(b.end)}` : ''}</div></td>
      <td>${esc(b.name)}<div class="sub">${esc(b.phone)}</div></td>
      <td>${esc(b.car)}<div class="sub">${esc(sizeLabel(b.car_size))}</div></td>
      <td>${b.services.map((s) => esc(s.name)).join('<br>')}</td>
      <td>${pln(b.price)}</td>
      <td><span class="badge ${b.status}">${STATUS_LABEL[b.status]}</span><div class="sub">#${esc(b.code)}</div></td>
    </tr>`).join('') : '<tr><td colspan="6" class="empty">Brak rezerwacji spełniających kryteria.</td></tr>';
}

function renderBlocks() {
  $('#blocksList').innerHTML = state.blocks.length ? state.blocks.map((b) => `
    <div class="card block-row">
      <div><strong>${esc(b.reason || 'Zablokowane')}</strong><div class="muted">${longDate(b.start.slice(0, 10))} ${b.start.slice(11)} → ${longDate(b.end.slice(0, 10))} ${b.end.slice(11)}</div></div>
      <button class="btn danger small" data-del-block="${b.id}">Usuń</button>
    </div>`).join('') : '<div class="card empty">Brak aktywnych blokad.</div>';
}

const sizeLabel = (id) => state.cfg.carSizes.find((s) => s.id === id)?.label || id;

// ---------- szczegóły ----------
function openDetail(id) {
  const b = state.bookings.find((x) => x.id === Number(id));
  if (!b) return;
  const multi = b.start.slice(0, 10) !== b.end.slice(0, 10);
  const tel = b.phone.replace(/[^\d+]/g, '');
  $('#detailBody').innerHTML = `
    <div class="modal-head">
      <div><p class="mono gold">// Rezerwacja #${esc(b.code)} · ${b.source === 'panel' ? 'dodana w panelu' : 'online'}</p><h2 class="display">${esc(b.car)}</h2></div>
      <button type="button" class="x" data-close aria-label="Zamknij">×</button>
    </div>
    <div class="status-row">${Object.entries(STATUS_LABEL).map(([k, v]) => `<button class="status-btn ${b.status === k ? 'on' : ''}" data-status="${k}">${v}</button>`).join('')}</div>
    <dl class="dl">
      <dt>Termin</dt><dd>${multi
        ? `Oddanie: ${longDate(b.start.slice(0, 10))}, ${b.start.slice(11)}<br>Odbiór: ${longDate(b.end.slice(0, 10))}, ${b.end.slice(11)}`
        : `${longDate(b.start.slice(0, 10))}<br>${b.start.slice(11)}–${b.end.slice(11)}`}</dd>
      <dt>Klient</dt><dd>${esc(b.name)}</dd>
      <dt>Kontakt</dt><dd><div class="contact-actions">
        <a class="btn small" href="tel:${esc(tel)}">☎ ${esc(b.phone)}</a>
        <a class="btn ghost small" href="sms:${esc(tel)}">SMS</a>
        ${b.email ? `<a class="btn ghost small" style="text-transform:none;letter-spacing:.02em" href="mailto:${esc(b.email)}">${esc(b.email)}</a>` : ''}
      </div></dd>
      <dt>Usługi</dt><dd>${b.services.map((s) => `${esc(s.name)} <span class="muted">(${pln(s.price)})</span>`).join('<br>')}</dd>
      <dt>Wielkość auta</dt><dd>${esc(sizeLabel(b.car_size))}</dd>
      <dt>Cena</dt><dd><input class="input" type="number" min="0" step="10" id="dPrice" value="${b.price}" style="width:140px"> zł</dd>
      <dt>Uwagi klienta</dt><dd>${b.notes ? esc(b.notes) : '<span class="muted">—</span>'}</dd>
      <dt>Twoje notatki</dt><dd><textarea class="input" id="dNotes" rows="3" style="width:100%" placeholder="Widoczne tylko w panelu">${esc(b.owner_notes || '')}</textarea></dd>
      <dt>Utworzono</dt><dd class="muted">${b.created_at.replace('T', ' ')}</dd>
    </dl>
    <div class="modal-foot">
      <button class="btn danger" id="dDelete" style="margin-right:auto">Usuń wizytę</button>
      <button class="btn ghost" data-close>Zamknij</button>
      <button class="btn" id="dSave">Zapisz</button>
    </div>`;
  const dlg = $('#detailModal');
  dlg.dataset.id = b.id;
  if (!dlg.open) dlg.showModal();
}

async function patchBooking(id, body, msg) {
  try {
    await api(`/api/admin/bookings/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
    await refresh();
    toast(msg);
    return true;
  } catch (e) { toast(e.message); return false; }
}

$('#detailModal').addEventListener('click', (e) => {
  const id = $('#detailModal').dataset.id;
  const sb = e.target.closest('[data-status]');
  if (sb) {
    const s = sb.dataset.status;
    if (s === 'anulowana' && !confirm('Anulować tę rezerwację? Termin zwolni się dla innych klientów.')) return;
    // bez przerysowania karty — wpisane, niezapisane notatki i cena zostają
    return patchBooking(id, { status: s }, `Status: ${STATUS_LABEL[s]}`).then((ok) => {
      if (ok) document.querySelectorAll('#detailModal [data-status]').forEach((x) => x.classList.toggle('on', x.dataset.status === s));
    });
  }
  if (e.target.id === 'dDelete') {
    const b = state.bookings.find((x) => x.id === Number(id));
    const when = b ? `${shortDate(b.start)} ${b.start.slice(11)}` : '';
    if (!confirm(`Usunąć na stałe wizytę ${b ? `${b.name} (${b.car}), ${when}` : ''}?\n\nTego nie da się cofnąć. Jeśli klient tylko odwołał, lepiej ustaw status „Anulowana”.`)) return;
    e.target.disabled = true;
    return api(`/api/admin/bookings/${id}`, { method: 'DELETE' })
      .then(async () => { $('#detailModal').close(); await refresh(); toast('Wizyta usunięta'); })
      .catch((ex) => { e.target.disabled = false; toast(ex.message); });
  }
  if (e.target.id === 'dSave') {
    const btn = e.target;
    const price = Number($('#dPrice').value);
    btn.disabled = true;
    return patchBooking(id, { owner_notes: $('#dNotes').value, price: Number.isInteger(price) && price >= 0 ? price : undefined }, 'Zapisano')
      .then((ok) => { if (ok) $('#detailModal').close(); else btn.disabled = false; });
  }
});

// ---------- dodawanie rezerwacji ----------
function openAdd(date) {
  const f = $('#addForm');
  f.reset();
  $('#addError').classList.add('hidden');
  $('#addServices').innerHTML = state.cfg.services.map((s) => `<label class="check"><input type="checkbox" name="svc" value="${esc(s.id)}"> ${esc(s.name)}</label>`).join('');
  $('#a-size').innerHTML = state.cfg.carSizes.map((s) => `<option value="${esc(s.id)}">${esc(s.label)}</option>`).join('');
  $('#a-size').value = 'M';
  $('#a-date').value = date || addDays(state.now.slice(0, 10), 1);
  updateAddQuote();
  $('#addModal').showModal();
}
function updateAddQuote() {
  const ids = [...document.querySelectorAll('#addServices input:checked')].map((i) => i.value);
  const size = state.cfg.carSizes.find((s) => s.id === $('#a-size').value) || state.cfg.carSizes[0];
  const chosen = state.cfg.services.filter((s) => ids.includes(s.id));
  const price = Math.round((chosen.reduce((a, s) => a + s.price, 0) * size.priceMultiplier) / 10) * 10;
  const min = chosen.reduce((a, s) => a + s.durationMin, 0);
  $('#addQuote').textContent = chosen.length ? `Cennik: ${pln(price)} · ${min > 480 ? `${Math.ceil(min / 480)} dni robocze` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`}` : '';
}
$('#addForm').addEventListener('change', updateAddQuote);
$('#addForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const fd = new FormData(f);
  const body = Object.fromEntries(fd);
  body.services = fd.getAll('svc');
  delete body.svc;
  body.force = !!body.force;
  body.price = body.price === '' ? undefined : Number(body.price);
  try {
    await api('/api/admin/bookings', { method: 'POST', body: JSON.stringify(body) });
    $('#addModal').close();
    state.weekStart = mondayOf(body.date);
    await refresh();
    toast('Rezerwacja dodana');
  } catch (ex) { $('#addError').textContent = ex.message; $('#addError').classList.remove('hidden'); }
});

// ---------- blokady ----------
function openBlock() {
  $('#blockForm').reset();
  $('#blockError').classList.add('hidden');
  $('#b-from').value = state.now.slice(0, 10);
  $('#blockModal').showModal();
}
$('#blockForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = Object.fromEntries(new FormData(e.target));
  if (!body.toDate) body.toDate = body.fromDate;
  try {
    await api('/api/admin/blocks', { method: 'POST', body: JSON.stringify(body) });
    $('#blockModal').close();
    await refresh();
    toast('Termin zablokowany');
  } catch (ex) { $('#blockError').textContent = ex.message; $('#blockError').classList.remove('hidden'); }
});
$('#blocksList').addEventListener('click', async (e) => {
  const id = e.target.closest('[data-del-block]')?.dataset.delBlock;
  if (!id || !confirm('Usunąć blokadę?')) return;
  await api(`/api/admin/blocks/${id}`, { method: 'DELETE' });
  await refresh();
  toast('Blokada usunięta');
});

// ---------- zdarzenia ----------
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-close]')) e.target.closest('dialog').close();
  const bk = e.target.closest('.bk, tr[data-id]');
  if (bk) openDetail(bk.dataset.id);
});
document.querySelectorAll('dialog').forEach((d) => d.addEventListener('click', (e) => { if (e.target === d) d.close(); }));
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
  state.tab = t.dataset.tab;
  document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
  document.querySelectorAll('[data-view]').forEach((v) => v.classList.toggle('hidden', v.dataset.view !== state.tab));
  render();
}));
$('#weekPrev').addEventListener('click', () => { state.weekStart = addDays(state.weekStart, -7); renderWeek(); });
$('#weekNext').addEventListener('click', () => { state.weekStart = addDays(state.weekStart, 7); renderWeek(); });
$('#weekToday').addEventListener('click', () => { state.weekStart = defaultWeek(); renderWeek(); });
['input', 'change'].forEach((ev) => ['#search', '#statusFilter', '#whenFilter'].forEach((s) => $(s).addEventListener(ev, renderList)));
$('#addBookingBtn').addEventListener('click', () => openAdd());
$('#addBlockBtn').addEventListener('click', openBlock);

// ---------- start ----------
async function start() {
  if (!state.cfg) state.cfg = await api('/api/config');
  $('#loginView').classList.add('hidden');
  $('#appView').classList.remove('hidden');
  await refresh();
  clearInterval(timer);
  timer = setInterval(() => refresh().catch(() => {}), 60_000);
}

(async () => {
  const epoch = sessionEpoch;
  const me = await api('/api/admin/me').catch(() => ({ owner: false }));
  if (epoch !== sessionEpoch) return; // w międzyczasie ktoś się zalogował
  if (me.owner) start(); else { tokenStore.clear(); showLogin(); }
})();
