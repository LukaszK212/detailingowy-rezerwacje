const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const pln = (n) => `${n.toLocaleString('pl-PL')} zł`;
const MONTHS = ['Styczeń', 'Luty', 'Marzec', 'Kwiecień', 'Maj', 'Czerwiec', 'Lipiec', 'Sierpień', 'Wrzesień', 'Październik', 'Listopad', 'Grudzień'];
const MONTHS_GEN = ['stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia'];
const DOW = ['niedziela', 'poniedziałek', 'wtorek', 'środa', 'czwartek', 'piątek', 'sobota'];

const pad = (n) => String(n).padStart(2, '0');
const ymd = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const longDate = (s) => { const d = parse(s); return `${DOW[d.getDay()]}, ${d.getDate()} ${MONTHS_GEN[d.getMonth()]}`; };
const fmtDuration = (min, days) => {
  if (days > 1) return `${days} dni robocze`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
};
const svcDuration = (min) => (min > 480 ? `${Math.ceil(min / 480)} dni` : fmtDuration(min, 1));

let cfg;
const state = {
  size: 'M',
  selected: new Set(),
  month: null, // {y, m}
  availability: {},
  date: null,
  option: null, // {time, start, end}
  quote: null,
};

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), 3200);
}

async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Coś poszło nie tak.'), { status: res.status });
  return data;
}

// ---------- wycena po stronie klienta (serwer liczy to samo i ma ostatnie słowo) ----------
function localQuote() {
  const size = cfg.carSizes.find((s) => s.id === state.size);
  const chosen = cfg.services.filter((s) => state.selected.has(s.id));
  const round10 = (n) => Math.round(n / 10) * 10;
  const durationMin = chosen.reduce((a, s) => a + s.durationMin, 0);
  return {
    services: chosen.map((s) => ({ ...s, price: round10(s.price * size.priceMultiplier) })),
    price: round10(chosen.reduce((a, s) => a + s.price, 0) * size.priceMultiplier),
    durationMin,
    days: durationMin > 480 ? Math.ceil(durationMin / 480) : 1,
    multiDay: durationMin > 480,
    size,
  };
}

// ---------- krok 1 ----------
function renderSizes() {
  $('#sizes').innerHTML = cfg.carSizes.map((s) => `
    <button type="button" class="size" role="radio" aria-checked="${s.id === state.size}" data-size="${esc(s.id)}">
      <strong>${esc(s.label)}</strong><small>${esc(s.hint)}</small>
      <span class="mult">${s.priceMultiplier === 1 ? 'cena bazowa' : `+${Math.round((s.priceMultiplier - 1) * 100)}% do ceny`}</span>
    </button>`).join('');
}

function renderServices() {
  const size = cfg.carSizes.find((s) => s.id === state.size);
  const blocked = new Set();
  for (const id of state.selected) {
    const s = cfg.services.find((x) => x.id === id);
    s.excludes.forEach((x) => blocked.add(x));
  }
  $('#services').innerHTML = cfg.services.map((s, i) => {
    const on = state.selected.has(s.id);
    const ex = !on && blocked.has(s.id);
    return `
    <button type="button" class="svc${ex ? ' excluded' : ''}" aria-pressed="${on}" data-svc="${esc(s.id)}">
      ${ex ? '<span class="note">zawarte / zamiennik</span>' : ''}
      <div class="svc-top"><span class="mono">// ${pad(i + 1)}</span><span class="svc-check">✓</span></div>
      <span class="svc-sym">${esc(s.symbol)}</span>
      <h3>${esc(s.name)}</h3>
      <p>${esc(s.desc)}</p>
      <div class="svc-meta">
        <span class="svc-price"><small>od</small>${pln(Math.round((s.price * size.priceMultiplier) / 10) * 10)}</span>
        <span class="svc-time">◷ ${svcDuration(s.durationMin)}</span>
      </div>
    </button>`;
  }).join('');
}

function toggleService(id) {
  const s = cfg.services.find((x) => x.id === id);
  if (state.selected.has(id)) {
    state.selected.delete(id);
  } else {
    const removed = [];
    for (const other of [...state.selected]) {
      const o = cfg.services.find((x) => x.id === other);
      if (s.excludes.includes(other) || o.excludes.includes(id)) { state.selected.delete(other); removed.push(o.name); }
    }
    state.selected.add(id);
    if (removed.length) toast(`Odznaczono: ${removed.join(', ')} — nie łączymy z „${s.name}”.`);
  }
  resetDate();
  renderServices();
  renderSummary();
}

function resetDate() {
  state.date = null;
  state.option = null;
  state.availability = {};
}

// ---------- podsumowanie ----------
function renderSummary() {
  const q = localQuote();
  state.quote = q;
  $('#sumServices').innerHTML = q.services.length
    ? q.services.map((s) => `<div class="sum-item"><span>${esc(s.name)}</span><span>${pln(s.price)}</span></div>`).join('')
    : '<p class="muted">Nie wybrano jeszcze usług.</p>';
  $('#sumSize').textContent = q.size.label;
  $('#sumDuration').textContent = q.services.length ? fmtDuration(q.durationMin, q.days) : '—';
  let when = '—';
  if (state.date && state.option) {
    when = q.multiDay
      ? `${longDate(state.date)}, oddanie ${state.option.time} → odbiór ${longDate(state.option.end.slice(0, 10))}`
      : `${longDate(state.date)}, ${state.option.time}–${state.option.end.slice(11)}`;
  } else if (state.date) when = longDate(state.date);
  $('#sumDate').textContent = when;
  $('#sumPrice').textContent = pln(q.price);
  $('#mbPrice').textContent = pln(q.price);
  $('#mbInfo').textContent = q.services.length
    ? (state.option ? `${state.date.slice(8)}.${state.date.slice(5, 7)} · ${state.option.time}` : `${q.services.length} usł. · ${fmtDuration(q.durationMin, q.days)}`)
    : 'Wybierz usługi';
  $('#toStep2').disabled = q.services.length === 0;
  $('#toStep3').disabled = !state.option;
}

// ---------- krok 2: kalendarz ----------
async function loadMonth() {
  const { y, m } = state.month;
  const today = new Date();
  const todayStr = ymd(today.getFullYear(), today.getMonth(), today.getDate());
  let from = ymd(y, m, 1);
  if (from < todayStr) from = todayStr;
  const days = new Date(y, m + 1, 0).getDate() - parse(from).getDate() + 1;
  $('#calDays').innerHTML = '<div class="cal-loading mono">Sprawdzam wolne terminy…</div>';
  try {
    const qs = new URLSearchParams({ services: [...state.selected].join(','), size: state.size, from, days });
    const data = await api(`/api/availability?${qs}`);
    Object.assign(state.availability, data.days);
  } catch (e) {
    $('#calDays').innerHTML = `<div class="cal-loading error-box">${esc(e.message)}</div>`;
    return;
  }
  renderCalendar();
}

function renderCalendar() {
  const { y, m } = state.month;
  $('#calTitle').textContent = `${MONTHS[m]} ${y}`;
  const now = new Date();
  const maxDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + cfg.business.maxDaysAhead);
  $('#calPrev').disabled = y === now.getFullYear() && m === now.getMonth();
  $('#calNext').disabled = new Date(y, m + 1, 1) > maxDate;
  const first = new Date(y, m, 1);
  const lead = (first.getDay() + 6) % 7;
  const total = new Date(y, m + 1, 0).getDate();
  const todayStr = ymd(now.getFullYear(), now.getMonth(), now.getDate());
  let html = '<span></span>'.repeat(lead);
  for (let d = 1; d <= total; d++) {
    const ds = ymd(y, m, d);
    const st = state.availability[ds] || (ds < todayStr ? 'past' : 'closed');
    const cls = ['day', st, ds === state.date ? 'selected' : '', ds === todayStr ? 'today' : ''].filter(Boolean).join(' ');
    const label = `${longDate(ds)} — ${st === 'free' ? 'wolne terminy' : st === 'full' ? 'brak miejsc' : 'nieczynne'}`;
    html += st === 'free'
      ? `<button type="button" class="${cls}" data-date="${ds}" aria-label="${label}">${d}</button>`
      : `<span class="${cls}" aria-label="${label}">${d}</span>`;
  }
  $('#calDays').innerHTML = html;
}

async function pickDate(ds) {
  state.date = ds;
  state.option = null;
  renderCalendar();
  renderSummary();
  const wrap = $('#slotsWrap');
  wrap.classList.remove('hidden');
  $('#slotsTitle').textContent = longDate(ds);
  $('#slots').innerHTML = '<p class="mono">Ładuję godziny…</p>';
  try {
    const qs = new URLSearchParams({ services: [...state.selected].join(','), size: state.size, date: ds });
    const { slots } = await api(`/api/slots?${qs}`);
    renderSlots(slots);
  } catch (e) {
    $('#slots').innerHTML = `<div class="error-box">${esc(e.message)}</div>`;
  }
  wrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function renderSlots(slots) {
  state.slots = slots;
  const box = $('#slots');
  if (!slots.length) {
    box.innerHTML = '<p class="muted">Ten dzień właśnie się zapełnił. Wybierz inny.</p>';
    return;
  }
  if (state.quote.multiDay) {
    const o = slots[0];
    box.style.display = 'block';
    box.innerHTML = `
      <div class="dropoff card">
        <div>
          <p class="label">Oddanie auta</p>
          <div class="big">${esc(o.time)}</div>
        </div>
        <div style="color:var(--gold);font-size:28px">→</div>
        <div>
          <p class="label">Planowany odbiór</p>
          <div class="big">${esc(longDate(o.end.slice(0, 10)))}, od ${esc(o.end.slice(11))}</div>
        </div>
        <button type="button" class="btn" data-slot="0" style="margin-left:auto">Wybieram</button>
      </div>`;
    return;
  }
  box.style.display = '';
  box.innerHTML = slots.map((s, i) => `<button type="button" class="slot" aria-pressed="false" data-slot="${i}">${esc(s.time)}</button>`).join('');
}

function pickSlot(i) {
  state.option = state.slots[i];
  document.querySelectorAll('[data-slot]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.slot === String(i))));
  if (state.quote.multiDay) $('[data-slot="0"]').textContent = 'Wybrano ✓';
  renderSummary();
}

// ---------- kroki ----------
function goto(step) {
  document.querySelectorAll('[data-panel]').forEach((p) => p.classList.toggle('hidden', p.dataset.panel !== String(step)));
  document.querySelectorAll('#steps li').forEach((li) => {
    const n = Number(li.dataset.step);
    li.classList.toggle('active', n === step);
    li.classList.toggle('done', n < step);
  });
  document.body.className = `step-${step}`;
  if (step === 2) {
    const q = state.quote;
    $('#modeHint').textContent = q.multiDay
      ? `Wybrane usługi zajmą ok. ${q.days} dni robocze. Zostawiasz auto rano, a my dajemy znać, gdy będzie gotowe.`
      : `Zabieg potrwa ok. ${fmtDuration(q.durationMin, 1)}. Złote kropki to dni z wolnymi godzinami.`;
    if (!state.month) { const n = new Date(); state.month = { y: n.getFullYear(), m: n.getMonth() }; }
    if (!state.date) $('#slotsWrap').classList.add('hidden');
    loadMonth();
  }
  if (step === 3) setTimeout(() => $('#f-name').focus(), 50);
  $('#steps').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ---------- krok 3: wysyłka ----------
async function submit(e) {
  e.preventDefault();
  const f = e.target;
  const err = $('#formError');
  err.classList.add('hidden');
  f.querySelectorAll('.field').forEach((x) => x.classList.remove('invalid'));
  const data = Object.fromEntries(new FormData(f));
  const missing = ['name', 'phone', 'car'].filter((k) => !data[k]?.trim());
  missing.forEach((k) => f.elements[k].closest('.field').classList.add('invalid'));
  if (missing.length) { showErr('Uzupełnij wymagane pola.'); f.elements[missing[0]].focus(); return; }
  if (!$('#f-consent').checked) { showErr('Zaznacz zgodę na przetwarzanie danych.'); return; }

  const btn = $('#submitBtn');
  btn.disabled = true;
  btn.textContent = 'Rezerwuję…';
  try {
    const res = await api('/api/bookings', {
      method: 'POST',
      body: JSON.stringify({
        ...data, consent: true,
        services: [...state.selected], size: state.size, date: state.date, time: state.option.time,
      }),
    });
    showDone(res, data);
  } catch (ex) {
    showErr(ex.message);
    if (ex.status === 409) {
      toast('Termin zajęty — wybierz inny.');
      state.option = null;
      state.availability = {};
      setTimeout(() => goto(2), 1200);
    }
  } finally {
    btn.disabled = false;
    btn.textContent = 'Zarezerwuj termin';
  }

  function showErr(msg) { err.textContent = msg; err.classList.remove('hidden'); }
}

function showDone(res, data) {
  state.done = { ...res, name: data.name };
  $('#doneCode').textContent = res.code;
  const q = state.quote;
  const when = q.multiDay
    ? `${longDate(res.start.slice(0, 10))}, oddanie auta ${res.start.slice(11)}<br><span class="muted">Planowany odbiór: ${longDate(res.end.slice(0, 10))}, od ${res.end.slice(11)}</span>`
    : `${longDate(res.start.slice(0, 10))}, ${res.start.slice(11)}–${res.end.slice(11)}`;
  $('#doneList').innerHTML = `
    <dt>Termin</dt><dd>${when}</dd>
    <dt>Usługi</dt><dd>${res.services.map((s) => esc(s.name)).join('<br>')}</dd>
    <dt>Auto</dt><dd>${esc(res.car)}</dd>
    <dt>Szacunkowo</dt><dd>${pln(res.price)}</dd>
    <dt>Miejsce</dt><dd>${esc(cfg.business.name)}, ${esc(cfg.business.postcode)} ${esc(cfg.business.city)}</dd>`;
  goto(4);
}

function downloadIcs() {
  const r = state.done;
  const t = (s) => s.replace(/[-:]/g, '') + '00';
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Detailingowy//Rezerwacje//PL', 'BEGIN:VEVENT',
    `UID:${r.code}@detailingowy.eu`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`,
    `DTSTART;TZID=Europe/Warsaw:${t(r.start)}`,
    `DTEND;TZID=Europe/Warsaw:${t(state.quote.multiDay ? r.start.slice(0, 11) + String(Number(r.start.slice(11, 13)) + 1).padStart(2, '0') + r.start.slice(13) : r.end)}`,
    `SUMMARY:Detailingowy — ${state.quote.multiDay ? 'oddanie auta' : 'detailing'} (${r.code})`,
    `DESCRIPTION:${r.services.map((s) => s.name).join(', ')}. Tel. ${cfg.business.phone}`,
    `LOCATION:${cfg.business.name}\\, ${cfg.business.postcode} ${cfg.business.city}`,
    'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
  a.download = `detailingowy-${r.code}.ics`;
  a.click();
}

// ---------- start ----------
async function init() {
  $('#year').textContent = new Date().getFullYear();
  try {
    cfg = await api('/api/config');
  } catch {
    document.querySelector('.layout').innerHTML = '<div class="error-box">Nie udało się wczytać systemu rezerwacji. Zadzwoń: <a href="tel:+48600735133">600 735 133</a></div>';
    return;
  }
  const b = cfg.business;
  $('#phoneLink').href = b.phoneHref;
  $('#phoneText').textContent = b.phone.replace('+48 ', '');
  const h = b.hours;
  $('#hoursFoot').textContent = `Pon—Pt ${h['1'][0]}—${h['1'][1]} · Sob ${h['6'] ? `${h['6'][0]}—${h['6'][1]}` : 'nieczynne'}`;

  // preselekcja usługi z linku: /?usluga=ceramika
  const pre = new URLSearchParams(location.search).get('usluga');
  if (pre && cfg.services.some((s) => s.id === pre)) state.selected.add(pre);

  renderSizes();
  renderServices();
  renderSummary();

  $('#sizes').addEventListener('click', (e) => {
    const b = e.target.closest('[data-size]');
    if (!b) return;
    state.size = b.dataset.size;
    resetDate();
    renderSizes(); renderServices(); renderSummary();
  });
  $('#services').addEventListener('click', (e) => {
    const b = e.target.closest('[data-svc]');
    if (b) toggleService(b.dataset.svc);
  });
  $('#toStep2').addEventListener('click', () => goto(2));
  $('#toStep3').addEventListener('click', () => goto(3));
  document.querySelectorAll('[data-back]').forEach((b) => b.addEventListener('click', () => goto(Number(b.dataset.back))));
  $('#calDays').addEventListener('click', (e) => {
    const b = e.target.closest('[data-date]');
    if (b) pickDate(b.dataset.date);
  });
  $('#slots').addEventListener('click', (e) => {
    const b = e.target.closest('[data-slot]');
    if (b) pickSlot(Number(b.dataset.slot));
  });
  $('#calPrev').addEventListener('click', () => { const { y, m } = state.month; state.month = m === 0 ? { y: y - 1, m: 11 } : { y, m: m - 1 }; loadMonth(); });
  $('#calNext').addEventListener('click', () => { const { y, m } = state.month; state.month = m === 11 ? { y: y + 1, m: 0 } : { y, m: m + 1 }; loadMonth(); });
  $('#form').addEventListener('submit', submit);
  $('#icsBtn').addEventListener('click', downloadIcs);
}

init();
