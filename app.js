/* Lingua Reader — шаг 1 (локальный режим)
   Читалка EPUB: тап по слову → перевод с контекстом (Gemini), фраза двумя тапами,
   листание тапом по краям и свайпом, шторка перевода, Aa, оглавление, закладки,
   цитаты и заметки, поиск по книге, слова по книгам. Всё хранится в этом браузере. */
// @ts-check — типы проверяет `npm run types` (TypeScript без сборки), внешние имена описаны в types.d.ts
(() => {
'use strict';

const VER = 51; // как в sw.js (lingua-vNN), видно в профиле

/* ================= утилиты ================= */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  if (props) for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e;
}
// как replaceChildren, но без пустых: сам он печатает null словом «null»
const put = (el, ...kids) => el.replaceChildren(...kids.filter(k => k != null && k !== false && k !== ''));
const P = {
  back: '<path d="m15 18-6-6 6-6"/>', chev: '<path d="m9 6 6 6-6 6"/>', up: '<path d="m6 15 6-6 6 6"/>',
  speak: '<path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>',
  star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/>',
  quote: '<path d="M7 7h4v4c0 3-1.5 5-4 6M15 7h4v4c0 3-1.5 5-4 6"/>', note: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  mark: '<path d="M6 3h12v18l-6-4-6 4z"/>', check: '<path d="m5 12 5 5 9-10"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>', ext: '<path d="M7 17 17 7M9 7h8v8"/>',
  flame: '<path d="M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5.3 1.6 1 2.6 2 3 0-3 .5-5.5 1-8.5z"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  chart: '<path d="M5 20V11M12 20V5M19 20v-6"/>'
};
const ico = (n, size = 22, extra = '') => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'i'); s.setAttribute('aria-hidden', 'true'); s.style.cssText = `width:${size}px;height:${size}px;${extra}`; s.innerHTML = P[n]; return s; };
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { toast('Память браузера переполнена'); } }
};
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const norm = s => String(s || '').replace(/\s+/g, ' ').trim();
let toastT; function toast(m, ms = 2400) { const t = $('#toast'); t.textContent = m; t.style.display = 'block'; clearTimeout(toastT); toastT = setTimeout(() => t.style.display = 'none', ms); }
// скачать файл с процентами: книги с картинками весят 5–12 МБ, без цифр кажется, что всё зависло
async function fetchBuf(url, onPct) {
  const r = await fetch(url); if (!r.ok) throw new Error('HTTP ' + r.status);
  const total = +(r.headers.get('content-length') || 0);
  if (!total || !r.body || !onPct) return r.arrayBuffer();
  const rd = r.body.getReader(), parts = []; let got = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; onPct(Math.min(99, Math.floor(got * 100 / total))); }
  const out = new Uint8Array(got); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out.buffer;
}
const buzz = (ms = 8) => { try { navigator.vibrate && navigator.vibrate(ms); } catch (e) {} };
const isDesk = () => matchMedia('(min-width:900px)').matches;
// читалка (epub.js + JSZip, ~320 КБ) нужна только для книг: грузим после показа библиотеки, а не до него
let epubP = null;
const loadEpub = () => /** @type {any} */ (window).ePub ? Promise.resolve() : epubP || (epubP = (async () => {
  const add = src => new Promise((ok, no) => { const el = document.createElement('script'); el.src = src; el.onload = ok; el.onerror = () => { el.remove(); no(new Error('Не удалось загрузить читалку. Проверьте интернет.')); }; document.head.append(el); });
  try { await add('lib/jszip.min.js'); await add('lib/epub.min.js'); } catch (e) { epubP = null; throw e; }
})());
const addScript = src => new Promise((ok, no) => { const el = document.createElement('script'); el.src = src; el.onload = ok; el.onerror = () => { el.remove(); no(new Error('Не удалось загрузить обработку PDF. Проверьте интернет.')); }; document.head.append(el); });
// переделка PDF (pdf.js ~370 КБ + обработчик ~1,1 МБ) нужна только при добавлении PDF
let pdfP = null;
const loadPdf = () => window.LRPdf ? Promise.resolve() : pdfP || (pdfP = (async () => {
  try { await loadEpub(); await addScript('lib/pdf.min.js'); await addScript('pdf2epub.js'); } catch (e) { pdfP = null; throw e; }
})());
// Распознавание сканов (tesseract.js в lib/ocr/: ~4 МБ ядро + 3 МБ английский словарь, словарь потом хранится
// в IndexedDB) — грузится, только если человек согласился распознать скан
let ocrP = null;
const loadOcr = () => window.Tesseract ? Promise.resolve() : ocrP || (ocrP = addScript('lib/ocr/tesseract.min.js').catch(e => { ocrP = null; throw e; }));
const OCR_SEC = 2.5; // секунд на страницу на телефоне — для оценки времени
// скан без текста: спросить и вернуть распознавание для LRPdf.convert, или null
function askOcr(pages) {
  return new Promise(done => {
    let decided = false;
    const no = () => { if (decided) return; decided = true; closeModal(); done(null); };
    const min = Math.max(1, Math.round(pages * OCR_SEC / 60));
    $('#toast').style.display = 'none';
    openModal([h('div', { class: 'ocr' },
      h('h3', { class: 'ocr-h', text: 'Это скан страниц' }),
      h('p', null, 'В этом PDF нет текста, только картинки страниц. Сайт может распознать текст прямо на телефоне: ' + pages + ' стр., около ' + min + ' мин. Картинки со страниц в книгу не попадут.'),
      h('p', { class: 'muted', text: 'В первый раз загрузится распознавание — около 7 МБ.' }),
      h('button', { class: 'btn primary', onclick: () => { decided = true; done(ocrRunner(pages)); } }, 'Распознать'),
      h('button', { class: 'btn', onclick: no }, 'Не надо'))], { onClose: no });
  });
}
function ocrRunner(pages) {
  let worker = null, over = false, n = 0, stop = () => {};
  const stopped = new Promise((_, no) => { stop = () => no(Object.assign(new Error('Распознавание отменено.'), { code: 'pdf_user' })); }); stopped.catch(() => {});
  const end = () => { over = true; if (worker) worker.terminate().catch(() => {}); };
  const cancel = () => { if (over) return; end(); stop(); closeModal(); };
  const bar = h('i', { style: 'width:0%' }), label = h('div', { class: 'ocr-st', text: 'Загружаю распознавание…' });
  const set = (t, f) => { label.textContent = t; bar.style.width = Math.round(Math.min(1, f) * 100) + '%'; };
  openModal([h('div', { class: 'ocr' },
    h('h3', { class: 'ocr-h', text: 'Распознаю скан' }), label,
    h('div', { class: 'bar', style: 'height:6px' }, bar),
    h('p', { class: 'muted', text: 'Не закрывайте сайт и не блокируйте телефон, пока идёт распознавание.' }),
    h('button', { class: 'btn', onclick: cancel }, 'Отмена'))], { onClose: cancel });
  const abs = p => new URL(p, location.href).href;
  const ready = (async () => {
    await loadOcr();
    const w = await window.Tesseract.createWorker('eng', 1, { workerPath: abs('lib/ocr/worker.min.js'), corePath: abs('lib/ocr/'), langPath: abs('lib/ocr'),
      logger: m => { if (!n && m && /^loading/.test(m.status || '')) set('Загружаю распознавание… ' + Math.round((m.progress || 0) * 100) + '%', (m.progress || 0) * 0.05); } });
    if (over) { w.terminate().catch(() => {}); return w; }
    return (worker = w);
  })();
  ready.catch(() => {});
  return {
    async recognize(canvas) {
      const w = await Promise.race([ready, stopped]);
      n++; set('Распознаю страницу ' + n + ' из ' + pages, (n - 1) / pages);
      const r = await Promise.race([w.recognize(canvas, {}, { blocks: true, text: false }), stopped]);
      return r.data.blocks;
    },
    finish() { if (over) return; end(); modalOnClose = null; closeModal(); },
  };
}
function speak(text, rate = 0.9) { try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.lang = 'en-US'; u.rate = rate; const v = speechSynthesis.getVoices().find(v => /^en(-|_)US/i.test(v.lang)); if (v) u.voice = v; speechSynthesis.speak(u); } catch (e) {} }

/* ================= облако ================= */
const CFG = window.LR_CONFIG || {};
const CLOUD = !!(CFG.SUPABASE_URL && CFG.SUPABASE_KEY && window.supabase);
const sb = CLOUD ? window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' } }) : null;
let user = null, keyLast4 = '', lastRegion = '', lastModel = '', lastTiming = '', lastEnd = '', loggedFor = '';
const REGION_NAMES = { 'eu-west-3': 'Париж', 'eu-central-1': 'Франкфурт', 'eu-west-1': 'Ирландия', 'eu-west-2': 'Лондон' };

/* ================= данные ================= */
const DEF = { level: '', font: 'lit', size: 19, lh: 'm', margin: 'm', theme: 'paper', model: 'gemini-3.5-flash-lite', revDir: 'en', sound: true, goal: 10, flow: 'paged' };
let S = Object.assign({}, DEF, LS.get('lr_s', {}));
const fixModel = () => { if (!S.model || /^gemini-(2\.5|3\.8)-flash$/.test(S.model)) S.model = DEF.model; };
fixModel();
// «Знаю» из «Слов главы» — основы слов в настройках S.known: синхронизируются с ними и складываются с разных устройств
const KNOWN_MAX = 5000;
const mergeKnown = (...lists) => { const out = [...new Set(lists.flatMap(l => Array.isArray(l) ? l : []))]; return out.length > KNOWN_MAX ? out.slice(-KNOWN_MAX) : out; };
if (localStorage.getItem('lr_known')) { S.known = mergeKnown(S.known, LS.get('lr_known', [])); LS.set('lr_s', S); localStorage.removeItem('lr_known'); } // отметки до синхронизации
localStorage.removeItem('lr_chwtr'); // старый кэш перевода слов главы: теперь слова и перевод лежат в lr_chwpick
const saveS = () => { LS.set('lr_s', S); schedule(); };
let books = LS.get('lr_books', []);
let words = LS.get('lr_words', []);
let notes = LS.get('lr_notes', []);
let marks = LS.get('lr_marks', []);
const DEV = LS.get('lr_dev', '') || (() => { const d = uid().slice(-6); LS.set('lr_dev', d); return d; })();
let days = LS.get('lr_days', []);
const saveDays = () => { LS.set('lr_days', days); schedule(); };
const saveBooks = () => { LS.set('lr_books', books); schedule(); }, saveWords = () => { LS.set('lr_words', words); schedule(); }, saveNotes = () => { LS.set('lr_notes', notes); schedule(); }, saveMarks = () => { LS.set('lr_marks', marks); schedule(); };
const getKey = () => CLOUD ? (keyLast4 ? '••••' + keyLast4 : '') : LS.get('lr_key', '');

const DAY = 86400000;
/* --- синхронизация: локально сразу, на сервер с задержкой; сервер — главный --- */
const EMPTY_SNAP = () => ({ book: {}, word: {}, note: {}, mark: {}, day: {}, set: {} });
let snap = LS.get('lr_snap', null) || EMPTY_SNAP(); if (!snap.day) snap.day = {};
let queue = LS.get('lr_queue', {});
// какую версию каждой записи (время записи на сервере) устройство видело последней. Правка с устройства
// конфликтует, только если сервер с тех пор изменился, — часы устройства в этом не участвуют
let srvAt = LS.get('lr_seen', {});
const qItem = (kind, id, data) => ({ kind, id, data, base: srvAt[kind + '|' + id] || '' });
let syncT = null, syncing = false;
const KARR = { book: () => books, word: () => words, note: () => notes, mark: () => marks, day: () => days };
function diffAll() {
  for (const k of Object.keys(KARR)) {
    const seen = new Set();
    for (const o of KARR[k]()) { if (!o || !o.id) continue; seen.add(o.id); const j = JSON.stringify(o); if (snap[k][o.id] !== j) { snap[k][o.id] = j; queue[k + '|' + o.id] = qItem(k, o.id, o); } }
    for (const id of Object.keys(snap[k])) if (!seen.has(id)) { delete snap[k][id]; queue[k + '|' + id] = qItem(k, id, null); }
  }
  const js = JSON.stringify(S); if (snap.set.S !== js) { snap.set.S = js; queue['set|S'] = qItem('set', 'S', S); }
}
function schedule() { if (!CLOUD || !user) return; diffAll(); LS.set('lr_snap', snap); LS.set('lr_queue', queue); clearTimeout(syncT); syncT = setTimeout(flush, 1200); updSync(); }
/* --- связь. Без интернета сайт работает дальше: всё сохраняется на устройстве и уходит на сервер, когда связь вернётся --- */
const sync = { offline: false, err: '', okAt: LS.get('lr_syncok', 0) };
const isNetErr = e => !!e && (e.name === 'TypeError' || e.name === 'AuthRetryableFetchError' || /fetch|network|load failed|timeout|offline/i.test(String(e.message || e)));
function setOffline(v) {
  if (sync.offline === v) return;
  sync.offline = v; updNet();
  if (!v) { upgradeSession(); flush(); }
}
function updNet() { $('#netBar').classList.toggle('on', CLOUD && sync.offline && !!user && current !== 'Login'); updSync(); }
// строка «Синхронизация» в профиле
function syncText() {
  const n = Object.keys(queue).length;
  if (sync.offline) return n ? 'нет сети · ждёт отправки ' + n : 'нет сети';
  if (sync.err) return 'ошибка · не отправлено ' + n;
  if (n) return 'отправляю ' + n + '…';
  return 'всё сохранено';
}
function updSync() { const el = document.getElementById('syncVal'); if (el) el.textContent = syncText(); }
async function flush() {
  if (!CLOUD || !user || !user.email || syncing || sync.offline) return;
  const items = Object.entries(queue); if (!items.length) { updSync(); return; }
  syncing = true; let bad = false, err = '';
  try {
    const now = new Date().toISOString();
    // каждый вид отдельно: если сервер не примет один (например, база ещё не знает новый вид), остальные всё равно уйдут
    const kinds = {}; for (const e of items) (kinds[e[1].kind] = kinds[e[1].kind] || []).push(e);
    for (const list of Object.values(kinds)) {
      for (let i = 0; i < list.length; i += 200) {
        const part = list.slice(i, i + 200);
        const rows = part.map(([, it]) => ({ kind: it.kind, id: it.id, data: it.data ? JSON.parse(JSON.stringify(it.data)) : {}, deleted: !it.data, updated_at: now }));
        const r = await sb.from('items').upsert(rows, { onConflict: 'user_id,kind,id' }).select('kind,id,updated_at');
        if (r.error) { if (isNetErr(r.error)) throw r.error; bad = true; err = part[0][1].kind + ': ' + r.error.message; logErr('sync ' + part[0][1].kind, r.error); break; }
        for (const x of r.data || []) srvAt[x.kind + '|' + x.id] = x.updated_at;
        // запись ушла; если её успели изменить ещё раз во время отправки — новая правка опирается на нашу же версию, это не конфликт
        for (const [k, it] of part) { if (queue[k] === it) delete queue[k]; else if (queue[k] && srvAt[k]) queue[k].base = srvAt[k]; }
      }
    }
    if (!bad) { sync.okAt = Date.now(); LS.set('lr_syncok', sync.okAt); }
    sync.err = err;
  } catch (e) { bad = true; if (isNetErr(e)) setOffline(true); else { sync.err = String(e.message || e); logErr('sync', e); } }
  finally { syncing = false; LS.set('lr_queue', queue); LS.set('lr_seen', srvAt); } // и при обрыве связи: уже отправленное помнится после перезапуска
  updSync();
  if (bad && !sync.offline) { clearTimeout(syncT); syncT = setTimeout(flush, 30000); }
  else if (!bad && Object.keys(queue).length) { clearTimeout(syncT); syncT = setTimeout(flush, 300); } // правки, сделанные во время отправки
}
// Забрать данные с сервера. Обычно — только изменённое с прошлого раза; целиком — раз в сутки и при входе
async function pull(full) {
  const mark = LS.get('lr_pulled', null);
  if (!mark || !mark.at || Date.now() - (mark.full || 0) > DAY) full = true;
  const since = full ? null : new Date(Date.parse(mark.at) - 120000).toISOString(); // запас на запись, которая шла в тот же момент
  const all = [];
  try {
    for (let from = 0; ; from += 1000) {
      let q = sb.from('items').select('kind,id,data,deleted,updated_at');
      if (since) q = q.gt('updated_at', since);
      const r = await q.order('kind').order('id').range(from, from + 999).retry(false); // повторяем сами (связь вернулась, раз в полминуту), а отсутствие сети видно сразу
      if (r.error) throw r.error; all.push(...r.data); if (r.data.length < 1000) break;
    }
  } catch (e) { if (isNetErr(e)) setOffline(true); else logErr('pull', e); throw e; }
  if (sync.offline) { sync.offline = false; updNet(); } // без setOffline: отправлять очередь можно только после сверки ниже
  let newest = full ? 0 : Date.parse(mark.at) || 0;
  for (const r of all) newest = Math.max(newest, Date.parse(r.updated_at) || 0);
  // неотправленное с устройства против сервера: остаётся то, что новее. Иначе давно не открывавшийся телефон
  // затёр бы своим старым состоянием свежее с другого устройства
  const srv = new Map(all.map(r => [r.kind + '|' + r.id, r]));
  const stamp = (k, d) => !d ? 0 : k === 'book' ? (d.lastRead || d.added || 0) : Math.max(d.seen || 0, d.t || 0);
  let dropped = false;
  const myKnown = S.known; // настройки могут уступить серверу, а отметки «Знаю» — нет
  for (const [key, it] of Object.entries(queue)) {
    const r = srv.get(key); if (!r || it.kind === 'day') continue; // статистика дней своя у каждого устройства
    const st = Date.parse(r.updated_at) || 0;
    let older;
    if ('base' in it) {
      if (it.base && st <= Date.parse(it.base)) continue; // сервер не менялся с тех пор, как устройство его видело
      // правили и здесь, и на другом устройстве: у книги решает место чтения, у слова — последнее повторение, иначе — сервер
      older = (it.kind === 'book' || it.kind === 'word') && it.data && !r.deleted ? stamp(it.kind, r.data) >= stamp(it.kind, it.data) : true;
    } else older = !!it.data && (it.kind === 'book' || it.kind === 'word') && (r.deleted ? st : stamp(it.kind, r.data)) > stamp(it.kind, it.data); // записи старого формата
    if (older) { delete queue[key]; dropped = true; } else { it.base = r.updated_at; dropped = true; }
  }
  for (const r of all) srvAt[r.kind + '|' + r.id] = r.updated_at;
  LS.set('lr_seen', srvAt);
  if (dropped) LS.set('lr_queue', queue);
  // целиком — собираем заново; частично — накладываем изменения на то, что уже есть
  const by = full ? { book: [], word: [], note: [], mark: [], day: [] } : { book: books.slice(), word: words.slice(), note: notes.slice(), mark: marks.slice(), day: days.slice() };
  let set = null;
  for (const row of all) {
    if (row.kind === 'set') { if (!row.deleted) set = row.data; continue; }
    const arr = by[row.kind]; if (!arr) continue;
    if (!full) { const i = arr.findIndex(x => x.id === row.id); if (i >= 0) arr.splice(i, 1); }
    if (!row.deleted) arr.push(row.data);
  }
  for (const it of Object.values(queue)) { if (it.kind === 'set') continue; const arr = by[it.kind]; const i = arr.findIndex(x => x.id === it.id); if (it.data) { if (i >= 0) arr[i] = it.data; else arr.push(it.data); } else if (i >= 0) arr.splice(i, 1); }
  const byT = (a, b) => (b.t || b.added || 0) - (a.t || a.added || 0);
  // книги обновляем на месте: читалка держит ссылку на объект, а более свежее место чтения с устройства не теряем
  const mine = new Map(books.map(b => [b.id, b])), ahead = {};
  by.book = by.book.map(d => {
    const o = mine.get(d.id); if (!o || o === d) return d;
    const keep = {};
    if ((o.lastRead || 0) > (d.lastRead || 0)) { for (const k of ['cfi', 'pct', 'left', 'chapter', 'lastRead']) if (o[k] !== undefined) keep[k] = o[k]; ahead[d.id] = JSON.stringify(d); }
    return Object.assign(o, d, keep);
  });
  books = by.book.sort(byT); words = by.word.sort(byT); notes = by.note.sort(byT); marks = by.mark.sort(byT); days = by.day;
  if (set && !queue['set|S']) { S = Object.assign({}, DEF, set); fixModel(); }
  const known = mergeKnown(set && set.known, myKnown, S.known), knownAhead = known.length !== ((set && set.known) || []).length;
  if (known.length) S.known = known;
  LS.set('lr_books', books); LS.set('lr_words', words); LS.set('lr_notes', notes); LS.set('lr_marks', marks); LS.set('lr_days', days); LS.set('lr_s', S);
  snap = EMPTY_SNAP();
  for (const k of Object.keys(KARR)) for (const o of KARR[k]()) snap[k][o.id] = JSON.stringify(o);
  Object.assign(snap.book, ahead); // место на устройстве новее серверного — отправить
  snap.set.S = JSON.stringify(S);
  if (knownAhead) delete snap.set.S; // на сервере не хватает отметок этого устройства — отправить настройки заново
  LS.set('lr_snap', snap);
  LS.set('lr_pulled', { at: newest ? new Date(newest).toISOString() : '', full: full ? Date.now() : mark.full });
  if (Object.keys(ahead).length || knownAhead) schedule();
  if (Object.keys(queue).length) flush();
  updSync();
}
/* --- журнал ошибок: тихо уходит на сервер (таблица errors), чтобы узнавать о сбоях раньше, чем о них напишут --- */
const errQ = [], errSeen = new Set(); let errT = null, errOff = false;
function logErr(place, e) {
  try {
    console.warn(place, e);
    const msg = String((e && e.message) || e || '').slice(0, 500);
    if (!CLOUD || errOff || !msg || /ResizeObserver loop|^Script error/.test(msg) || errSeen.size >= 30 || errSeen.has(place + msg)) return;
    errSeen.add(place + msg);
    errQ.push({ ver: VER, place: String(place).slice(0, 80), msg, stack: String((e && e.stack) || '').slice(0, 2000), ua: navigator.userAgent.slice(0, 300), screen: current });
    clearTimeout(errT); errT = setTimeout(sendErrs, 5000);
  } catch (x) {}
}
async function sendErrs() {
  if (!errQ.length) return;
  if (!user || !user.email || sync.offline) { clearTimeout(errT); errT = setTimeout(sendErrs, 60000); return; }
  const rows = errQ.splice(0);
  try { const r = await sb.from('errors').insert(rows); if (r.error) throw r.error; }
  catch (e) { if (isNetErr(e)) { errQ.unshift(...rows); errT = setTimeout(sendErrs, 60000); } else { errOff = true; console.warn('errors log off', e); } } // нет таблицы — молчим до перезагрузки
}
addEventListener('error', e => logErr('window', e.error || e.message));
addEventListener('unhandledrejection', e => logErr('promise', e.reason));
const bookPath = b => user.id + '/' + b.id + '.epub';
async function uploadBook(b, buf) {
  if (!CLOUD || !user) return;
  const r = await sb.storage.from('books').upload(bookPath(b), new Blob([buf], { type: 'application/epub+zip' }), { contentType: 'application/epub+zip', upsert: true });
  if (r.error) throw new Error(r.error.message || 'не удалось загрузить файл');
  b.up = true; saveBooks();
}
async function ensureUploads() {
  for (const b of books.filter(x => !x.up && !x.cat)) { try { const buf = await files.get(b.id); if (buf) await uploadBook(b, buf); } catch (e) { console.warn('upload', e); } }
}

/* ================= статистика: дни, серия, цель ================= */
// строка на день и устройство: id = YYYY-MM-DD_dev, чтобы два устройства не перетирали друг друга
/** @param {number|Date} [t] */
const dkey = (t = Date.now()) => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
function today() { const id = dkey() + '_' + DEV; let d = days.find(x => x.id === id); if (!d) { d = { id, date: dkey(), read: 0, rev: 0, got: 0 }; days.push(d); } return d; }
function dayTotals() { const m = {}; for (const d of days) { const x = m[d.date] || (m[d.date] = { read: 0, rev: 0, got: 0, saved: 0 }); x.read += d.read || 0; x.rev += d.rev || 0; x.got += d.got || 0; } for (const w of words) if (w.t) { const k = dkey(w.t); (m[k] || (m[k] = { read: 0, rev: 0, got: 0, saved: 0 })).saved++; } return m; }
const activeDay = x => x && (x.read >= 60 || x.rev > 0 || x.saved > 0);
function streakInfo() {
  const m = dayTotals(); let cur = 0; const t = new Date(); t.setHours(12, 0, 0, 0);
  const todayOn = activeDay(m[dkey(t)]); if (!todayOn) t.setDate(t.getDate() - 1);
  while (activeDay(m[dkey(t)])) { cur++; t.setDate(t.getDate() - 1); }
  let best = 0, run = 0, prev = null;
  for (const k of Object.keys(m).filter(k => activeDay(m[k])).sort()) { const d = new Date(k + 'T12:00:00'); run = prev && Math.round((+d - +prev) / DAY) === 1 ? run + 1 : 1; best = Math.max(best, run); prev = d; }
  return { cur, best: Math.max(best, cur), todayOn, m };
}
// время чтения: считаем, пока открыта книга, вкладка видна и было действие за последние 2 минуты
let lastAct = 0, readAcc = 0;
const act = () => { lastAct = Date.now(); };
setInterval(() => {
  if (current !== 'Reader' || document.visibilityState !== 'visible' || Date.now() - lastAct > 120000) return;
  readAcc += 5;
  if (readAcc >= 60) { today().read += readAcc; readAcc = 0; saveDays(); }
}, 5000);
document.addEventListener('touchstart', () => {}, { passive: true }); // без этого Safari не включает :active (анимация нажатия)
document.addEventListener('pointerdown', act, true); document.addEventListener('keydown', act, true);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && readAcc) { today().read += readAcc; readAcc = 0; saveDays(); } });

const FONTS = [
  { id: 'lit', name: 'Literata', css: 'Literata, Georgia, serif' },
  { id: 'mer', name: 'Merriweather', css: 'Merriweather, Georgia, serif' },
  { id: 'pts', name: 'PT Serif', css: '"PT Serif", Georgia, serif' },
  { id: 'lor', name: 'Lora', css: 'Lora, Georgia, serif' },
  { id: 'int', name: 'Inter', css: 'Inter, system-ui, sans-serif' }
];
const FONT_Q = { lit: 'Literata:ital,opsz,wght@0,7..72,400;0,7..72,600;1,7..72,400', mer: 'Merriweather:ital,wght@0,400;0,700;1,400', pts: 'PT+Serif:ital,wght@0,400;0,700;1,400', lor: 'Lora:ital,wght@0,400;0,600;1,400', int: 'Inter:ital,wght@0,400;0,600;1,400' };
const fontUrl = id => 'https://fonts.googleapis.com/css2?family=' + (FONT_Q[id] || FONT_Q.lit) + '&display=swap'; // в книгу грузим только выбранный шрифт
const LH = { s: 1.45, m: 1.62, l: 1.85 }, GUT = { s: 16, m: 26, l: 40 };
const THEME = {
  paper: { page: '#FBF8F1', text: '#2A2620', sel: '#F6E3A1', selOp: '0.75', blend: 'multiply', saved: '#6FAF98', quote: '#F6E3A1' },
  sepia: { page: '#F1E4C8', text: '#3B2F1E', sel: '#EBC873', selOp: '0.75', blend: 'multiply', saved: '#5E9C84', quote: '#EBC873' },
  night: { page: '#1E1D1A', text: '#D9D4C7', sel: '#8A7330', selOp: '0.9', blend: 'normal', saved: '#4E8C77', quote: '#6B5A23' }
};

/* файлы книг — IndexedDB */
const files = {
  db: null,
  open() { return this.db || (this.db = new Promise((res, rej) => { const r = indexedDB.open('lr-files', 1); r.onupgradeneeded = () => r.result.createObjectStore('f'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); })); },
  async put(k, v) { const db = await this.open(); return new Promise((res, rej) => { const t = db.transaction('f', 'readwrite'); t.objectStore('f').put(v, k); t.oncomplete = res; t.onerror = () => rej(t.error); }); },
  async get(k) { const db = await this.open(); return new Promise(res => { const r = db.transaction('f').objectStore('f').get(k); r.onsuccess = () => res(r.result); r.onerror = () => res(undefined); }); },
  async del(k) { const db = await this.open(); return new Promise(res => { const t = db.transaction('f', 'readwrite'); t.objectStore('f').delete(k); t.oncomplete = res; t.onerror = res; }); }
};
/* готовые переводы: в памяти для мгновенного показа, на диске — в IndexedDB.
   В localStorage им было тесно: в Safari там около 5 МБ на всё, и при переполнении переставали сохраняться книги */
const cache = {}, CACHE_MAX = 4000;
const tc = {
  db: null,
  open() { return this.db || (this.db = new Promise((res, rej) => { const r = indexedDB.open('lr-cache', 1); r.onupgradeneeded = () => r.result.createObjectStore('c'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); })); },
  async run(fn) { const db = await this.open(); return new Promise((res, rej) => { const t = db.transaction('c', 'readwrite'); fn(t.objectStore('c')); t.oncomplete = () => res(); t.onerror = () => rej(t.error); }); },
  async load() {
    const old = LS.get('lr_cache', null); // переезд из localStorage
    if (old) { const t = Date.now(); await this.run(st => Object.entries(old).forEach(([k, r], i) => st.put({ r, t: t - 1e6 + i }, k))); localStorage.removeItem('lr_cache'); }
    const db = await this.open(), all = [];
    await new Promise(res => { const q = db.transaction('c').objectStore('c').openCursor(); q.onsuccess = () => { const c = q.result; if (!c) return res(); all.push([c.key, c.value]); c.continue(); }; q.onerror = () => res(); });
    all.sort((a, b) => a[1].t - b[1].t).forEach(([k, v]) => { if (!(k in cache)) cache[k] = v.r; });
  },
  put(k, r) {
    delete cache[k]; cache[k] = r; // в конец: самые старые — первые
    const ks = Object.keys(cache), drop = ks.length > CACHE_MAX ? ks.slice(0, 500) : [];
    drop.forEach(x => delete cache[x]);
    this.run(st => { st.put({ r, t: Date.now() }, k); drop.forEach(x => st.delete(x)); }).catch(e => logErr('cache put', e));
  },
  clear() { for (const x in cache) delete cache[x]; return this.run(st => st.clear()).catch(() => {}); }
};
tc.load().catch(e => console.warn('cache load', e));

/* ================= экраны и навигация ================= */
const SCREENS = ['Login', 'Level', 'Key', 'Lib', 'Words', 'Review', 'Profile', 'Reader'];
const TABBED = new Set(['Lib', 'Words', 'Review', 'Profile']);
let current = '';
/* живой пример на экране входа: три предложения по кругу, пока экран открыт.
   В скрытой вкладке замирает и продолжает с того же шага; при «Уменьшении движения» — статичная картинка */
const LG = [
  ['It was ', 'raining cats and dogs', '.', 'дождь из кошек и собак', 'лил как из ведра'],
  ['The test was ', 'a piece of cake', '.', 'кусок торта', 'проще простого'],
  ['You’ll do great. ', 'Break a leg', '!', 'сломай ногу', 'ни пуха ни пера']
];
let lgRun = 0;
async function lgDemo() {
  const run = ++lgRun, box = $('#lgDemo'), rep = $('.lg-rep'), days = $$('.lg-rep em');
  const q = s => box.querySelector(s), put3 = e => { q('.pre').textContent = e[0]; q('.hlt').textContent = e[1]; q('.post').textContent = e[2]; q('.lg-vs s').textContent = e[3]; q('.lg-vs strong').textContent = e[4]; };
  put3(LG[0]); days.forEach(d => d.classList.remove('now', 'past'));
  if (matchMedia('(prefers-reduced-motion:reduce)').matches) { box.className = 'lg-demo'; rep.classList.remove('anim'); return; }
  box.className = 'lg-demo anim pre0'; rep.classList.add('anim'); // сразу пустое поле: оно же задано в разметке
  const alive = () => run === lgRun && current === 'Login', sleep = ms => new Promise(r => setTimeout(r, ms));
  // ждём и, если вкладка скрыта, стоим на месте. Проверяем сами: событие visibilitychange приходит не во всех случаях
  const wait = async ms => { await sleep(ms); while (alive() && document.hidden) await sleep(400); if (!alive()) throw 0; };
  const step = async (cls, ms) => { box.classList.add(cls); await wait(ms); };
  const mouse = matchMedia('(hover:hover) and (pointer:fine)').matches;
  const day = i => { days.forEach((d, n) => { d.classList.toggle('past', n < i); d.classList.toggle('now', n === i); }); rep.style.setProperty('--p', Math.max(0, i) / (days.length - 1)); };
  try {
    day(-1); await wait(350);
    for (let k = 0; ; k++) {
      if (k) { await step('out', 400); day(-1); await wait(160); }
      box.className = 'lg-demo anim pre0'; put3(LG[k % LG.length]);
      const w = q('mark').offsetWidth; // одно измерение на предложение
      box.style.setProperty('--y', mouse ? '10px' : '14px');
      box.style.setProperty('--x0', (mouse ? 40 : w * 0.5 + 24) + 'px');
      box.style.setProperty('--x1', (mouse ? -6 : w * 0.5 - 12) + 'px');
      box.style.setProperty('--x2', (mouse ? w - 6 : w * 0.5 - 12) + 'px');
      box.style.setProperty('--drag', mouse ? '.85s' : '.4s');
      await wait(50); box.classList.remove('pre0'); await wait(450);
      await step('cur', 820);
      if (!mouse) { await step('tap', 150); box.classList.remove('tap'); }
      await step('hl', mouse ? 1000 : 520);
      await step('lit', 800); await step('str', 560); await step('mean', 520);
      for (let i = 0; i < days.length; i++) { day(i); await wait(i < days.length - 1 ? 420 : 1500); }
    }
  } catch (e) { if (e !== 0) console.warn(e); }
}
function show(name) {
  if (name !== 'Reader') { const nc = document.getElementById('nextCh'); if (nc) nc.classList.remove('on'); }
  const was = current === 'Login'; current = name;
  SCREENS.forEach(n => $('#s' + n).classList.toggle('on', n === name));
  document.body.classList.toggle('tabs', TABBED.has(name));
  document.body.classList.toggle('reading', name === 'Reader');
  $$('#tabbar button').forEach(b => { if (b.dataset.go === name) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  if (name !== 'Reader') { closeSheet(); closeModal(); document.body.classList.remove('chrome'); $('#askBar').classList.remove('on'); clearTimeout(askT); }
  if (name !== 'Login') lgRun++; else if (!was) lgDemo(); // уходим со входа — пример останавливается; повторный показ не начинает сначала
  if (name === 'Lib') renderLib();
  if (name === 'Words') renderWords();
  if (name === 'Profile') renderProfile();
  if (name === 'Review') { if (rv && rv.pos >= rv.queue.length && !rv.got.length && !rv.miss.length) rv = null; renderReview(); }
  updBadge(); if (CLOUD) updNet();
}
$$('#tabbar button').forEach(b => b.onclick = () => show(b.dataset.go));
function updBadge() {
  const b = $('#revBadge'); const n = words.filter(w => (w.due || 0) <= Date.now()).length; b.hidden = !n; b.textContent = n;
  // цифра на значке приложения на главном экране (Android, компьютер; iPhone — если разрешены уведомления)
  try { const nav = /** @type {any} */ (navigator); if (nav.setAppBadge) (n ? nav.setAppBadge(n) : nav.clearAppBadge()).catch(() => {}); } catch (e) {}
}

function applyTheme() {
  document.body.dataset.theme = S.theme;
  document.documentElement.style.setProperty('--gut', GUT[S.margin] + 'px');
  /** @type {HTMLMetaElement} */ (document.querySelector('meta[name=theme-color]')).content = getComputedStyle(document.body).getPropertyValue('--bg').trim() || '#F6F1E7';
}

/* ================= онбординг: уровень ================= */
const LEVELS = [['A1', 'Начинающий', 'Знаю базовые слова, читаю медленно'], ['A2', 'Элементарный', 'Читаю простые тексты со словарём'], ['B1', 'Средний', 'Понимаю общий смысл, но часто спотыкаюсь'], ['B2', 'Выше среднего', 'Читаю свободно, ищу оттенки и идиомы'], ['C1', 'Продвинутый', 'Нужны только редкие слова и нюансы']];
let lvlReturn = 'Key';
function renderLevels() {
  const box = $('#lvlList'); box.innerHTML = '';
  const cur = S.level || 'B1';
  LEVELS.forEach(([c, n, d]) => box.append(h('button', { class: 'lvl', role: 'radio', 'aria-checked': String(cur === c), onclick: () => { S.level = c; saveS(); renderLevels(); } },
    h('b', null, c), h('span', null, h('strong', { style: 'font-size:16px' }, n), h('small', null, d)))));
}
$('#lvlNext').onclick = () => { if (!S.level) { S.level = 'B1'; saveS(); } if (lvlReturn === 'Key') openKey(); else show(lvlReturn); };

/* ================= онбординг: ключ ================= */
let keyReturn = 'Lib';
function openKey(ret) { $('#keyNote').textContent = CLOUD ? 'Ключ сохраняется на сервере и больше не показывается в браузере. Переводы идут через сервер в Париже — VPN не нужен.' : 'Ключ хранится только в этом браузере. Запросы идут напрямую в Google, поэтому из России нужен VPN.'; keyReturn = ret || 'Lib'; $('#keyIn').value = ''; const k = getKey(); $('#keyIn').placeholder = k ? 'сохранён ••••' + k.slice(-4) : 'AQ.Ab…'; $('#keyMsg').innerHTML = ''; $('#keySkip').textContent = k ? 'Отмена' : 'Пропустить пока'; show('Key'); }
$('#keyBack').onclick = () => { if (keyReturn === 'Lib' && !getKey()) { lvlReturn = 'Key'; renderLevels(); show('Level'); } else show(keyReturn); };
$('#keySkip').onclick = () => show(keyReturn);
$('#keyPaste').onclick = async () => { try { $('#keyIn').value = (await navigator.clipboard.readText()).trim(); } catch (e) { toast('Нет доступа к буферу — вставьте вручную'); } };
$('#keySave').onclick = async () => {
  const v = $('#keyIn').value.trim() || getKey();
  const msg = $('#keyMsg');
  if (!v) { msg.replaceChildren(h('div', { class: 'err', text: 'Вставьте ключ.' })); return; }
  msg.replaceChildren(h('div', { class: 'muted' }, h('span', { class: 'spin' }), '  Проверяю ключ…'));
  $('#keySave').disabled = true;
  try {
    if (CLOUD) {
      const typed = $('#keyIn').value.trim();
      if (typed) { const r = await sb.rpc('set_api_key', { p_key: typed }); if (r.error) throw new Error(/bad key/.test(r.error.message) ? 'Ключ слишком короткий — скопируйте его целиком.' : r.error.message); setK4(typed.slice(-4)); }
      await gemini('Return the JSON {"translation":"ok"}', null, null, null, 25000);
    } else { await gemini('Return the JSON {"translation":"ok"}', null, null, v, 20000); LS.set('lr_key', v); }
    msg.innerHTML = ''; toast('Ключ работает' + (lastRegion ? ' · сервер: ' + (REGION_NAMES[lastRegion] || lastRegion) : '')); show(keyReturn);
  }
  catch (e) { msg.replaceChildren(h('div', { class: 'err', text: e.message })); }
  finally { $('#keySave').disabled = false; }
};

/* ================= Gemini ================= */
function partialParse(txt) {
  try { return JSON.parse(txt); } catch (e) {}
  const r = {}, un = v => { try { return JSON.parse('"' + v + '"'); } catch (e) { return v; } };
  ['translation', 'pos', 'transcription', 'base_form', 'forms', 'style', 'sentence_translation', 'explanation'].forEach(k => {
    const m = txt.match(new RegExp('"' + k + '"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"')); if (m && m[1]) r[k] = un(m[1]);
  });
  const ex = [...txt.matchAll(/\{\s*"en"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,\s*"ru"\s*:\s*"((?:[^"\\]|\\.)*)"\s*\}/g)].map(m => ({ en: un(m[1]), ru: un(m[2]) }));
  if (ex.length) r[/"phrases"\s*:/.test(txt) ? 'phrases' : 'examples'] = ex;
  return r;
}
function apiError(status, data) {
  const m = (data && data.error && (data.error.message || JSON.stringify(data.error))) || ('HTTP ' + status);
  // через сервер: ключ и регион проверяет сервер, сюда доходят только сбои самого сервера и входа
  if (CLOUD) {
    if (status === 401) return 'Вход устарел. Обновите страницу; если не поможет — выйдите и войдите снова.';
    if (status === 429) return 'Слишком много переводов подряд. Подождите минуту и коснитесь слова ещё раз.';
    if (status >= 500) return 'Сервер перевода временно недоступен. Коснитесь слова ещё раз через минуту.';
  }
  if (/location is not supported/i.test(m)) return 'Google не принимает запросы из этого региона. Включите VPN (например, Франция) и повторите.';
  if (status === 400 && /API key/i.test(m)) return 'Ключ не принят. Скопируйте его заново целиком.';
  if (status === 401 || status === 403) return 'Ключ не принят (' + status + '). Проверьте, что он скопирован целиком.\n' + m;
  if (status === 404) return 'Модель «' + S.model + '» недоступна. Смените модель в профиле.\n' + m;
  if (status === 429) return 'Лимит бесплатного тарифа: подождите минуту и коснитесь слова ещё раз.';
  return m;
}
const NET_HINT = 'Google не отвечает. Похоже, VPN пропускает сайт Gemini, но не адрес API generativelanguage.googleapis.com. Включите в VPN весь трафик (глобальный режим) или добавьте домен googleapis.com и повторите.';
const timings = LS.get('lr_timings', []); // замеры последних переводов: Профиль → Отчёт для разработчика
const addTiming = (rec, more) => { timings.push(Object.assign(rec, more)); while (timings.length > 30) timings.shift(); LS.set('lr_timings', timings); };
async function copyTimings() {
  // коротко, чтобы помещалось в сообщение: до первого слова / всего, модель, чем кончилось, шаги сервера
  const short = s => String(s || '').replace(/;dur=/g, ':').replace(/;desc="(?:gemini-)?([^"]*)"/g, '($1)').replace(/, /g, ' ');
  const txt = 'v' + VER + ' ' + location.host + '\n' + timings.slice(-12).map(x => (x.first || 0) + '/' + x.total + ' ' + String(x.model || '').replace('gemini-', '') + ' ' + (x.end || '?') + (/_ok|sentence_translation/.test(x.keys || '') ? '' : ' неполный') + ' | ' + short(x.server)).join('\n')
    + '\n' + posLog.slice(-3).map(p => 'место ' + [p.saved, p.opened, p.after].map(v => v == null ? '-' : Math.round(v * 1000) / 10).join('>') + (p.fixed ? ' исправлено' : '') + (p.err ? ' ' + p.err : '')).join('\n');
  try { await navigator.clipboard.writeText(txt); toast('Отчёт скопирован, вставьте его в сообщение'); } catch (e) { prompt('Скопируйте отчёт', txt); }
}
async function gemini(prompt, outerSignal, onPartial, keyOverride, timeoutMs = 25000, avoid = '') {
  const key = keyOverride || getKey();
  const ctl = new AbortController(); let timedOut = false, timer = null;
  const arm = () => { clearTimeout(timer); timer = setTimeout(() => { timedOut = true; ctl.abort(); }, timeoutMs); };
  if (outerSignal) { if (outerSignal.aborted) ctl.abort(); else outerSignal.addEventListener('abort', () => ctl.abort(), { once: true }); }
  const signal = ctl.signal;
  const fail = e => { clearTimeout(timer); if (timedOut) return new Error(CLOUD ? 'Сервер перевода не ответил вовремя. Коснитесь слова ещё раз.' : NET_HINT); return e; };
  arm();
  const t0 = performance.now(), since = () => Math.round(performance.now() - t0), rec = { first: 0 }; lastTiming = '';
  const seen = r => { if (!rec.first && r.translation) rec.first = since(); onPartial && onPartial(r); };
  try {
    const res = await geminiInner(prompt, signal, seen, key, arm, avoid);
    addTiming(rec, { total: since(), model: CLOUD ? lastModel : S.model, server: lastTiming, end: lastEnd, keys: Object.keys(res || {}).join(',') });
    return res;
  } catch (e) { addTiming(rec, { total: since(), model: S.model, server: lastTiming, end: timedOut ? 'timeout' : e.name === 'AbortError' ? 'closed' : 'fail' }); throw fail(e); } finally { clearTimeout(timer); }
}
async function geminiInner(prompt, signal, onPartial, key, arm, avoid) {
  let r;
  if (CLOUD) {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) throw new Error('Сессия истекла. Обновите страницу и войдите заново.');
    const fnUrl = CFG.SUPABASE_URL.replace(/\/+$/, '') + '/functions/v1/translate?forceFunctionRegion=' + encodeURIComponent(CFG.REGION || 'eu-west-3');
    try { r = await fetch(fnUrl, { method: 'POST', signal, headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + session.access_token, 'apikey': CFG.SUPABASE_KEY }, body: JSON.stringify({ prompt, model: S.model, avoid }) }); }
    catch (e) { if (e.name === 'AbortError') throw e; setOffline(true); throw Object.assign(new Error('Нет интернета. Перевод заработает, когда связь вернётся; сохранённые переводы и словарь доступны.'), { code: 'offline' }); }
    arm();
    lastRegion = r.headers.get('x-lr-region') || lastRegion; lastModel = r.headers.get('x-lr-model') || lastModel; lastTiming = r.headers.get('server-timing') || '';
    setOffline(false);
    if (!r.ok) { const d = await r.json().catch(() => ({})); const err = new Error(d.error && d.error.code ? d.error.message : apiError(r.status, d)); if (d.error && d.error.code) err.code = d.error.code; if (err.code === 'no_key') err.needKey = true; throw err; }
    return readStream(r, onPartial, arm);
  }
  if (!key) { const e = new Error('Нужен ключ Gemini: Профиль → Ключ перевода.'); e.needKey = true; throw e; }
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(S.model)}:streamGenerateContent?alt=sse`;
  // с Gemini 3 раздумья задаются уровнем, раньше — бюджетом; при ошибке 400 пробуем следующий вариант
  const think = +(/^gemini-(\d+)/.exec(S.model) || [])[1] >= 3 ? [{ thinkingLevel: 'minimal' }, { thinkingLevel: 'low' }, { thinkingBudget: 0 }, null] : [{ thinkingBudget: 0 }, null];
  const body = t => JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: Object.assign({ responseMimeType: 'application/json', temperature: 0.2 }, t ? { thinkingConfig: t } : {}) });
  const post = t => fetch(url, { method: 'POST', signal, headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: body(t) });
  try { for (const t of think) { r = await post(t); if (r.status !== 400 || /api key/i.test(await r.clone().text())) break; } }
  catch (e) { if (e.name === 'AbortError') throw e; throw new Error('Нет связи с Google (' + (e.message || 'network') + '). ' + NET_HINT); }
  arm();
  if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(apiError(r.status, d)); }
  return readStream(r, onPartial, arm);
}
async function readStream(r, onPartial, arm) {
  const reader = r.body.getReader(), dec = new TextDecoder(); let buf = '', acc = '', streamErr = null; lastEnd = '';
  for (;;) {
    const { value, done } = await reader.read(); if (done) break; arm();
    buf += dec.decode(value, { stream: true });
    let k; while ((k = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, k).trim(); buf = buf.slice(k + 1);
      if (!line.startsWith('data:')) continue;
      try { const j = JSON.parse(line.slice(5)); const cand = (j.candidates || [])[0] || {}; if (cand.finishReason) lastEnd = cand.finishReason; if (j.error) { streamErr = j.error; lastEnd = 'error ' + (j.error.code || ''); } const parts = (cand.content || {}).parts || []; acc += parts.map(p => p.text || '').join(''); } catch (e) {}
    }
    onPartial && onPartial(partialParse(acc.replace(/^\s*```json\s*/, '')));
  }
  const txt = acc.replace(/^\s*```json\s*|```\s*$/g, '').trim();
  const whole = s => { let o = JSON.parse(s); if (Array.isArray(o)) o = o[0]; if (o && o.translation) o._ok = 1; return o; };
  try { return whole(txt); } catch (e) {}
  const a = txt.indexOf('{'), b = txt.lastIndexOf('}'); if (a >= 0 && b > a) { try { return whole(txt.slice(a, b + 1)); } catch (e) {} }
  const p = partialParse(txt); if (p.translation) return p;
  throw Object.assign(new Error(streamErr ? 'Модель Google сейчас перегружена. Коснитесь слова ещё раз.' : 'Модель ответила неожиданно. Коснитесь слова ещё раз.'), { retry: true });
}
// ответ дошёл до конца (обрывки не кэшируем); у записей старого формата вместо пометки есть перевод предложения
const isFull = r => !!r && !!r.translation && (!!r._ok || (r.sentence_translation != null && r.examples != null));
const isFresh = (c, r) => isFull(r) && (r._v === 2 || (isPhrase(c.sel) ? Array.isArray(r.phrases) : Array.isArray(r.examples) && r.examples.some(x => x && x.en)));

/* ================= библиотека ================= */
async function readMeta(buf, fallback) {
  await loadEpub();
  const b = ePub(buf.slice(0));
  let title = fallback, author = '', cover = '';
  try { const m = await b.loaded.metadata; title = norm(m.title) || fallback; author = norm(m.creator); } catch (e) {}
  try {
    const url = await b.coverUrl();
    if (url) cover = await new Promise(res => { const img = new Image(); img.onload = () => { const c = document.createElement('canvas'); const w = 180, hh = Math.round(w * img.height / img.width) || 270; c.width = w; c.height = hh; c.getContext('2d').drawImage(img, 0, 0, w, hh); try { res(c.toDataURL('image/jpeg', 0.8)); } catch (e) { res(''); } }; img.onerror = () => res(''); img.src = url; });
  } catch (e) {}
  try { await b.ready; } catch (e) {}
  try { b.destroy(); } catch (e) {}
  return { title, author, cover };
}
const COVER_COLORS = ['#7A3E2C', '#2F4858', '#4F5E2E', '#3B3A4A', '#5A3D52', '#3D4A3F', '#6E5420'];
function coverEl(b, w, hgt, fs) {
  const c = h('div', { class: 'cover', 'aria-hidden': 'true', style: `width:${w}px;height:${hgt}px;background:${COVER_COLORS[(b.title || '').length % COVER_COLORS.length]}` });
  if (b.cover) c.append(h('img', { src: b.cover, alt: '' }));
  else { c.style.padding = '7px'; c.append(h('div', { style: `font-size:${fs}px`, text: b.title }), h('div', { style: `font-size:${Math.max(7, fs - 4)}px;opacity:.85;font-family:Inter,sans-serif;font-weight:500`, text: b.author || '' })); }
  return c;
}
function minsLeftText(b) { return b.left != null ? ' · до конца главы ~' + Math.max(1, b.left) + ' мин' : ''; }
function renderLib() {
  const list = $('#bookList'); list.innerHTML = '';
  const sorted = books.slice().sort((a, b) => (b.lastRead || b.added || 0) - (a.lastRead || a.added || 0));
  const cont = sorted.find(b => b.lastRead && (b.pct || 0) < 0.995);
  const box = $('#contBox'); box.innerHTML = '';
  if (cont) {
    box.append(h('section', { class: 'card cont', 'aria-label': 'Продолжить чтение' },
      coverEl(cont, 88, 130, 13),
      h('div', { style: 'display:flex;flex-direction:column;gap:6px;min-width:0;flex:1' },
        h('div', { style: 'font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)', text: 'Продолжить' }),
        h('div', { style: 'font-family:var(--serif);font-size:18px;font-weight:600;line-height:1.2', text: cont.title }),
        h('div', { class: 'muted', style: 'font-size:14px', text: [cont.author, cont.chapter].filter(Boolean).join(' · ') }),
        h('div', { class: 'bar', style: 'margin-top:4px' }, h('i', { style: `width:${Math.round((cont.pct || 0) * 100)}%` })),
        h('div', { class: 'muted', style: 'font-size:13px', text: Math.round((cont.pct || 0) * 100) + '%' + minsLeftText(cont) }),
        h('button', { class: 'btn primary', style: 'margin-top:auto;align-self:flex-start', onclick: () => openBook(cont) }, 'Читать'))));
  }
  const due = words.filter(isDue).length;
  if (due) {
    const n = Math.min(QUICK, due);
    box.append(h('section', { class: 'card quick', 'aria-label': 'Повторение' },
      h('span', { class: 'q-ic' }, ico('clock', 22)),
      h('div', { style: 'flex:1;min-width:0;display:flex;flex-direction:column;gap:2px' },
        h('b', { style: 'font-size:16px', text: 'Пора повторить' }),
        h('span', { class: 'muted', style: 'font-size:13px', text: due + ' ' + plural(due, 'слово', 'слова', 'слов') + ' · ' + (due > n ? 'начнём с ' + n + ', ' : '') + 'около минуты' })),
      h('button', { class: 'btn dark', onclick: () => { startRound('quick'); show('Review'); } }, 'Начать')));
  }
  if (!books.length) { list.append(h('li', { class: 'empty', style: 'display:block;border:0' }, h('div', { style: 'font-family:var(--serif);font-size:18px;color:var(--ink);margin-bottom:6px', text: 'Пока нет книг' }), 'Нажмите «+ EPUB / PDF» и выберите файл книги на английском — или возьмите бесплатную классику из каталога.', h('div', { style: 'margin-top:14px' }, h('button', { class: 'btn primary', onclick: openCatalog }, 'Открыть каталог')))); return; }
  // книги каталога, которые ещё не сохранены целиком, докачиваются фоном (по одной)
  setTimeout(saveAllCats, 2000);
  sorted.forEach(b => {
    const pct = Math.round((b.pct || 0) * 100);
    const status = b.pct >= 0.995 ? h('div', { style: 'display:flex;align-items:center;gap:6px;font-size:13px;color:var(--accent);font-weight:600' }, ico('check', 16), 'Прочитано')
      : b.lastRead ? h('div', { style: 'display:flex;align-items:center;gap:8px' }, h('div', { class: 'bar', style: 'flex:1;height:3px' }, h('i', { style: `width:${pct}%` })), h('span', { class: 'muted', style: 'font-size:13px', text: pct + '%' }))
      : h('div', { class: 'muted', style: 'font-size:13px', text: 'Новая книга' });
    list.append(h('li', null,
      h('button', { class: 'open', onclick: () => openBook(b) }, coverEl(b, 52, 76, 8),
        h('div', { style: 'flex:1;min-width:0;display:flex;flex-direction:column;gap:4px' }, h('div', { class: 't', text: b.title }), h('div', { class: 'muted', style: 'font-size:14px', text: b.author || '' }), status,
          b.cat ? h('div', { class: 'muted', 'data-cat': b.cat, hidden: true, style: 'font-size:12px' }) : null)),
      h('button', { class: 'icobtn', 'aria-label': 'Статистика «' + b.title + '»', style: 'color:var(--muted)', onclick: () => openStats(b) }, ico('chart', 20)),
      h('button', { class: 'icobtn', 'aria-label': 'Удалить «' + b.title + '»', style: 'color:var(--muted)', onclick: () => delBook(b) }, ico('trash', 20))));
  });
}
// статистика книги: прогресс, слова из неё в словаре, лексика (для книг каталога — посчитана заранее, catalog/stats.js)
async function openStats(b) {
  const ws = words.filter(w => w.bookId === b.id);
  const known = ws.filter(w => (w.box || 0) >= INTERVALS.length).length, due = ws.filter(isDue).length;
  const pct = Math.round((b.pct || 0) * 100);
  const row = (k, v) => h('div', { class: 'st-row' }, h('span', { class: 'muted', text: k }), h('b', { text: v }));
  const fmt = n => n.toLocaleString('ru-RU');
  const kids = [
    h('h3', { style: 'margin:0;font-family:var(--serif);font-size:21px', lang: 'en', text: b.title }),
    b.author ? h('p', { class: 'muted', style: 'margin:-10px 0 0', lang: 'en', text: b.author }) : null,
    h('section', { class: 'st-card' }, h('h4', null, 'Чтение'),
      h('div', { class: 'bar', style: 'height:6px' }, h('i', { style: `width:${pct}%` })),
      row('Прочитано', pct + '%'),
      b.added ? row('Добавлена', new Date(b.added).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })) : null,
      b.lastRead ? row('Последний раз', new Date(b.lastRead).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })) : null),
    h('section', { class: 'st-card' }, h('h4', null, 'Слова из этой книги'),
      ws.length ? [row('В словаре', fmt(ws.length)), row('Выучено', fmt(known)), row('Учу', fmt(ws.length - known)), due ? row('Пора повторить', fmt(due)) : null,
        h('button', { class: 'btn primary', style: 'margin-top:6px', onclick: () => { rv = { mode: 'book', queue: shuffle(ws.map(w => w.id)).slice(0, 60), pos: 0, shown: false, got: [], miss: [] }; closeModal(); show('Review'); } }, 'Повторить слова из книги')]
        : h('p', { class: 'muted', style: 'margin:0;font-size:14px', text: 'Пока нет. Коснитесь слова в книге и сохраните его — оно появится здесь.' }))];
  const lex = h('section', { class: 'st-card', hidden: true }); kids.push(lex); // показываем, когда данные каталога пришли
  openModal(kids.filter(Boolean));
  let c = null; if (b.cat) { try { c = (await loadCatalog()).find(x => x.id === b.cat); } catch (e) {} }
  if (c && c.common) lex.append(h('h4', null, 'Лексика'),
    row('Слов в книге', fmt(c.words)),
    row('Частые слова', c.common + '% текста'),
    row('Редких слов', '≈ ' + fmt(Math.round(c.rare / 50) * 50)),
    h('p', { class: 'muted', style: 'margin:4px 0 0;font-size:13px', text: 'Частые — 2000 слов, которые встречаются почти во всех книгах каталога. Чем больше их доля, тем легче читать; редкие слова — те, что придётся переводить.' }));
  else lex.remove();
  lex.hidden = false;
}
async function delBook(b) {
  if (!confirm('Удалить «' + b.title + '»? Слова и заметки из неё тоже удалятся.')) return;
  await files.del(b.id); files.del(b.id + '#loc1000'); if (b.cat) dropCat(b.cat);
  if (CLOUD && user && !b.cat) { try { await sb.storage.from('books').remove([bookPath(b)]); } catch (e) {} }
  books = books.filter(x => x.id !== b.id); words = words.filter(w => w.bookId !== b.id); notes = notes.filter(n => n.bookId !== b.id); marks = marks.filter(m => m.bookId !== b.id);
  saveBooks(); saveWords(); saveNotes(); saveMarks(); renderLib(); updBadge();
}
$('#fileIn').onchange = async e => {
  const fl = [...e.target.files]; e.target.value = '';
  for (const f of fl) {
    const isPdf = /\.pdf$/i.test(f.name) || f.type === 'application/pdf';
    if (!isPdf && !/\.epub$/i.test(f.name) && f.type !== 'application/epub+zip') { toast('«' + f.name + '» — не EPUB и не PDF'); continue; }
    toast('Добавляю «' + f.name + '»…', 30000);
    try {
      let buf = await f.arrayBuffer(); const name = f.name.replace(/\.(epub|pdf)$/i, '');
      if (isPdf) {
        await loadPdf();
        // PDF становится обычной EPUB-книгой: дальше всё как у EPUB
        let ocr = /** @type {any} */ (null);
        try { buf = (await window.LRPdf.convert(buf, name, (p, info) => { if (!(info && info.ocr)) toast('Переделываю PDF в книгу… ' + Math.round(p * 100) + '%', 60000); }, { ocr: async pages => (ocr = await askOcr(pages)) })).buf; }
        finally { if (ocr) ocr.finish(); }
      }
      const meta = await readMeta(buf, name);
      const id = 'b' + uid(); await files.put(id, buf);
      const nb = Object.assign({ id, added: Date.now(), pct: 0 }, meta);
      books.unshift(nb); saveBooks(); renderLib();
      if (CLOUD) { try { await uploadBook(nb, buf); toast('Добавлено: ' + meta.title); } catch (err) { toast('Книга добавлена, но не загрузилась в облако: ' + err.message, 5000); } }
      else toast('Добавлено: ' + meta.title);
    } catch (err) { toast(err.code === 'pdf_user' ? err.message : 'Не удалось прочитать файл: ' + err.message, 6000); if (err.code !== 'pdf_user') logErr('pdf', err); }
  }
};
/* ================= каталог бесплатной классики ================= */
let catalog = null, catLvl = null;
async function loadCatalog() { if (catalog) return catalog; const r = await fetch('catalog/catalog.json', { cache: 'no-cache' }); if (!r.ok) throw new Error('каталог недоступен'); catalog = await r.json(); return catalog; }
const fmtHours = n => { const h = n / 160 / 60; return h < 1 ? '≈ ' + Math.max(10, Math.round(h * 6) * 10) + ' мин' : '≈ ' + (h < 10 ? Math.round(h * 2) / 2 : Math.round(h)).toString().replace('.', ',') + ' ч'; };
async function openCatalog() {
  openModal([h('div', { style: 'display:flex;align-items:center;gap:10px;padding:8px 0' }, h('span', { class: 'spin' }), 'Загружаю каталог…')], { tall: true });
  try { await loadCatalog(); } catch (e) { $('#modalBody').replaceChildren(h('div', { class: 'err', text: 'Не удалось открыть каталог: ' + e.message })); return; }
  if (catLvl == null) catLvl = S.level || 'all';
  renderCatalog();
}
function renderCatalog() {
  const have = new Set(books.filter(b => b.cat).map(b => b.cat));
  const lv = catLvl, list = catalog.filter(x => lv === 'all' || x.level === lv);
  const chip = (v, label) => h('button', { class: 'chip' + (lv === v ? ' on' : ''), 'aria-pressed': String(lv === v), onclick: () => { catLvl = v; renderCatalog(); $('#modalBody').scrollTop = 0; } }, label);
  const items = list.map(x => {
    const inLib = have.has(x.id);
    return h('li', { class: 'cat-it' },
      h('img', { class: 'cat-cv', src: 'catalog/covers/' + x.id + '.jpg', alt: '', loading: 'lazy', width: '64', height: '96' }),
      h('div', { class: 'cat-tx' },
        h('b', { lang: 'en', text: x.title }), h('span', { class: 'muted', style: 'font-size:13px', lang: 'en', text: x.author }),
        h('span', { class: 'cat-meta' }, h('i', { class: 'lv', text: x.level }), fmtHours(x.words) + ' · ' + Math.round(x.words / 1000) + ' тыс. слов'),
        h('p', { text: x.about }),
        x.adapted ? h('span', { class: 'cat-ad', text: 'Адаптировано' + (x.by ? ' · ' + x.by : '') }) : x.note ? h('span', { class: 'cat-ad', text: x.note }) : null, // adapted — упрощённый пересказ, note — другая пометка
        inLib ? h('button', { class: 'btn', style: 'min-height:38px;font-size:14px;align-self:flex-start', onclick: () => { const b = books.find(b => b.cat === x.id); closeModal(); if (b) openBook(b); } }, ico('check', 18), 'Читать')
          : h('button', { class: 'btn dark', style: 'min-height:38px;font-size:14px;align-self:flex-start', onclick: e => addFromCatalog(x, e.currentTarget) }, 'Добавить в библиотеку')));
  });
  put($('#modalBody'),
    h('h3', { style: 'margin:0;font-family:var(--serif);font-size:22px', text: 'Бесплатные книги' }),
    h('p', { class: 'muted', style: 'margin:-8px 0 0;font-size:14px', text: 'Классика в изданиях Standard Ebooks и простые тексты для изучающих английский. Добавляются одним нажатием и не занимают место в вашем облаке.' }),
    h('div', { class: 'chips cat-chips' }, chip('all', 'Все'), LEVELS.map(([c]) => chip(c, c))),
    h('p', { style: 'margin:-8px 0 -8px;font-size:13px;color:var(--muted)' }, (lv === 'all' ? 'Все уровни' : lv + ' · ' + (LEVELS.find(x => x[0] === lv) || ['', ''])[1].toLowerCase()) + ' · ' + list.length + ' ' + plural(list.length, 'книга', 'книги', 'книг'), S.level && lv === S.level ? h('b', { style: 'color:var(--accent);font-weight:600' }, ' · ваш уровень') : null),
    h('ul', { class: 'cat-list' }, items.length ? items : h('li', { class: 'muted', text: 'Нет книг этого уровня' })));
}
async function addFromCatalog(x, btn) {
  if (books.some(b => b.cat === x.id)) return;
  // качать заранее не нужно: книга откроется по главам, а целиком сохранится фоном для чтения без сети
  const nb = { id: 'cat-' + x.id, cat: x.id, title: x.title, author: x.author, cover: 'catalog/covers/' + x.id + '.jpg', added: Date.now(), up: true, pct: 0 };
  books.unshift(nb); saveBooks(); renderLib(); buzz(10);
  toast('Добавлено: ' + x.title); renderCatalog();
  saveCat(x.id);
}
/* --- книги каталога по главам: catalog/books/<id>/ (catalog/unpack.js), сохранённое для чтения без сети — в Cache Storage --- */
const BOOKS_CACHE = 'lr-books'; // sw.js его не трогает при обновлении сайта
const catDir = id => 'catalog/books/' + id + '/';
const catSaved = LS.get('lr_catsaved', {}); // id → true: книга сохранена целиком на этом устройстве
const catSaving = new Map(); // id → доля 0…1, пока идёт фоновая загрузка
const catV = LS.get('lr_catv', {}); // id → отпечаток версии книги, которую телефон начал сохранять
const catVChecked = new Set();
// книгу на сайте обновили (catalog/unpack.js) — старые главы не смешиваем с новыми: всё сохранённое убираем.
// Раз за сеанс на книгу, перед открытием; без сети или если сервер молчит 3 с — читаем то, что есть
async function checkCatVersion(id) {
  if (catVChecked.has(id) || !navigator.onLine || !('caches' in window)) return;
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 3000);
    const r = await fetch(catDir(id) + 'files.json', { cache: 'no-store', signal: ctl.signal }); clearTimeout(t);
    if (!r.ok) return; const v = (await r.json()).v; catVChecked.add(id);
    if (catV[id] && v && catV[id] !== v) await dropCat(id);
    if (v) { catV[id] = v; LS.set('lr_catv', catV); }
  } catch (e) {}
}
const catFails = new Map(); // id → сколько раз за сеанс не удалось сохранить (файл пропал, сеть рвётся)
async function saveCat(id) {
  if (catSaved[id] || catSaving.has(id) || !('caches' in window) || !navigator.onLine || (catFails.get(id) || 0) >= 3) return;
  catSaving.set(id, 0);
  let stop = false;
  try {
    // у тех, кто добавил книгу раньше, она уже лежит целиком в IndexedDB — второй раз не качаем
    if (await files.get('cat-' + id).catch(() => null)) { catSaved[id] = true; LS.set('lr_catsaved', catSaved); return; }
    const cache = await caches.open(BOOKS_CACHE), dir = catDir(id);
    const fresh = await fetch(dir + 'files.json', { cache: 'no-store' }); if (!fresh.ok) throw new Error('files.json ' + fresh.status);
    const list = await fresh.clone().json();
    catV[id] = list.v; LS.set('lr_catv', catV);
    const urls = list.files.map(f => dir + f.split('/').map(encodeURIComponent).join('/'));
    let done = 0, i = 0;
    // по 3 файла сразу; уже сохранённое (например, прочитанные главы) не качаем заново; ошибка останавливает всех
    const gone = () => !books.some(b => b.cat === id); // книгу удалили, пока качали — остановиться и ничего не оставлять
    const worker = async () => { while (i < urls.length && !stop && !gone()) { const u = urls[i++]; try { if (!(await cache.match(u))) await cache.add(u); } catch (e) { stop = true; throw e; } done++; catSaving.set(id, done / urls.length); if (current === 'Lib' && !(done % 10)) updCatStatus(); } };
    await Promise.all([worker(), worker(), worker()]);
    if (gone()) { await dropCat(id); return; }
    await cache.put(dir + 'files.json', fresh); // список кладём последним: он означает «книга сохранена целиком»
    catSaved[id] = true; LS.set('lr_catsaved', catSaved);
  } catch (e) { stop = true; catFails.set(id, (catFails.get(id) || 0) + 1); console.warn('saveCat', id, e); } // докачаем позже, уже сохранённое не пропадёт
  finally { catSaving.delete(id); if (current === 'Lib') updCatStatus(); }
}
let savingAll = false;
let catChecked = false;
async function saveAllCats() {
  if (savingAll) { updCatStatus(); return; } savingAll = true;
  try {
    // Safari может очистить кэш сам: отметка «сохранено» без файлов — снимаем, чтобы докачать
    if (!catChecked && 'caches' in window) { catChecked = true; const cache = await caches.open(BOOKS_CACHE); for (const id of Object.keys(catSaved)) if (!(await files.get('cat-' + id).catch(() => null)) && !(await cache.match(catDir(id) + 'files.json'))) { delete catSaved[id]; LS.set('lr_catsaved', catSaved); } }
    // режим экономии трафика: заранее не качаем, сохраняется только открытая книга
    const conn = /** @type {any} */ (navigator).connection; if (conn && conn.saveData) return;
    for (const b of books.slice()) if (b.cat) { await checkCatVersion(b.cat); if (!catSaved[b.cat]) await saveCat(b.cat); }
  } finally { savingAll = false; }
}
async function dropCat(id) {
  delete catSaved[id]; LS.set('lr_catsaved', catSaved); delete catV[id]; LS.set('lr_catv', catV);
  try { const cache = await caches.open(BOOKS_CACHE), dir = new URL(catDir(id), location.href).href; for (const r of await cache.keys()) if (r.url.startsWith(dir)) await cache.delete(r); } catch (e) {}
}
// строка «Сохраняю для чтения без сети… 40%» у книги в библиотеке
function updCatStatus() { $$('#bookList [data-cat]').forEach(el => { const p = catSaving.get(el.dataset.cat); el.textContent = p != null ? 'Сохраняю для чтения без сети… ' + Math.round(p * 100) + '%' : ''; el.hidden = p == null; }); }
$('#catBtn').onclick = openCatalog;

/* ================= слова ================= */
function renderWords() {
  const q = norm($('#wSearch').value).toLowerCase();
  $('#wCount').textContent = words.length ? words.length + ' сохранено' : '';
  $('#wExport').style.display = words.length ? '' : 'none';
  const box = $('#wGroups'); box.innerHTML = '';
  if (!words.length) { box.append(h('div', { class: 'empty' }, h('div', { style: 'font-family:var(--serif);font-size:18px;color:var(--ink);margin-bottom:6px', text: 'Пока пусто' }), 'Коснитесь слова в книге и нажмите ★ — оно появится здесь.')); return; }
  const byBook = new Map();
  words.filter(w => !q || w.w.toLowerCase().includes(q) || (w.tr || '').toLowerCase().includes(q)).forEach(w => { if (!byBook.has(w.bookId)) byBook.set(w.bookId, []); byBook.get(w.bookId).push(w); });
  for (const [bid, ws] of byBook) {
    const b = books.find(x => x.id === bid) || { title: 'Удалённая книга' };
    box.append(h('section', { class: 'wgroup' },
      h('h2', null, h('span', { 'aria-hidden': 'true', style: `width:18px;height:26px;border-radius:2px 4px 4px 2px;background:${COVER_COLORS[(b.title || '').length % COVER_COLORS.length]}` }), b.title, h('span', { style: 'font-weight:500;color:var(--muted)', text: '· ' + ws.length })),
      h('ul', { class: 'wlist' }, ws.map(w => h('li', null,
        h('div', { class: 'w' }, h('span', { style: 'font-size:16px' }, h('b', { lang: 'en', text: w.w }), ' — ' + (w.tr || '')), h('span', { class: 'ctx', lang: 'en', text: w.s || '' }), h('span', { class: 'wst' + (wordState(w) === 'выучено' ? ' ok' : ''), text: wordState(w) })),
        h('button', { class: 'icobtn', 'aria-label': 'Произнести', onclick: () => speak(w.w) }, ico('speak', 18)),
        b.id ? h('button', { class: 'icobtn', 'aria-label': 'Открыть место в книге', onclick: () => openBook(b, w.cfi) }, ico('chev', 18)) : null,
        h('button', { class: 'icobtn', 'aria-label': 'Удалить слово', style: 'color:var(--muted)', onclick: () => { words = words.filter(x => x.id !== w.id); saveWords(); renderWords(); updBadge(); } }, ico('x', 16)))))));
  }
}
$('#wSearch').oninput = renderWords;
// где слово в повторении: интервалы 1–3–7–21–60 дней, после пятого верного ответа — выучено
function wordState(w) {
  const left = (w.due || 0) - Date.now();
  if (left <= 0) return 'пора повторить';
  if ((w.box || 0) >= INTERVALS.length) return 'выучено';
  if (left < DAY) return 'повтор сегодня';
  const d = Math.round(left / DAY);
  return 'повтор через ' + d + ' ' + plural(d, 'день', 'дня', 'дней');
}
// словарь файлом: таблица через табуляцию — Anki (Файл → Импорт) и Excel/Numbers открывают её как есть
function exportWords() {
  const cell = v => String(v || '').replace(/[\t\r\n]+/g, ' ').trim();
  const rows = words.map(w => [w.w, w.tr, w.tc, w.s, w.st, (books.find(b => b.id === w.bookId) || {}).title, wordState(w)].map(cell).join('\t'));
  const txt = ['#separator:tab', '#html:false', '#columns:' + ['English', 'Русский', 'Транскрипция', 'Предложение', 'Перевод предложения', 'Книга', 'Повторение'].join('\t'), ...rows, ''].join('\n');
  const name = 'lingua-slova-' + new Date().toISOString().slice(0, 10) + '.txt';
  const file = new File(['\ufeff' + txt], name, { type: 'text/plain' });
  // телефон: системное «Поделиться» (сохранить в Файлы, отправить себе); компьютер — обычная загрузка
  if (!isDesk() && navigator.canShare && navigator.canShare({ files: [file] })) { navigator.share({ files: [file], title: 'Словарь Lingua Reader' }).catch(() => {}); return; }
  const a = h('a', { href: URL.createObjectURL(file), download: name }); document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  toast('Словарь выгружен: ' + words.length + ' ' + plural(words.length, 'слово', 'слова', 'слов'));
}
$('#wExport').onclick = exportWords;

/* ================= повторение (карточки) ================= */
const INTERVALS = [1, 3, 7, 21, 60], SWIPE = 90, QUICK = 5; // QUICK — короткий круг «пока жду автобус»
const MISS_BACK = 2; // ошибка отодвигает слово на две ступени, а не в самое начало: «раз в 60 дней» → «раз в 7 дней»
const DIRS = ['en', 'ru', 'cloze']; // что на лицевой стороне: слово, перевод или предложение из книги с пропуском
// пропуск возможен, если слово стоит в своём предложении (обычно так: сохраняется ровно выделенное в книге)
const hasCloze = w => !!w.s && (w.w || '').length > 1 && w.s.toLowerCase().includes(w.w.toLowerCase());
// направление карточки; во «Вперемешку» выпадает случайно и запоминается, чтобы не менялось при перевороте
function cardDir(w) {
  let d = S.revDir || 'en';
  if (d === 'mix') { rv.dirs = rv.dirs || rv.queue.map(() => DIRS[Math.floor(Math.random() * DIRS.length)]); d = rv.dirs[rv.pos]; } // на весь круг сразу
  return d === 'cloze' && !hasCloze(w) ? 'en' : d;
}
let rv = null; // { mode, queue:[id], pos, shown, got:[id], miss:[id] }
const isDue = w => (w.due || 0) <= Date.now();
const wById = id => words.find(w => w.id === id);
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
function startRound(mode) {
  let list;
  if (mode === 'missed') list = words.filter(w => w.missed);
  else if (mode === 'all') list = shuffle(words.slice());
  else list = words.filter(isDue).sort((a, b) => (a.due || 0) - (b.due || 0));
  rv = { mode, queue: list.slice(0, mode === 'quick' ? QUICK : 60).map(w => w.id), pos: 0, shown: false, got: [], miss: [] };
}
let audioCtx = null;
function beep(good) {
  if (S.sound === false) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    audioCtx = audioCtx || new AC(); const ac = audioCtx, t = ac.currentTime;
    (good ? [[660, 0], [990, 0.07]] : [[240, 0], [180, 0.06]]).forEach(([f, d]) => {
      const o = ac.createOscillator(), g = ac.createGain(); o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(good ? 0.07 : 0.06, t + d + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.16);
      o.connect(g); g.connect(ac.destination); o.start(t + d); o.stop(t + d + 0.18);
    });
  } catch (e) {}
}
function markSentence(s, word, blank) {
  const span = h('span', { lang: 'en', class: 'rv-sent' });
  if (blank && s && word) { // в карточке с пропуском прячем каждое вхождение слова, иначе ответ виден рядом
    const low = s.toLowerCase(), wl = word.toLowerCase(); let from = 0, k;
    while ((k = low.indexOf(wl, from)) >= 0) { span.append(s.slice(from, k), h('span', { class: 'rv-blank', text: ' '.repeat(Math.max(6, word.length + 2)) })); from = k + word.length; }
    span.append(s.slice(from)); return span;
  }
  const i = (s || '').toLowerCase().indexOf((word || '').toLowerCase());
  if (i < 0) { span.textContent = s || ''; return span; }
  span.append(s.slice(0, i), blank ? h('span', { class: 'rv-blank', text: ' '.repeat(Math.max(6, word.length + 2)) }) : h('mark', { text: s.slice(i, i + word.length) }), s.slice(i + word.length));
  return span;
}
const ARROW_L = '<path d="M42 6C26 4 12 12 10 32"/><path d="M3 25l7 8 7-7"/>', ARROW_R = '<path d="M6 6c16-2 30 6 32 26"/><path d="M45 25l-7 8-7-7"/>';
function svgEl(inner, vb, cls) { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', vb); s.setAttribute('aria-hidden', 'true'); if (cls) s.setAttribute('class', cls); s.innerHTML = inner; return s; }
function renderReview() {
  const box = $('#revBox'); box.innerHTML = ''; updBadge();
  const sound = h('button', { class: 'icobtn', 'aria-label': 'Звук', 'aria-pressed': String(S.sound !== false), onclick: () => { S.sound = S.sound === false; saveS(); renderReview(); toast(S.sound === false ? 'Звук выключен' : 'Звук включён', 1200); } }, svgEl(S.sound === false ? '<path d="M11 5 6 9H3v6h3l5 4z"/><path d="M16 9l5 6M21 9l-5 6"/>' : P.speak, '0 0 24 24', 'i'));
  const head = h('header', { style: 'display:flex;align-items:center;gap:8px' }, h('h1', { class: 'title', style: 'flex:1' }, 'Повторение'));
  box.append(head);
  if (!words.length) { box.append(h('div', { class: 'card', style: 'padding:22px;display:flex;flex-direction:column;gap:8px' }, h('b', { style: 'font-size:17px', text: 'Пока нечего повторять' }), h('span', { class: 'muted', text: 'Коснитесь слова в книге и нажмите ★ — оно появится здесь.' }))); return; }
  if (!rv) startRound('due');
  const total = rv.queue.length, done = rv.pos >= total;
  head.append(h('span', { class: 'muted', style: 'font-size:15px', text: total ? (done ? 'Круг пройден' : (rv.pos + 1) + ' из ' + total) : '' }), sound);
  // направление
  box.append(h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Что показывать сначала' }, [['en', 'EN → RU', 'слово'], ['ru', 'RU → EN', 'перевод'], ['cloze', 'Пропуск', 'в тексте'], ['mix', 'Микс', 'всё']].map(([v, t, sub]) =>
    h('button', { role: 'radio', 'aria-checked': String((S.revDir || 'en') === v), style: 'min-height:46px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px', onclick: () => { S.revDir = v; saveS(); if (rv) { rv.shown = false; rv.dirs = null; } renderReview(); } }, h('span', { text: t }), h('small', { style: 'font-size:11px;font-weight:500;color:var(--ink2)', text: sub })))));
  // режимы
  const dueN = words.filter(isDue).length, missN = words.filter(w => w.missed).length;
  const chip = (on, label, fn, dot) => h('button', { class: 'chip' + (on ? ' on' : ''), 'aria-pressed': String(on), onclick: fn }, dot ? h('i', { class: 'dot' }) : null, label);
  box.append(h('div', { class: 'chips' },
    chip(rv.mode === 'due' || rv.mode === 'quick', 'На сегодня · ' + dueN, () => { startRound('due'); renderReview(); }),
    chip(rv.mode === 'missed', 'Не угаданные · ' + missN, () => { if (!missN) { toast('Не угаданных пока нет'); return; } startRound('missed'); renderReview(); }, true),
    chip(rv.mode === 'all', 'Все · ' + words.length, () => { startRound('all'); renderReview(); })));
  box.append(h('div', { class: 'bar', style: 'height:6px;border-radius:3px' }, h('i', { style: `width:${total ? Math.round(Math.min(rv.pos, total) / total * 100) : 0}%` })));

  if (!total) {
    const next = words.filter(w => !isDue(w)).map(w => w.due).sort((a, b) => a - b)[0];
    box.append(h('div', { class: 'card', style: 'padding:28px 22px;display:flex;flex-direction:column;align-items:center;gap:10px;text-align:center' },
      h('span', { class: 'rv-ok' }, ico('check', 34)), h('b', { style: 'font-family:var(--serif);font-size:22px', text: rv.mode === 'missed' ? 'Не угаданных нет' : 'На сегодня всё' }),
      next ? h('span', { class: 'muted', text: 'Следующее повторение: ' + new Date(next).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) }) : null,
      h('button', { class: 'btn', onclick: () => { startRound('all'); renderReview(); } }, 'Повторить все слова')));
    return;
  }
  if (done) { renderResult(box); return; }

  const w = wById(rv.queue[rv.pos]); if (!w) { rv.pos++; renderReview(); return; }
  const dir = cardDir(w), ruFirst = dir === 'ru', cloze = dir === 'cloze';
  const b = books.find(x => x.id === w.bookId);
  const ok = h('div', { class: 'rv-ov ok' }, svgEl('<circle cx="60" cy="60" r="52" stroke-width="4" opacity=".35"/><path d="M36 62l16 16 32-36"/>', '0 0 120 120'));
  const no = h('div', { class: 'rv-ov no' }, svgEl('<circle cx="60" cy="60" r="52" stroke-width="4" opacity=".35"/><path d="M42 42l36 36M78 42L42 78"/>', '0 0 120 120'));
  const card = h('div', { class: 'rv-card enter', role: 'button', tabindex: '0', 'aria-label': rv.shown ? 'Карточка' : 'Показать ответ' }, ok, no,
    h('span', { class: 'rv-book', text: b ? b.title : '' }));
  // лицевая сторона — только слово (или перевод): предложение подсказывает ответ, его показываем после переворота
  // пропуск: предложение с пустым местом и перевод как подсказка; после переворота предложение целиком — на обороте
  if (cloze && !rv.shown) card.append(h('span', { class: 'rv-cloze' }, markSentence(w.s, w.w, true)), h('span', { class: 'rv-tr rv-tr-hint', text: w.tr || '' }));
  else if (ruFirst || cloze) card.append(h('span', { class: 'rv-tr', text: w.tr || '' }));
  else card.append(h('span', { class: 'rv-word', lang: 'en', text: w.w }));
  if (!rv.shown) card.append(h('span', { class: 'muted', style: 'font-size:14px', text: cloze ? 'Какое слово пропущено? · коснитесь, чтобы проверить' : ruFirst ? 'Вспомните слово на английском · коснитесь, чтобы проверить' : 'Вспомните перевод · коснитесь, чтобы проверить' }));
  else {
    const back = h('div', { class: 'rv-back' },
      ruFirst || cloze ? h('span', { class: 'rv-word', lang: 'en', text: w.w }) : h('span', { class: 'rv-tr', text: w.tr || '' }),
      w.tc ? h('span', { class: 'muted', style: 'font-size:14px', text: w.tc }) : null,
      w.exp ? h('span', { class: 'rv-exp', text: w.exp }) : null,
      w.s ? h('button', { class: 'rv-sbtn', 'aria-label': 'Прослушать предложение', onclick: ev => { ev.stopPropagation(); if (ev.detail === 0) speak(w.s, 0.85); } }, markSentence(w.s, w.w, false), ico('speak', 16)) : null,
      w.st ? h('span', { class: 'rv-st', text: w.st }) : null);
    const ex = Array.isArray(w.ex) ? w.ex[0] : w.ex; if (ex && ex.en && !w.s) back.append(h('div', { class: 'sh-ex', style: 'text-align:left;margin-top:4px' }, h('div', { class: 'en', lang: 'en', text: ex.en }), h('div', { class: 'ru', text: ex.ru || '' })));
    card.append(back);
  }
  card.append(h('button', { class: 'icobtn rv-speak', 'aria-label': 'Произнести', onclick: ev => { ev.stopPropagation(); speak(w.w); } }, ico('speak', 20)));
  box.append(card);
  box.append(h('div', { class: 'rv-hints' },
    h('button', { class: 'rv-hint no', onclick: () => commit(card, false) }, svgEl(ARROW_L, '0 0 48 40'), h('span', null, h('b', null, 'Не угадал'), h('small', null, 'свайп влево'))),
    h('button', { class: 'rv-hint ok', onclick: () => commit(card, true) }, h('span', null, h('b', null, 'Угадал'), h('small', null, 'свайп вправо')), svgEl(ARROW_R, '0 0 48 40'))));
  requestAnimationFrame(() => requestAnimationFrame(() => card.classList.remove('enter')));
  // жесты
  let x0 = null, dx = 0, moved = false;
  let raf = 0;
  const setDx = d => { dx = d; cancelAnimationFrame(raf); raf = requestAnimationFrame(() => paintDx(d)); };
  const paintDx = d => { card.style.transform = `translateX(${d}px) rotate(${(d / 22).toFixed(1)}deg)`; const k = Math.min(1, Math.abs(d) / SWIPE); ok.style.opacity = d > 0 ? k : 0; no.style.opacity = d < 0 ? k : 0; ok.firstChild.style.transform = no.firstChild.style.transform = `scale(${(0.7 + 0.3 * k).toFixed(2)})`; };
  let onSent = false; // касание по предложению на обороте — прочитать его, а не перевернуть карточку
  card.addEventListener('pointerdown', e => { if (e.target.closest('.rv-speak')) return; onSent = !!e.target.closest('.rv-sbtn'); x0 = e.clientX; moved = false; card.style.transition = 'none'; try { card.setPointerCapture(e.pointerId); } catch (er) {} });
  card.addEventListener('pointermove', e => { if (x0 == null) return; const d = e.clientX - x0; if (Math.abs(d) > 6) moved = true; setDx(d); });
  const up = () => { if (x0 == null) return; x0 = null; cancelAnimationFrame(raf); card.style.transition = ''; if (dx > SWIPE) commit(card, true); else if (dx < -SWIPE) commit(card, false); else { setDx(0); ok.style.opacity = no.style.opacity = 0; if (!moved) { if (onSent) speak(w.s, 0.85); else { rv.shown = !rv.shown; renderReview(); } } } };
  card.addEventListener('pointerup', up); card.addEventListener('pointercancel', up);
  card.addEventListener('touchmove', e => { if (x0 != null) e.preventDefault(); }, { passive: false }); // не отдаём свайп браузеру (жест «назад»)
  card.addEventListener('keydown', e => { if (e.target !== card) return; if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); rv.shown = !rv.shown; renderReview(); } });
}
let committing = false;
function commit(card, good) {
  if (committing || !rv) return; committing = true;
  const w = wById(rv.queue[rv.pos]);
  beep(good); buzz(good ? 12 : 20);
  card.style.transition = 'transform .3s cubic-bezier(.3,.6,.4,1), opacity .3s ease';
  card.style.transform = `translateX(${good ? 130 : -130}%) rotate(${good ? 18 : -18}deg)`; card.style.opacity = '0';
  const ov = card.querySelector(good ? '.rv-ov.ok' : '.rv-ov.no'); if (ov) ov.style.opacity = 1;
  setTimeout(() => {
    if (w) {
      if (good) { w.box = Math.min((w.box || 0) + 1, INTERVALS.length); w.due = Date.now() + INTERVALS[w.box - 1] * DAY; w.missed = false; rv.got.push(w.id); today().got++; }
      else { w.box = Math.max(0, (w.box || 0) - MISS_BACK); w.due = Date.now() + 10 * 60000; w.missed = true; rv.miss.push(w.id); }
      w.seen = Date.now(); today().rev++; LS.set('lr_days', days); saveWords();
    }
    rv.pos++; rv.shown = false; committing = false; renderReview();
  }, 280);
}
function renderResult(box) {
  const list = (ids, cls) => h('div', { style: 'display:flex;flex-direction:column;gap:6px' }, ids.map(wById).filter(Boolean).map(w => h('div', { style: 'font-size:15px' }, h('b', { lang: 'en', text: w.w }), ' — ' + (w.tr || ''))));
  box.append(h('h2', { style: 'margin:4px 0 0;font-family:var(--serif);font-size:22px;font-weight:600', text: 'Итог круга' }),
    h('section', { class: 'card', style: 'padding:14px;display:flex;flex-direction:column;gap:8px' }, h('h3', { style: 'margin:0;font-size:14px;color:var(--accent);display:flex;gap:6px;align-items:center' }, ico('check', 18), 'Угадал · ' + rv.got.length), rv.got.length ? list(rv.got) : h('span', { class: 'muted', text: '—' })),
    h('section', { class: 'card', style: 'padding:14px;display:flex;flex-direction:column;gap:8px' }, h('h3', { style: 'margin:0;font-size:14px;color:var(--warn);display:flex;gap:8px;align-items:center' }, h('i', { class: 'dot' }), 'Не угадал · ' + rv.miss.length), rv.miss.length ? list(rv.miss) : h('span', { class: 'muted', text: 'Все слова угаданы' })));
  if (rv.miss.length) box.append(h('button', { class: 'btn primary big', onclick: () => { rv = { mode: 'missed', quick: rv.mode === 'quick' || rv.mode === 'book' || rv.quick, queue: shuffle(rv.miss.slice()), pos: 0, shown: false, got: [], miss: [] }; renderReview(); } }, 'Прогнать не угаданные · ' + rv.miss.length));
  const more = words.filter(isDue).length;
  if (rv.mode === 'quick' && more && !rv.miss.length) box.append(h('button', { class: 'btn primary big', onclick: () => { startRound('quick'); renderReview(); } }, 'Ещё ' + Math.min(QUICK, more) + ' ' + plural(Math.min(QUICK, more), 'карточка', 'карточки', 'карточек')));
  const short = rv.mode === 'quick' || rv.quick || rv.mode === 'book';
  box.append(h('button', { class: 'btn big', onclick: () => { startRound('due'); if (short) { rv = null; show('Lib'); } else renderReview(); } }, 'Готово'));
}
document.addEventListener('keydown', e => {
  if (current !== 'Review' || !rv || rv.pos >= rv.queue.length || /INPUT|TEXTAREA|SELECT/.test(e.target instanceof Element ? e.target.tagName : '')) return;
  const card = $('#revBox .rv-card'); if (!card) return;
  if (e.key === 'ArrowRight') commit(card, true); else if (e.key === 'ArrowLeft') commit(card, false);
});

/* ================= профиль ================= */
const plural = (n, a, b, c) => { const m10 = n % 10, m100 = n % 100; return m10 === 1 && m100 !== 11 ? a : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? b : c; };
const WD = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
function renderStats() {
  const box = $('#profStats'); if (!box) return;
  if (readAcc) { today().read += readAcc; readAcc = 0; saveDays(); }
  const { cur, best, todayOn, m } = streakInfo();
  const goal = S.goal || 10, todayMin = Math.floor(((m[dkey()] || {}).read || 0) / 60), k = Math.min(1, todayMin / goal);
  const R = 26, C = 2 * Math.PI * R;
  const ring = svgEl(`<circle cx="32" cy="32" r="${R}" fill="none" stroke="var(--line)" stroke-width="6"/><circle cx="32" cy="32" r="${R}" fill="none" stroke="var(--accent)" stroke-width="6" stroke-linecap="round" stroke-dasharray="${(C * k).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 32 32)"/>`, '0 0 64 64', 'ring');
  const hero = h('div', { class: 'card st-hero' },
    h('div', { class: 'st-streak' + (todayOn ? ' on' : '') }, ico('flame', 30),
      h('div', null, h('b', { text: String(cur) }), h('span', { text: plural(cur, 'день подряд', 'дня подряд', 'дней подряд') }))),
    h('button', { class: 'st-goal', 'aria-label': 'Цель на день: ' + goal + ' минут. Изменить', onclick: pickGoal }, h('div', { class: 'ringwrap' }, ring, h('span', { text: String(todayMin) })), h('small', { text: k >= 1 ? 'цель выполнена' : 'из ' + goal + ' мин' })),
    h('p', { class: 'st-sub', text: todayOn ? (k >= 1 ? 'Сегодня всё сделано. Рекорд: ' + best + ' ' + plural(best, 'день', 'дня', 'дней') + '.' : 'Сегодня засчитано. Рекорд: ' + best + ' ' + plural(best, 'день', 'дня', 'дней') + '.') : cur ? 'Почитайте минуту или повторите слова, чтобы не прервать серию.' : 'Почитайте минуту или повторите слова — начнётся серия.' }));
  // неделя
  const list = []; const t = new Date(); t.setHours(12, 0, 0, 0); t.setDate(t.getDate() - 6);
  for (let i = 0; i < 7; i++) { const key = dkey(t); list.push({ key, wd: WD[t.getDay()], min: Math.floor(((m[key] || {}).read || 0) / 60), on: activeDay(m[key]), today: i === 6 }); t.setDate(t.getDate() + 1); }
  const wkMin = list.reduce((a, x) => a + x.min, 0), max = Math.max(goal, ...list.map(x => x.min));
  let wkRev = 0, wkSaved = 0; for (const x of list) { wkRev += (m[x.key] || {}).rev || 0; wkSaved += (m[x.key] || {}).saved || 0; }
  const week = h('section', { class: 'card st-week', 'aria-label': 'Чтение за 7 дней' },
    h('div', { class: 'st-h' }, h('b', { text: '7 дней' }), h('span', { class: 'muted', text: wkMin + ' мин чтения' })),
    h('div', { class: 'bars' }, list.map(x => h('div', { class: 'bwrap', title: x.min + ' мин' }, h('i', { style: `height:${x.min ? Math.max(4, x.min / max * 100) : 0}%` + (x.min >= goal ? ';background:var(--accent)' : '') }))),
      h('i', { class: 'goal', style: `bottom:${(goal / max * 100).toFixed(1)}%` })),
    h('div', { class: 'blabels' }, list.map(x => h('div', { class: x.today ? 'today' : '' }, h('span', { class: 'bdot' + (x.on ? ' on' : '') }), h('small', { text: x.wd })))));
  // слова
  const learned = words.filter(w => (w.box || 0) >= 3).length, learning = words.filter(w => (w.box || 0) > 0 && (w.box || 0) < 3).length, fresh = words.length - learned - learning;
  const pct = n => words.length ? (n / words.length * 100).toFixed(1) + '%' : '0';
  const tile = (n, label) => h('div', { class: 'card st-tile' }, h('b', { text: String(n) }), h('span', { text: label }));
  const wcard = h('section', { class: 'card st-words', 'aria-label': 'Слова' },
    h('div', { class: 'st-h' }, h('b', { text: 'Слова' }), h('span', { class: 'muted', text: words.length + ' в словаре' })),
    h('div', { class: 'seg3', 'aria-hidden': 'true' }, h('i', { style: 'width:' + pct(learned) + ';background:var(--accent)' }), h('i', { style: 'width:' + pct(learning) + ';background:var(--saved)' }), h('i', { style: 'width:' + pct(fresh) + ';background:var(--line2)' })),
    h('div', { class: 'leg' }, [[learned, 'выучено', 'var(--accent)'], [learning, 'учатся', 'var(--saved)'], [fresh, 'новые', 'var(--line2)']].map(([n, l, c]) => h('span', null, h('i', { style: 'background:' + c }), h('b', { text: String(n) }), ' ' + l))),
    h('p', { class: 'muted', style: 'margin:0;font-size:13px', text: 'Выученным слово считается, когда вы угадали его три раза подряд с паузами в 1, 3 и 7 дней.' }));
  box.replaceChildren(hero, h('div', { class: 'st-tiles' }, tile(wkSaved, 'новых слов за неделю'), tile(wkRev, 'карточек за неделю')), week, wcard);
}
function pickGoal() {
  openModal([h('h3', { style: 'margin:0 0 6px;font-family:var(--serif);font-size:20px', text: 'Цель на день' }), h('p', { class: 'muted', style: 'margin:0 0 14px;font-size:14px', text: 'Сколько минут читать каждый день.' }),
    h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Минут в день', style: 'grid-template-columns:repeat(5,1fr)' }, [5, 10, 15, 20, 30].map(n => h('button', { role: 'radio', 'aria-checked': String((S.goal || 10) === n), onclick: () => { S.goal = n; saveS(); closeModal(); renderProfile(); } }, n + ' мин')))]);
}
function renderProfile() {
  renderStats();
  const k = getKey();
  const row = (label, val, fn) => h('li', null, h('button', { onclick: fn, style: 'flex:1;display:flex;align-items:center;gap:12px;min-height:44px;border:0;background:transparent;text-align:left;padding:0' }, h('span', { style: 'flex:1;font-size:15px', text: label }), h('span', { class: 'muted', style: 'font-size:14px', text: val }), ico('chev', 18, 'color:var(--muted)')));
  put($('#profList'),
    row('Цель на день', (S.goal || 10) + ' мин', pickGoal),
    row('Уровень английского', S.level || 'B1', () => { lvlReturn = 'Profile'; renderLevels(); show('Level'); }),
    row('Ключ перевода', k ? 'Gemini ••••' + k.slice(-4) : 'не задан', () => openKey('Profile')),
    row('Модель', S.model + (lastModel && lastModel !== S.model ? ' (сейчас: ' + lastModel + ')' : ''), () => { const m = prompt('Название модели Gemini', S.model); if (m && m.trim()) { S.model = m.trim(); saveS(); renderProfile(); } }),
    CLOUD && lastRegion ? h('li', null, h('span', { style: 'flex:1;font-size:15px;min-height:44px;display:flex;align-items:center', text: 'Сервер перевода' }), h('span', { class: 'muted', style: 'font-size:14px;padding-right:10px', text: (REGION_NAMES[lastRegion] || lastRegion) })) : null,
    CLOUD && user ? h('li', null, h('button', { onclick: () => { if (sync.err) toast(sync.err, 5000); sync.err = ''; resync(true); flush(); }, style: 'flex:1;display:flex;align-items:center;gap:12px;min-height:44px;border:0;background:transparent;text-align:left;padding:0' }, h('span', { style: 'flex:1;font-size:15px', text: 'Синхронизация' }), h('span', { class: 'muted', id: 'syncVal', style: 'font-size:14px', text: syncText() }), ico('chev', 18, 'color:var(--muted)'))) : null,
    row('Отчёт для разработчика', 'скопировать', copyTimings),
    row('Версия', String(VER), () => toast('Версия ' + VER)),
    row('Очистить кэш переводов', Object.keys(cache).length + ' шт.', () => { if (confirm('Очистить сохранённые переводы? Слова в словаре останутся.')) { tc.clear().then(renderProfile); } }),
    CLOUD && user ? row('Выйти', '', async () => { if (!confirm('Выйти из аккаунта на этом устройстве?')) return; await flush(); await sb.auth.signOut(); }) : null
  );
  const note = $('#profNote');
  if (note) note.textContent = CLOUD ? (user ? 'Вы вошли как ' + (user.email || 'пользователь Google') + '. Книги, слова, закладки и настройки синхронизируются между устройствами.' : '') : 'Локальный режим: книги, слова и ключ хранятся только в этом браузере.';
}

/* ================= читалка ================= */
// пока hold не снят, место чтения не перезаписывается: книга только открывается и могла встать не туда
let hold = null, locReady = false;
const posLog = LS.get('lr_poslog', []); // как открывались книги, вместе с замерами
const addPos = x => { posLog.push(x); while (posLog.length > 10) posLog.shift(); LS.set('lr_poslog', posLog); };
let book = null, rendition = null, curBook = null, navToc = [], spineChars = null, lastLoc = null, progT = null;
let openSeq = 0; // каждое открытие со своим номером: устаревшее (ушли назад, открыли заново) молча прекращается
async function openBook(b, atCfi) {
  const my = ++openSeq, stale = () => my !== openSeq || current !== 'Reader';
  curBook = b; show('Reader');
  $('#loading').style.display = 'flex'; $('#rTitle').textContent = b.title;
  $('#miniCh').textContent = b.title; $('#miniPct').textContent = ''; $('#bCh').textContent = ''; $('#bPct').textContent = '';
  try { if (rendition) rendition.destroy(); if (book) book.destroy(); } catch (e) {}
  rendition = null; book = null; spineChars = null; navToc = []; selCfi = null; lastLoc = null; locReady = false; chw = null;
  clearTimeout(progT); progT = null;
  const holding = hold = !atCfi && b.cfi ? { pct: b.pct || 0, err: '' } : null;
  let buf; try { buf = await files.get(b.id); } catch (e) {}
  // книга каталога без старой полной копии: читаем по главам прямо с сайта, целиком докачивается фоном (saveCat)
  const stream = !buf && !!b.cat;
  if (stream) { await checkCatVersion(b.cat); if (stale()) return; }
  if (!buf && CLOUD && user && !b.cat) {
    $('#loading').lastChild.textContent = 'Скачиваю книгу…';
    try { const r = await sb.storage.from('books').download(bookPath(b)); if (r.error) throw r.error; buf = await r.data.arrayBuffer(); await files.put(b.id, buf); } catch (e) { console.warn(e); }
    if (my === openSeq) $('#loading').lastChild.textContent = 'Открываю книгу…';
  }
  if (stale()) return;
  if (!buf && !stream) { $('#loading').style.display = 'none'; toast(!navigator.onLine || sync.offline ? 'Эта книга ещё не скачана на устройство. Откройте её, когда появится интернет.' : b.cat || CLOUD ? 'Не удалось скачать книгу. Проверьте интернет и попробуйте ещё раз.' : 'Файла этой книги нет в этом браузере. Добавьте EPUB заново.', 5000); show('Lib'); return; }
  try { await loadEpub(); } catch (e) { if (stale()) return; $('#loading').style.display = 'none'; toast(e.message, 5000); show('Lib'); return; }
  if (stale()) return;
  const bk = stream ? ePub(new URL(catDir(b.cat), location.href).href, { openAs: 'directory' }) : ePub(buf); book = bk;
  const failOpen = e => { if (book !== bk) return; if (!stream) logErr('open', e); $('#loading').style.display = 'none';
    toast(stream ? (navigator.onLine ? 'Не удалось загрузить книгу. Попробуйте ещё раз.' : 'Эта книга ещё не скачана на устройство. Откройте её, когда появится интернет.') : 'Не удалось открыть книгу: файл повреждён или это не EPUB.', 5000); hold = null; book = null; try { bk.destroy(); } catch (e2) {} show('Lib'); };
  // битый файл: epub.js не отклоняет opened, а шлёт openFailed — иначе «Открываю книгу…» висело бы вечно
  // 90 с: большие книги с картинками на старом телефоне открываются долго
  try { await new Promise((ok, no) => { bk.on('openFailed', no); bk.opened.then(ok, no); setTimeout(() => no(new Error('open timeout')), 90000); }); }
  catch (e) { failOpen(e); return; }
  if (book !== bk) return;
  // iOS Safari не передаёт касания в iframe без allow-scripts, поэтому скрипты разрешаем,
  // а сами скрипты и обработчики из книги вырезаем до показа (защита от «вредных» EPUB)
  bk.spine.hooks.content.register((doc, section) => {
    try {
      doc.querySelectorAll('script, iframe, object, embed, base, meta[http-equiv]').forEach(el => el.remove());
      // книга по главам: стили и картинки грузятся относительно адреса главы — возвращаем свой <base> (только наш сайт)
      if (stream && section && section.url && new URL(section.url, location.href).origin === location.origin) {
        const base = doc.createElement('base'); base.setAttribute('href', new URL(section.url, location.href).href);
        const head = doc.querySelector('head'); if (head) head.insertBefore(base, head.firstChild);
      }
      doc.querySelectorAll('*').forEach(el => { for (const at of [...el.attributes]) { const n = at.name.toLowerCase(), v = (at.value || '').trim().toLowerCase(); if (n.startsWith('on') || ((n === 'href' || n === 'src' || n.endsWith(':href') || n === 'xlink:href') && v.startsWith('javascript:'))) el.removeAttribute(at.name); } });
    } catch (e) {}
  });
  const scrollMode = S.flow === 'scroll';
  document.body.classList.toggle('scrollmode', scrollMode);
  rendition = book.renderTo('viewer', scrollMode
    ? { width: '100%', height: '100%', flow: 'scrolled-doc', allowScriptedContent: true }
    : { width: '100%', height: '100%', flow: 'paginated', spread: 'none', allowScriptedContent: true, minSpreadWidth: 99999 });
  rendition.hooks.content.register(contents => {
    try { contents.addStylesheet(fontUrl(S.font)); } catch (e) {}
    attachInput(contents);
  });
  applyReader();
  let start = atCfi || b.cfi || undefined;
  if (!start && b.cat) { try { await bk.loaded.spine; const it = bk.spine.spineItems.find(x => !/(titlepage|imprint|halftitle)/i.test(x.href || '')); if (it) start = it.href; } catch (e) {} } // книги каталога: сразу к тексту, без служебных страниц
  try { await rendition.display(start); } catch (e) { if (holding) holding.err = String(e && e.message || e).slice(0, 80); try { await rendition.display(); } catch (e2) {
    if (book !== bk) return; try { rendition.destroy(); } catch (e3) {} rendition = null; failOpen(e2); return; } }
  // шрифт и размер меняют раскладку уже после показа, и страница съезжает назад: ждём их и встаём на место ещё раз
  if (start && /^epubcfi/.test(start)) {
    try {
      await Promise.race([Promise.all(rendition.getContents().map(c => c.document.fonts ? c.document.fonts.ready : 0)), new Promise(r => setTimeout(r, 1200))]);
      await new Promise(r => setTimeout(r, 250)); // ResizeObserver успевает отработать
      if (book === bk) await rendition.display(start);
    } catch (e) {}
  }
  if (book !== bk || stale()) return;
  $('#loading').style.display = 'none';
  b.lastRead = Date.now(); saveBooks();
  // первое чтение: подсказка «коснитесь слова» висит до первого перевода; меню показываем со следующего раза
  const firstTry = !LS.get('lr_tried', false) && !words.length;
  if (firstTry) { $('#wordHint').textContent = isDesk() ? 'Нажмите на слово — появится перевод' : 'Коснитесь слова — появится перевод'; setTimeout(() => { if (book === bk && !LS.get('lr_tried', false)) { $('#wordHint').classList.add('on'); $('#wordHint').setAttribute('aria-hidden', 'false'); } }, 900); }
  // подсказка: как открыть меню (первые три раза), панели видны пару секунд
  if (!isDesk()) { const n = LS.get('lr_taphint', 0); toggleChrome(true); setTimeout(() => { if (current === 'Reader') toggleChrome(false); }, 2200);
    if (n < 3 && !firstTry) { LS.set('lr_taphint', n + 1); tapHintT = setTimeout(() => { $('#tapHint').classList.add('on'); tapHintT = setTimeout(() => $('#tapHint').classList.remove('on'), 2600); }, 2400); } }
  rendition.on('relocated', onRelocated);
  if (rendition.location && rendition.location.start) onRelocated(rendition.location);
  setTimeout(() => { if (book === bk) askTheme(); }, 6000); // после подсказки про меню
  if (stream) setTimeout(() => saveCat(b.cat), 1500); // сначала первые страницы, потом остальное
  if (holding) setTimeout(() => { if (hold === holding && !holding.err) { hold = null; if (book === bk && rendition && rendition.location) onRelocated(rendition.location); } }, 6000); // страницы считаются долго — не ждём
  // место не нашлось — вернуться по проценту, когда страницы посчитаны; потом снова сохраняем
  const settle = async () => {
    if (!holding || hold !== holding || book !== bk) return;
    const now = () => { try { return locReady ? bk.locations.percentageFromCfi(rendition.location.start.cfi) : null; } catch (e) { return null; } };
    const was = now(); let fixed = false;
    if (was != null && was < holding.pct - 0.02) {
      const cfi = bk.locations.cfiFromPercentage(holding.pct);
      if (cfi && cfi !== -1) { try { await rendition.display(cfi); await new Promise(r => setTimeout(r, 300)); fixed = true; } catch (e) {} }
    }
    if (book !== bk || hold !== holding) return;
    hold = null; addPos({ saved: holding.pct, opened: was, after: now(), fixed, err: holding.err, flow: S.flow, cat: !!b.cat });
    if (rendition.location && rendition.location.start) onRelocated(rendition.location);
  };
  if (scrollMode) watchChapterEnd();
  rendition.on('rendered', (section, view) => { try { underlineSaved(view.contents); } catch (e) {} });
  rendition.on('selected', onSelectedRange);
  try { rendition.getContents().forEach(c => underlineSaved(c)); } catch (e) {}
  notes.filter(n => n.bookId === b.id && n.cfi).forEach(addQuoteMark);
  bk.loaded.navigation.then(nav => { if (book !== bk) return; navToc = flatToc(nav.toc); markChapter(lastLoc); }).catch(() => {});
  bk.ready.then(async () => {
    if (book !== bk) return;
    const LK = b.id + '#loc1000'; let saved = null; try { saved = await files.get(LK); } catch (e) {}
    if (saved) { try { bk.locations.load(saved); } catch (e) { saved = null; } }
    if (!saved || !bk.locations.length()) { await bk.locations.generate(1000); try { files.put(LK, bk.locations.save()); } catch (e) {} } // один раз на книгу
    if (book !== bk) return; locReady = true; buildSpineChars(); updProgress(lastLoc); await settle();
  }).catch(() => { if (hold === holding) hold = null; });
  if (atCfi) setTimeout(() => { try { rendition.annotations.highlight(atCfi, {}, null, 'lr-flash', { fill: THEME[S.theme].sel, 'fill-opacity': '0.8' }); setTimeout(() => { try { rendition.annotations.remove(atCfi, 'highlight'); } catch (e) {} }, 1600); } catch (e) {} }, 400);
}
// режим прокрутки: глава — одна лента; в конце главы появляется кнопка «Следующая глава»
function watchChapterEnd() {
  const pill = $('#nextCh'); pill.classList.remove('on');
  const box = $('#viewer .epub-container'); if (!box) return;
  const chk = () => { const end = box.scrollTop + box.clientHeight >= box.scrollHeight - 40; pill.classList.toggle('on', end && current === 'Reader' && S.flow === 'scroll'); };
  box.addEventListener('scroll', chk, { passive: true });
  rendition.on('rendered', () => { pill.classList.remove('on'); setTimeout(chk, 300); });
}
$('#nextCh').onclick = () => { $('#nextCh').classList.remove('on'); next(); };

/* ================= новые слова главы ================= */
// Плашка «Слова главы» появляется при каждом входе в главу и уходит, когда читатель листает дальше.
// Кандидаты — редкие для уровня слова главы (chapwords.js); Gemini оставляет из них те, что стоит выучить, и переводит:
// один запрос на главу. Слова, показанные в других главах этой книги, не повторяются.
// «Знаю» — в настройках S.known (синхронизируются); показанное по главам (lr_chw) и выбор Gemini (lr_chwpick) — только на устройстве.
let freqP = null, chw = null; // chw — слова текущей главы: { key, pg, cand, list, tr, err }
const loadFreq = () => freqP || (freqP = fetch('catalog/freq.json').then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).catch(e => { freqP = null; throw e; }));
const CHW_MIN_WORDS = 150; // короче — титульные страницы, оглавление: слов не ищем
const CHW_CAND = 20; // столько кандидатов уходит в Gemini на отбор
const knownSet = () => new Set(S.known || []);
const chwInDict = x => words.some(w => (w.w || '').toLowerCase() === x.w.toLowerCase() && w.bookId === (curBook && curBook.id));
function chwLeft(cur) { const known = knownSet(); return (cur.list || []).filter(x => !known.has(x.stem) && !chwInDict(x)); }
function chwSkip(key) {
  const st = window.LRWords.stem, s = knownSet();
  words.forEach(w => { if (!/\s/.test(w.w || '')) s.add(st(String(w.w).toLowerCase())); });
  // слова, уже показанные в других главах этой книги
  const shown = LS.get('lr_chw', {}), pre = key.slice(0, key.lastIndexOf('|') + 1);
  for (const k in shown) if (k !== key && k.startsWith(pre) && shown[k] && Array.isArray(shown[k].s)) shown[k].s.forEach(x => s.add(x));
  return s;
}
function hideChw() { $('#chWords').classList.remove('on'); }
async function checkChapterWords(loc) {
  const pill = $('#chWords');
  if (!loc || !loc.start || S.chw === false || !curBook || !window.LRWords || !LS.get('lr_tried', false)) { hideChw(); return; }
  const key = curBook.id + '|' + hrefBase(loc.start.href), pg = (loc.start.displayed || {}).page;
  if (chw && chw.key === key) { if (pg !== chw.pg) hideChw(); return; } // та же глава: плашка уходит, когда читатель листает дальше
  hideChw(); chw = { key, pg, cand: [], list: null, tr: null, err: null };
  const cur = chw, bk = book, idx = loc.start.index;
  let text = '';
  try { const c = rendition.getContents().find(x => x.sectionIndex === idx) || rendition.getContents()[0]; text = c ? c.document.body.innerText || c.document.body.textContent : ''; } catch (e) {}
  if (window.LRWords.tokens(text).length < CHW_MIN_WORDS) return;
  let freq; try { freq = await loadFreq(); } catch (e) { return; }
  if (chw !== cur || book !== bk) return; // пока грузился список, читатель ушёл в другую главу
  const level = S.level || 'B1', saved = LS.get('lr_chwpick', {})[key];
  if (saved && saved.lv === level && Array.isArray(saved.list)) { cur.list = saved.list; cur.tr = saved.tr || {}; }
  else cur.cand = window.LRWords.pick(text, freq, { level, skip: chwSkip(key), max: CHW_CAND });
  const n = cur.list ? chwLeft(cur).length : cur.cand.length;
  if (!n) return;
  pill.textContent = 'Слова главы' + (cur.list ? ' · ' + n : ''); pill.classList.add('on');
}
$('#chWords').onclick = () => { hideChw(); openChapterWords(); };
function chwPrompt(cand) {
  const lv = S.level || 'B1';
  return `You help a Russian speaker (English level ${lv}) prepare to read a chapter of an English book.
Below are words from the chapter that may be new to this reader. Choose up to ${window.LRWords.MAX} that are really worth learning before reading:
- skip words a Russian speaker understands without learning: international words and cognates (e.g. hospital, professional, detective, problem);
- skip words that are too basic for level ${lv};
- skip proper names;
- prefer words that matter for understanding the chapter and are useful in modern English.
If no word is worth learning, return an empty list.
For each chosen word give the Russian translation that fits its sentence (1–3 words, no explanations) and the IPA transcription of the dictionary form.
Return JSON only: {"words":[{"w":"<word exactly as given>","tr":"<Russian>","tc":"<IPA>"}]}, the most useful first.
Words:
${cand.map((x, i) => (i + 1) + '. ' + x.w + ' — sentence: ' + (x.s || '')).join('\n')}`;
}
// ответ Gemini → слова главы: только из кандидатов, без повторов, не больше MAX
function chwFromAnswer(cand, r) {
  if (!r || !Array.isArray(r.words)) throw new Error('Пустой ответ. Попробуйте ещё раз.');
  const by = new Map(cand.map(x => [x.w.toLowerCase(), x])), list = [], tr = {};
  for (const a of r.words) {
    const c = a && a.w && by.get(String(a.w).toLowerCase()), k = c && c.w.toLowerCase();
    if (!c || tr[k] || !a.tr || list.length >= window.LRWords.MAX) continue;
    list.push(c); tr[k] = { tr: String(a.tr), tc: String(a.tc || '').replace(/^[/[]+|[/\]]+$/g, '') };
  }
  return { list, tr };
}
function capObj(o, max) { const ks = Object.keys(o); if (ks.length > max) ks.sort((a, b) => (o[a].t || 0) - (o[b].t || 0)).slice(0, ks.length - max).forEach(k => delete o[k]); return o; }
async function loadChwPick() {
  const cur = chw; if (!cur || cur.list || cur.loading) return;
  cur.loading = true; cur.err = null;
  try {
    const { list, tr } = chwFromAnswer(cur.cand, await gemini(chwPrompt(cur.cand), null, null, null, 30000));
    cur.list = list; cur.tr = tr;
    const t = Date.now(), lv = S.level || 'B1';
    LS.set('lr_chwpick', capObj(Object.assign(LS.get('lr_chwpick', {}), { [cur.key]: { t, lv, list, tr } }), 100));
    LS.set('lr_chw', capObj(Object.assign(LS.get('lr_chw', {}), { [cur.key]: { t, s: list.map(x => x.stem) } }), 500));
  } catch (e) { cur.err = e; if (!e.code && !e.needKey) logErr('chapwords', e); }
  finally { cur.loading = false; }
}
async function openChapterWords() {
  if (!chw) return;
  renderChapterWords();
  if (!chw.list) { await loadChwPick(); if ($('#modal').classList.contains('open') && $('#modalBody .cw')) renderChapterWords(); }
}
function addChwWord(x, t) {
  if (words.some(w => (w.w || '').toLowerCase() === x.w.toLowerCase() && w.bookId === curBook.id)) return;
  words.unshift({ id: 'w' + uid(), bookId: curBook.id, cfi: '', w: x.w, tr: t.tr, pos: '', tc: t.tc || '', base: '', exp: '', ex: [], s: x.s, st: '', chapter: curChapter, t: Date.now(), box: 0, due: Date.now() });
}
function renderChapterWords() {
  const cur = chw; if (!cur) return;
  const known = knownSet(), list = cur.list || [], left = chwLeft(cur);
  const after = () => { saveWords(); updBadge(); try { rendition.getContents().forEach(c => underlineSaved(c)); } catch (e) {} renderChapterWords(); };
  const rows = list.map(x => {
    const t = cur.tr && cur.tr[x.w.toLowerCase()];
    const isKnown = known.has(x.stem), saved = chwInDict(x);
    return h('li', { class: 'cw-it' + (isKnown ? ' done' : '') },
      h('div', { class: 'cw-tx' },
        h('div', { class: 'cw-w' }, h('b', { lang: 'en', text: x.w }), t && t.tc ? h('span', { class: 'muted', text: t.tc }) : null),
        h('div', { class: 'cw-tr' }, t ? t.tr : '—'),
        x.s ? h('div', { class: 'cw-s', lang: 'en' }, markSentence(x.s, x.w, false)) : null),
      h('div', { class: 'cw-acts' },
        isKnown ? h('span', { class: 'cw-st', text: 'Знаю' }) : saved ? h('span', { class: 'cw-st ok' }, ico('check', 16), 'В словаре') : [
          h('button', { class: 'btn', onclick: () => { S.known = mergeKnown(S.known, [x.stem]); saveS(); renderChapterWords(); } }, 'Знаю'),
          h('button', { class: 'btn dark', disabled: !t, onclick: () => { if (!t) return; addChwWord(x, t); after(); } }, 'В словарь')]));
  });
  const kids = [
    h('div', { class: 'cw' },
      h('h3', { style: 'margin:0;font-family:var(--serif);font-size:21px', text: 'Слова главы' }),
      h('p', { class: 'muted', style: 'margin:-6px 0 0;font-size:14px', text: (curChapter ? curChapter + ' · ' : '') + 'стоит выучить на уровне ' + (S.level || 'B1') + (cur.list && !list.length ? '.' : '. Добавьте незнакомые в словарь — они придут в повторение.') }),
      cur.err ? h('div', { class: 'err' }, 'Не удалось подобрать слова: ' + cur.err.message, ' ', h('button', { class: 'btn', style: 'margin-top:8px', onclick: async () => { cur.err = null; renderChapterWords(); await loadChwPick(); renderChapterWords(); } }, 'Повторить'))
        : !cur.list ? h('p', { class: 'muted cw-wait' }, h('span', { class: 'spin' }), '  Подбираю слова…')
        : !list.length ? h('p', { class: 'muted cw-none', text: 'В этой главе нет слов, которые стоит учить заранее. Приятного чтения!' }) : null,
      list.length ? h('ul', { class: 'cw-list' }, rows) : null,
      h('div', { class: 'cw-foot' },
        left.length ? h('button', { class: 'btn primary', onclick: () => { left.forEach(x => { const t = cur.tr[x.w.toLowerCase()]; if (t) addChwWord(x, t); }); after(); toast('Добавлено в словарь'); } }, 'Добавить все · ' + left.length) : null,
        h('button', { class: 'btn', onclick: closeModal }, 'Читать')))];
  if ($('#modal').classList.contains('open') && $('#modalBody .cw')) $('#modalBody').replaceChildren(...kids); else openModal(kids, { tall: true });
}
function flatToc(items, d = 0, out = []) { (items || []).forEach(it => { out.push({ href: it.href, label: norm(it.label), depth: d }); flatToc(it.subitems, d + 1, out); }); return out; }
const hrefBase = s => String(s || '').split('#')[0].replace(/^\.?\//, '');
function chapterFor(loc) {
  if (!loc || !navToc.length) return '';
  const href = hrefBase(loc.start.href); let best = '';
  for (const t of navToc) { const tb = hrefBase(t.href); if (tb && (href.endsWith(tb) || tb.endsWith(href))) { best = t.label; break; } }
  if (!best) { // ближайшая предыдущая глава по порядку spine
    const idx = loc.start.index; let bi = -1;
    for (const t of navToc) { const s = book.spine.get(t.href); if (s && s.index <= idx && s.index > bi) { bi = s.index; best = t.label; } }
  }
  return best;
}
let curChapter = '';
function markChapter(loc) { curChapter = chapterFor(loc); $('#miniCh').textContent = curChapter || (curBook ? curBook.title : ''); $('#bCh').textContent = curChapter; }
function buildSpineChars() {
  spineChars = {};
  try { (book.locations._locations || []).forEach((cfi, i) => { const sp = new ePub.CFI(cfi).spinePos; (spineChars[sp] = spineChars[sp] || []).push(i); }); } catch (e) { spineChars = null; }
}
function updProgress(loc) {
  if (!loc || !book) return;
  let pct = null, left = null;
  try {
    if (locReady && book.locations.length()) { // недосчитанные страницы дают неверный процент
      pct = book.locations.percentageFromCfi(loc.start.cfi);
      const i = book.locations.locationFromCfi(loc.start.cfi), arr = spineChars && spineChars[loc.start.index];
      if (arr && arr.length) { const remain = Math.max(0, arr[arr.length - 1] - i + 1); left = Math.max(1, Math.round(remain * 1000 / 5.6 / 180)); }
    }
  } catch (e) {}
  if (pct == null) { $('#miniPct').textContent = ''; $('#bPct').textContent = ''; return; }
  const d = loc.start.displayed || {}, P = Math.round(pct * 100) + '%';
  const rest = S.flow !== 'scroll' && d.total ? Math.max(0, d.total - d.page) : null;
  const parts = [];
  if (rest != null) parts.push(rest ? 'до конца главы ' + rest + ' ' + plural(rest, 'страница', 'страницы', 'страниц') : 'последняя страница главы');
  if (left != null) parts.push('~' + left + ' мин');
  parts.push(P + ' книги');
  $('#miniPct').textContent = P; $('#bPct').textContent = parts.join(' · '); $('#miniBar i').style.width = (pct * 100).toFixed(1) + '%';
  if (!scrubbing) $('#scrub').value = Math.round(pct * 1000);
  if (curBook && !hold) { curBook.pct = pct; curBook.left = left; }
}
// место чтения пишем в книгу из books (по id: синхронизация могла подменить объект) и раньше любого интерфейса
function savePos(loc) {
  if (!curBook || hold || !loc || !loc.start || !loc.start.cfi) return;
  const live = books.find(x => x.id === curBook.id); if (live) curBook = live;
  // время обновляем, только если место правда сдвинулось: иначе старая страница на проснувшемся телефоне перебила бы более свежее место с другого устройства
  if (curBook.cfi !== loc.start.cfi) curBook.lastRead = Date.now();
  curBook.cfi = loc.start.cfi;
  if (locReady && book) { try { const p = book.locations.percentageFromCfi(loc.start.cfi); if (p != null) curBook.pct = p; } catch (e) {} }
  clearTimeout(progT); progT = setTimeout(() => { progT = null; saveBooks(); }, 600);
}
// читатель листает сам — место снова сохраняется (кроме случая, когда книга открылась не туда и мы его ещё ищем)
const userMoved = () => { if (hold && !hold.err) hold = null; };
function onRelocated(loc) {
  lastLoc = loc; savePos(loc);
  try { act(); if (isBubble()) closeBubble(); markChapter(loc); if (curBook && !hold) curBook.chapter = curChapter; updProgress(loc); updMarkBtn(); } catch (e) { console.warn('relocated', e); }
  checkChapterWords(loc).catch(e => console.warn('chapwords', e));
}
function applyReader() {
  applyTheme();
  if (!rendition) return;
  const T = THEME[S.theme], F = (FONTS.find(f => f.id === S.font) || FONTS[0]).css;
  rendition.themes.default({
    'html': { 'background': T.page + ' !important', 'touch-action': S.flow === 'scroll' ? 'pan-y' : 'none' },
    'body': { 'font-family': F + ' !important', 'line-height': LH[S.lh] + ' !important', 'color': T.text + ' !important', 'background': 'transparent !important', '-webkit-text-size-adjust': '100%', '-webkit-touch-callout': 'none' },
    'p, li, div, span, blockquote, td': { 'font-family': 'inherit !important', 'line-height': 'inherit !important', 'color': 'inherit !important' },
    'a': { 'color': 'inherit !important' },
    'img': { 'max-width': '100% !important', 'height': 'auto !important' },
    '::selection': { 'background': T.sel, 'color': 'inherit' }
  });
  try { rendition.getContents().forEach(ct => ct.addStylesheet(fontUrl(S.font))); } catch (e) {}
  rendition.themes.fontSize(Math.round(S.size / 16 * 100) + '%');
  try { rendition.resize(); } catch (e) {}
}
new ResizeObserver(() => { clearTimeout(window.__rz); window.__rz = setTimeout(() => { try { rendition && rendition.resize(); } catch (e) {} }, 150); }).observe($('#viewer'));

/* --- верхняя / нижняя панели --- */
const toggleChrome = force => { const on = force != null ? force : !document.body.classList.contains('chrome'); document.body.classList.toggle('chrome', on); };
$('#rBack').onclick = () => { const r = rendition, bk = book; if (r && r.location) savePos(r.location); hold = null; clearTimeout(progT); progT = null; rendition = null; book = null; saveBooks(); show('Lib'); setTimeout(() => { try { r && r.destroy(); } catch (e) {} try { bk && bk.destroy(); } catch (e) {} }, 50); };
let scrubbing = false;
$('#scrub').oninput = () => { scrubbing = true; const p = $('#scrub').value / 1000; $('#bPct').textContent = Math.round(p * 100) + '%'; };
$('#scrub').onchange = () => { scrubbing = false; if (!book || !locReady) { toast('Считаю страницы, секунду…'); return; } hold = null; const cfi = book.locations.cfiFromPercentage($('#scrub').value / 1000); if (cfi) rendition.display(cfi); };
function goChapter(d) {
  if (!book || !lastLoc) return;
  hold = null;
  if (d < 0) { const s = book.spine.get(lastLoc.start.index); const pg = lastLoc.start.displayed && lastLoc.start.displayed.page; if (s && pg > 1) { rendition.display(s.href); return; } }
  const s = book.spine.get(lastLoc.start.index + d); if (s) rendition.display(s.href); else toast(d > 0 ? 'Это последняя глава' : 'Это начало книги');
}
$('#chPrev').onclick = () => goChapter(-1); $('#chNext').onclick = () => goChapter(1);

/* --- ввод внутри страницы: тап по слову, края, свайп --- */
let pt = null;
function attachInput(contents) {
  const doc = contents.document, win = contents.window;
  doc.addEventListener('pointerdown', act, true); doc.addEventListener('keydown', act, true);
  const down = (x, y, sx, sy) => { pt = { x, y, sx, sy, t: Date.now() }; };
  const up = (ev, x, y, sx, sy) => {
    if (!pt) return; const p = pt; pt = null;
    const dx = sx - p.sx, dy = sy - p.sy, dt = Date.now() - p.t;
    if (S.flow !== 'scroll' && Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.5 && dt < 700) { killTapHint(); closeSheet(); dx < 0 ? next() : prev(); return; }
    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) return;
    const sel = win.getSelection(); if (sel && !sel.isCollapsed && norm(sel.toString())) return; // выделение мышью — обработает 'selected'
    onTap({ clientX: x, clientY: y }, contents);
  };
  // касания (iPhone/Android) — через touch-события: в Safari они надёжнее pointer-событий внутри iframe
  doc.addEventListener('touchstart', e => { const t = e.changedTouches[0]; if (e.touches.length > 1) { pt = null; return; } down(t.clientX, t.clientY, t.screenX, t.screenY); }, { passive: true });
  doc.addEventListener('touchend', e => { const t = e.changedTouches[0]; up(e, t.clientX, t.clientY, t.screenX, t.screenY); });
  doc.addEventListener('touchcancel', () => { pt = null; });
  // мышь и перо
  doc.addEventListener('pointerdown', e => { if (e.pointerType === 'touch') return; down(e.clientX, e.clientY, e.screenX, e.screenY); }, { passive: true });
  doc.addEventListener('pointerup', e => { if (e.pointerType === 'touch') return; up(e, e.clientX, e.clientY, e.screenX, e.screenY); });
  doc.addEventListener('keyup', keyNav);
  doc.addEventListener('contextmenu', e => { if (p_isTouch()) e.preventDefault(); });
}
const p_isTouch = () => matchMedia('(pointer:coarse)').matches;
// касания по полям вокруг текста (вне iframe книги): края листают, середина — меню, свайп — листает
(() => {
  const scr = $('#sReader'); let p0 = null, hadCard = false;
  // карточка перевода закрывается уже на нажатии, поэтому запоминаем до этого: такое касание только закрывает, не листает
  document.addEventListener('pointerdown', () => { hadCard = isBubble() || isSheetOpen(); }, true);
  const skip = t => t.closest('button, a, input, #rtop, #rbottom, #sheet, #bubble, #modal, iframe');
  const down = (t, x, y) => { p0 = skip(t) ? null : { x, y, t: Date.now() }; };
  const up = (x, y) => {
    if (!p0 || !rendition) { p0 = null; return; } const p = p0; p0 = null; const dx = x - p.x, dy = y - p.y;
    if (S.flow !== 'scroll' && Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - p.t < 700) { killTapHint(); closeSheet(); dx < 0 ? next() : prev(); return; }
    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) return;
    killTapHint();
    if (isBubble()) { closeBubble(); return; } if (isSheetOpen()) { closeSheet(); return; } if (hadCard) return;
    const side = edgeSide(x); if (side < 0) prev(); else if (side > 0) next(); else toggleChrome(!document.body.classList.contains('chrome'));
  };
  scr.addEventListener('touchstart', e => { const t = e.changedTouches[0]; down(e.target, t.clientX, t.clientY); }, { passive: true });
  scr.addEventListener('touchend', e => { const t = e.changedTouches[0]; up(t.clientX, t.clientY); });
  scr.addEventListener('pointerdown', e => { if (e.pointerType !== 'touch') down(e.target, e.clientX, e.clientY); });
  scr.addEventListener('pointerup', e => { if (e.pointerType !== 'touch') up(e.clientX, e.clientY); });
})();
const next = () => { buzz(4); userMoved(); rendition && rendition.next(); }, prev = () => { buzz(4); userMoved(); rendition && rendition.prev(); };
// узкие полосы у самых краёв экрана листают: -1 назад, 1 вперёд, 0 — не край
function edgeSide(x) {
  if (S.flow === 'scroll') return 0;
  const w = window.innerWidth, z = isDesk() ? Math.min(120, w * 0.08) : Math.min(48, Math.max(36, w * 0.1));
  return x < z ? -1 : x > w - z ? 1 : 0;
}
let tapHintT = null;
function killTapHint() { clearTimeout(tapHintT); $('#tapHint').classList.remove('on'); }
function onTap(e, contents) {
  killTapHint();
  const fb = contents.document.defaultView.frameElement.getBoundingClientRect();
  // сначала слово (в том числе у края строки), потом закрытие карточки, и только потом листание по краю экрана
  const wr = wordRangeAt(contents.document, e.clientX, e.clientY);
  if (!wr) { if (isBubble()) { closeBubble(); return; } if (isSheetOpen()) { closeSheet(); return; } const side = edgeSide(fb.left + e.clientX); if (side) { side < 0 ? prev() : next(); return; } if (document.body.classList.contains('chrome')) toggleChrome(false); else toggleChrome(true); return; }
  if ((isSheetOpen() || isBubble()) && curCtx && curCtx.doc === contents.document && curCtx.range && overlaps(curCtx.range, wr)) { phrase = null; closeSheet(); closeBubble(); return; } // второй тап по выделенному — закрыть
  toggleChrome(false);
  let range = wr, isPhrase = false;
  if (phrase && phrase.doc === contents.document && Date.now() - phrase.t < PHRASE_MS && blockOf(wr.startContainer) === phrase.block && !sameRange(wr, phrase.range)) {
    range = contents.document.createRange();
    if (wr.compareBoundaryPoints(Range.START_TO_START, phrase.range) < 0) { range.setStart(wr.startContainer, wr.startOffset); range.setEnd(phrase.range.endContainer, phrase.range.endOffset); }
    else { range.setStart(phrase.range.startContainer, phrase.range.startOffset); range.setEnd(wr.endContainer, wr.endOffset); }
    if (norm(range.toString()).length > 400) range = wr; else isPhrase = true;
  }
  buzz(8);
  handleRange(range, contents, isPhrase ? 'phrase' : 'word');
}
const overlaps = (a, b) => { try { return a.compareBoundaryPoints(Range.START_TO_END, b) > 0 && a.compareBoundaryPoints(Range.END_TO_START, b) < 0; } catch (e) { return false; } };
const sameRange = (a, b) => a.startContainer === b.startContainer && a.startOffset === b.startOffset;
const WCH = /[A-Za-zÀ-ÖØ-öø-ÿ0-9'’\-]/;
function wordRangeAt(doc, x, y) {
  let r = null;
  if (doc.caretRangeFromPoint) r = doc.caretRangeFromPoint(x, y);
  else if (doc.caretPositionFromPoint) { const p = doc.caretPositionFromPoint(x, y); if (p) { r = doc.createRange(); r.setStart(p.offsetNode, p.offset); } }
  if (!r || r.startContainer.nodeType !== 3) return null;
  const node = r.startContainer, t = node.data; let i = r.startOffset;
  if (i >= t.length || !WCH.test(t[i])) { if (i > 0 && WCH.test(t[i - 1])) i--; else return null; }
  let a = i, b = i; while (a > 0 && WCH.test(t[a - 1])) a--; while (b < t.length && WCH.test(t[b])) b++;
  while (a < b && /['’\-]/.test(t[a])) a++; while (b > a && /['’\-]/.test(t[b - 1])) b--;
  if (b <= a || !/[A-Za-zÀ-ÿ]/.test(t.slice(a, b))) return null;
  const wr = doc.createRange(); wr.setStart(node, a); wr.setEnd(node, b);
  for (const rc of wr.getClientRects()) if (x >= rc.left - 6 && x <= rc.right + 6 && y >= rc.top - 6 && y <= rc.bottom + 6) return wr;
  return null;
}
const BLOCKS = new Set(['P', 'LI', 'DIV', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TD', 'DD', 'DT', 'SECTION', 'BODY']);
function blockOf(n) { if (n.nodeType === 3) n = n.parentElement; while (n && !BLOCKS.has(n.tagName)) n = n.parentElement; return n; }
function onSelectedRange(cfiRange, contents) {
  if (p_isTouch()) return; // на телефоне работаем тапами
  const range = contents.range(cfiRange); if (!norm(range.toString())) return;
  handleRange(range, contents, 'select', cfiRange);
}

/* --- контекст и запрос перевода --- */
const PHRASE_MS = 3000; // сколько ждём второе слово фразы; позже касание — новое слово
let phrase = null, selCfi = null, aborter = null, curCtx = null, paintRaf = 0;
// место выделения в абзаце: именно то вхождение, которого коснулись, а не первое похожее
function selIndex(range, blk, para, sel) {
  try {
    const pre = range.startContainer.ownerDocument.createRange(); pre.selectNodeContents(blk); pre.setEnd(range.startContainer, range.startOffset);
    const at = pre.toString().replace(/\s+/g, ' ').trimStart().length;
    for (const i of [at, at + 1]) if (para.startsWith(sel, i)) return i;
  } catch (e) {}
  const i = para.indexOf(sel); return i >= 0 ? i : Math.max(0, para.toLowerCase().indexOf(sel.toLowerCase()));
}
function handleRange(range, contents, kind, cfiKnown) {
  const sel = norm(range.toString()); if (!sel || sel.length > 400) return;
  const blk = blockOf(range.startContainer);
  const para = norm((blk && blk.textContent) || sel);
  const idx = selIndex(range, blk, para, sel);
  let s = idx, e = idx + sel.length;
  while (s > 0 && !/[.!?…]["”’)]?\s$/.test(para.slice(Math.max(0, s - 3), s))) s--;
  while (e < para.length && !/[.!?…]/.test(para[e - 1] || '')) e++;
  while (e < para.length && /["”’)]/.test(para[e])) e++;
  const sentence = para.slice(s, e).trim() || sel;
  const context = para.slice(Math.max(0, idx - 700), Math.min(para.length, idx + sel.length + 700));
  const prevEl = blk && blk.previousElementSibling; const prevTxt = prevEl ? norm(prevEl.textContent).slice(-350) : '';
  let cfi = cfiKnown; try { cfi = cfi || contents.cfiFromRange(range); } catch (e) {}
  // подсветка выделенного
  try { if (selCfi) rendition.annotations.remove(selCfi, 'highlight'); } catch (e) {}
  if (cfi) { try { const T = THEME[S.theme]; rendition.annotations.highlight(cfi, {}, null, 'lr-sel', { fill: T.sel, 'fill-opacity': T.selOp }); selCfi = cfi; } catch (e) {} }
  try { contents.window.getSelection().removeAllRanges(); } catch (e) {}
  phrase = kind === 'word' ? { doc: contents.document, block: blk, range: range.cloneRange(), t: Date.now() } : null;
  let rect = null; try { const rc = range.getBoundingClientRect(), fb = contents.document.defaultView.frameElement.getBoundingClientRect(); rect = { left: fb.left + rc.left, top: fb.top + rc.top, right: fb.left + rc.right, bottom: fb.top + rc.bottom, width: rc.width }; } catch (e) {}
  curCtx = { sel, sentence, context, prev: prevTxt, cfi, kind, chapter: curChapter, rect, range: range.cloneRange(), doc: contents.document };
  if (kind === 'word') showHint(); else hideHint();
  translate(curCtx);
}
// длинное выделение: нужен только перевод и пояснение, без транскрипции, форм и примеров
const isPhrase = s => s.split(/\s+/).length > 3;
function buildPrompt(c) {
  const lvl = S.level || 'B1';
  return `You help a Russian-speaking learner (English level ${lvl}) read an English book and understand a selected word or phrase in context.
BOOK: "${curBook ? curBook.title : ''}"${curBook && curBook.author ? ' by ' + curBook.author : ''}${c.chapter ? ', chapter: ' + c.chapter : ''}
${c.prev ? 'Previous paragraph (end): """' + c.prev + '"""\n' : ''}Current paragraph (context): """${c.context}"""
Sentence containing the selection: """${c.sentence}"""
Selected text: """${c.sel}"""

Translate the SELECTED TEXT into Russian exactly as it is used here (given the book's setting, speaker and tone). If it is part of an idiom or phrasal verb in this sentence, translate the whole expression. Do not give the most common dictionary meaning if it differs from the meaning in this context.
Return ONLY one JSON object (no markdown), ALL keys in EXACTLY this order:
${isPhrase(c.sel) ? `{
 "translation": "natural contextual Russian translation (this goes first!)",
 "phrases": [{"en":"idiom, phrasal verb, set expression, tricky or old-fashioned phrase copied from the selected text","ru":"its meaning here, in Russian"}],
 "explanation": "1 short sentence in Russian if the grammar or the meaning of the whole selection is tricky, otherwise an empty string"
}
"phrases": the 1-4 most useful items worth learning for level ${lvl}, each 2-6 words, no names and no plain word combinations; an empty array if there is nothing interesting. Translate the WHOLE selected text in "translation".` : `{
 "translation": "short contextual Russian translation (this goes first!)",
 "pos": "part of speech in Russian (глагол, существительное, фразовый глагол, идиома…)",
 "transcription": "IPA without brackets",
 "base_form": "dictionary form if different from the selected text, otherwise an empty string",
 "forms": "only for an irregular verb: three forms like run – ran – run, otherwise an empty string",
 "style": "usage label in Russian only if the word is marked in modern English: устар., разг., книжн., груб., диал.; an empty string for neutral words",
 "sentence_translation": "natural Russian translation of the sentence containing the selection",
 "examples": [{"en":"short natural example with the SAME meaning, level ${lvl}","ru":"Russian translation"}],
 "explanation": "1 short sentence in Russian ONLY if the meaning here is idiomatic, figurative, rare or differs from the usual one; otherwise an empty string"
}
"translation", "sentence_translation" and one item in "examples" are REQUIRED and never empty.`}`;
}
const cacheKey = c => (S.level || 'B1') + '|' + c.sel.toLowerCase() + '||' + c.sentence.slice(0, 220);
async function translate(c) {
  if (!LS.get('lr_tried', false)) { LS.set('lr_tried', true); $('#wordHint').classList.remove('on'); $('#wordHint').setAttribute('aria-hidden', 'true'); }
  if (aborter) aborter.abort(); aborter = new AbortController(); const signal = aborter.signal;
  if (useBubble()) openBubble(c);
  else {
    const low = !isDesk() && c.rect && (c.rect.top + c.rect.bottom) / 2 > window.innerHeight * 0.5;
    if (!isSheetOpen() && sheet.classList.contains('top') !== !!low) { sheet.classList.add('notr'); sheet.classList.toggle('top', !!low); void sheet.offsetHeight; sheet.classList.remove('notr'); }
    openSheet(false);
  }
  const key = cacheKey(c);
  if (isFresh(c, cache[key])) { paint(c, cache[key], true); return; }
  paint(c, {}, false);
  // случайное касание: если карточку сразу закрыли или выбрали другое слово, запрос не уходит и лимит не тратится
  await new Promise(r => setTimeout(r, 250));
  if (signal.aborted) return;
  try {
    const ask = (avoid, base) => gemini(buildPrompt(c), signal, r => { if (signal.aborted) return; cancelAnimationFrame(paintRaf); paintRaf = requestAnimationFrame(() => { if (curCtx === c) paint(c, base ? Object.assign({}, r, base) : r, false); }); }, null, 25000, avoid);
    // ответ оборвался — один раз тихо спрашиваем другую модель; уже показанное остаётся на месте
    let res = null;
    try { res = await ask(''); } catch (e) { if (!e.retry || signal.aborted) throw e; }
    if (!isFull(res) && !signal.aborted) {
      try { const two = await ask(lastModel, res); res = Object.assign({}, res, two, res && res.translation ? { translation: res.translation } : {}); } catch (e) { if (!res || e.name === 'AbortError') throw e; }
    }
    if (!res || !res.translation) throw new Error('Модель ответила неожиданно. Коснитесь слова ещё раз.');
    if (isFull(res)) res._v = 2;
    if (isFull(res)) tc.put(key, res);
    if (!signal.aborted && curCtx === c) { cancelAnimationFrame(paintRaf); paint(c, res, true); }
  } catch (e) {
    if (e.name === 'AbortError') return;
    if (!e.code && !e.needKey) logErr('translate', e);
    if (curCtx !== c) return;
    paintBubble(c, {}, false, e);
    const body = $('#sheetBody'); body.innerHTML = '';
    body.append(h('div', { class: 'sh-head' }, h('h3', { lang: 'en', text: c.sel })), h('div', { class: 'err', text: e.message }),
      e.needKey ? h('button', { class: 'btn primary', onclick: () => openKey('Reader') }, 'Добавить ключ') : h('button', { class: 'btn', onclick: () => translate(c) }, 'Повторить'));
  }
}

/* --- пузырь над словом (компьютер) --- */
const bubble = $('#bubble');
const isBubble = () => bubble.classList.contains('on');
const useBubble = () => isDesk() && !isSheetOpen();
function placeBubble(rect) {
  if (!rect) return;
  const W = Math.min(360, window.innerWidth - 24); bubble.style.width = W + 'px';
  const bh = bubble.offsetHeight || 160, gap = 12;
  const below = rect.bottom + gap + bh < window.innerHeight - 16 || rect.top - gap - bh < 70;
  const top = below ? rect.bottom + gap : rect.top - gap - bh;
  const cx = rect.left + rect.width / 2, left = Math.max(12, Math.min(window.innerWidth - W - 12, cx - W / 2));
  bubble.style.top = Math.max(12, top) + 'px'; bubble.style.left = left + 'px';
  bubble.classList.toggle('above', !below); bubble.style.setProperty('--ax', Math.max(18, Math.min(W - 18, cx - left)) + 'px');
}
function openBubble(c) { bubble.classList.add('on'); bubble.setAttribute('aria-hidden', 'false'); placeBubble(c.rect); }
function closeBubble(keepSel) {
  if (!isBubble()) return;
  bubble.classList.remove('on'); bubble.setAttribute('aria-hidden', 'true');
  if (!keepSel && !isSheetOpen()) { if (aborter) aborter.abort(); phrase = null; try { if (selCfi && rendition) rendition.annotations.remove(selCfi, 'highlight'); } catch (e) {} selCfi = null; }
}
// строка под словом: транскрипция · часть речи · от run · run – ran – run, и пометка стиля
function wordInfo(c, r) {
  const str = v => typeof v === 'string' ? v.trim() : '';
  const tc = str(r.transcription).replace(/^[\/\[]+|[\/\]]+$/g, ''), base = str(r.base_form), forms = str(r.forms), style = str(r.style);
  const same = base.toLowerCase() === c.sel.toLowerCase();
  const text = [str(r.pos), base && !same ? 'от ' + base : '', /[–—-]/.test(forms) ? forms : ''].filter(Boolean).join(' · ');
  if (!tc && !text && !style) return null;
  return h('span', { class: 'pos' }, tc ? h('span', { class: 'tc', lang: 'en', text: '/' + tc + '/' }) : null,
    style && style.length < 24 && !/нейтр|обычн|нет/i.test(style) ? h('span', { class: 'sty', text: style }) : null, text ? h('span', { text }) : null);
}
// перевод предложения в короткой карточке; если выделено всё предложение, он совпал бы с переводом
const sentTr = r => r.sentence_translation && r.sentence_translation !== r.translation ? h('p', { class: 'sh-st peek-only', text: r.sentence_translation }) : null;
// интересные выражения из выделенного предложения
const phraseList = (r, max) => {
  const list = (Array.isArray(r.phrases) ? r.phrases : []).filter(x => x && x.en && x.ru).slice(0, max);
  return list.length ? h('div', { class: 'sh-ph' }, h('h4', null, 'Интересные выражения'), h('ul', null, list.map(x => h('li', null, h('b', { lang: 'en', text: x.en }), h('span', { text: x.ru }))))) : null;
};
const trEl = r => h('div', { class: 'sh-tr' + (r.translation.length > 60 ? ' long' : ''), text: r.translation });
function paintBubble(c, r, done, err) {
  if (!isBubble() || curCtx !== c) return;
  const sv = savedWord(c);
  const star = h('button', { class: 'star lbl' + (sv && popStar ? ' pop' : ''), 'aria-label': sv ? 'Убрать из словаря' : 'Сохранить в словарь', 'aria-pressed': String(!!sv), disabled: !done && !sv, onclick: () => toggleSave(c, r) }, ico('star', 16), sv ? 'В словаре' : 'В словарь');
  put(bubble,
    h('div', { class: 'sh-head' }, h('h3', { lang: 'en', class: c.sel.length > 18 ? 'long' : '', text: c.sel }), iconBtn('speak', 'Произнести', () => speak(c.sel), 'icobtn', 20), star, wordInfo(c, r)),
    err ? h('div', { class: 'err', text: err.message }) : r.translation ? trEl(r) : h('div', { class: 'muted' }, h('span', { class: 'spin' }), '  Перевожу…'),
    sentTr(r),
    phraseList(r, 3),
    h('div', { class: 'bb-acts' },
      err ? (err.needKey ? h('button', { class: 'btn primary', onclick: () => openKey('Reader') }, 'Добавить ключ') : h('button', { class: 'btn', onclick: () => translate(c) }, 'Повторить')) : null,
      h('button', { class: 'btn', 'aria-label': 'Прослушать предложение', title: 'Прослушать предложение', onclick: () => speak(c.sentence, 0.85) }, ico('speak', 18)),
      h('button', { class: 'btn', 'aria-label': 'Цитата', title: 'Цитата', onclick: () => addQuote(c) }, ico('quote', 18)),
      h('button', { class: 'btn', 'aria-label': 'Заметка', title: 'Заметка', onclick: () => openNote(c) }, ico('note', 18)),
      h('span', { style: 'flex:1' }),
      h('button', { class: 'btn dark', onclick: () => { closeBubble(true); openSheet(true); } }, 'Подробнее', ico('chev', 16))));
  placeBubble(c.rect);
}
document.addEventListener('pointerdown', e => { if (isBubble() && !bubble.contains(e.target) && !$('#modal').contains(e.target) && !(e.target instanceof Element && e.target.closest('#viewer'))) closeBubble(); });
window.addEventListener('resize', () => { if (isBubble()) closeBubble(); });

/* --- шторка перевода --- */
const sheet = $('#sheet');
const isSheetOpen = () => sheet.classList.contains('open');
function openSheet(full) { if (isDesk()) full = true; sheet.classList.add('open'); sheet.classList.toggle('full', !!full); sheet.setAttribute('aria-hidden', 'false'); document.body.classList.add('sheet-open'); placeHint(); }
function closeSheet() {
  if (isBubble()) closeBubble();
  if (!isSheetOpen()) return;
  sheet.classList.remove('open', 'full'); sheet.setAttribute('aria-hidden', 'true'); document.body.classList.remove('sheet-open'); hideHint();
  if (aborter) aborter.abort(); phrase = null;
  try { if (selCfi && rendition) rendition.annotations.remove(selCfi, 'highlight'); } catch (e) {} selCfi = null;
}
let hintT; function showHint() { if (isDesk()) return; const el = $('#hint'); el.classList.add('on'); placeHint(); clearTimeout(hintT); hintT = setTimeout(hideHint, PHRASE_MS); }
function hideHint() { $('#hint').classList.remove('on'); }
function placeHint() { requestAnimationFrame(() => { $('#hint').style.top = (sheet.classList.contains('top') ? sheet.offsetHeight + 14 : Math.max(60, window.innerHeight - sheet.offsetHeight - 52)) + 'px'; }); }
// перетаскивание шторки
(() => {
  let y0 = null, h0 = 0;
  let sg = 1;
  const start = e => { if (isDesk()) return; sg = sheet.classList.contains('top') ? -1 : 1; y0 = e.clientY; h0 = sheet.getBoundingClientRect().height; sheet.style.transition = 'none'; e.target.setPointerCapture && e.target.setPointerCapture(e.pointerId); };
  const move = e => { if (y0 == null) return; const d = (e.clientY - y0) * sg; if (d > 0) sheet.style.transform = `translateY(${d * sg}px)`; else { sheet.style.maxHeight = (h0 - d) + 'px'; sheet.style.height = (h0 - d) + 'px'; } };
  const end = e => { if (y0 == null) return; const d = (e.clientY - y0) * sg; y0 = null; sheet.style.transition = ''; sheet.style.transform = ''; sheet.style.maxHeight = ''; sheet.style.height = '';
    if (Math.abs(d) < 6) { if (e.target.closest('.grab')) openSheet(!sheet.classList.contains('full')); return; }
    if (d < -40) openSheet(true); else if (d > 60) { if (sheet.classList.contains('full')) openSheet(false); else closeSheet(); } else openSheet(sheet.classList.contains('full')); };
  const grab = $('#sheetGrab');
  grab.addEventListener('pointerdown', start); grab.addEventListener('pointermove', move); grab.addEventListener('pointerup', end); grab.addEventListener('pointercancel', end);
  sheet.addEventListener('pointerdown', e => { if (e.target.closest('.sh-head') && !e.target.closest('button')) start(e); });
  sheet.addEventListener('pointermove', e => { if (y0 != null && !e.target.closest('#sheetGrab')) move(e); });
  sheet.addEventListener('pointerup', e => { if (y0 != null && !e.target.closest('#sheetGrab')) end(e); });
})();
function iconBtn(n, label, fn, cls = 'icobtn', size = 22) { return h('button', { class: cls, 'aria-label': label, onclick: ev => { ev.stopPropagation(); fn(ev); } }, ico(n, size)); }
function savedWord(c) { return words.find(w => w.bookId === (curBook && curBook.id) && w.w.toLowerCase() === c.sel.toLowerCase()); }
function paint(c, r, done) {
  const body = $('#sheetBody'); const top = body.scrollTop; body.innerHTML = '';
  const sv = savedWord(c);
  const star = h('button', { class: 'star lbl' + (sv && popStar ? ' pop' : ''), 'aria-label': sv ? 'Убрать из словаря' : 'Сохранить в словарь', 'aria-pressed': String(!!sv), disabled: !done && !sv, onclick: () => toggleSave(c, r) }, ico('star', 18), sv ? 'В словаре' : 'В словарь');
  body.append(h('div', { class: 'sh-head' }, h('h3', { lang: 'en', class: c.sel.length > 18 ? 'long' : '', text: c.sel }), iconBtn('speak', 'Произнести', () => speak(c.sel)), star, wordInfo(c, r)));
  body.append(r.translation ? trEl(r) : h('div', { class: 'muted' }, h('span', { class: 'spin' }), '  Перевожу…'));
  const ex = Array.isArray(r.examples) ? r.examples.filter(x => x && x.en) : [];
  if (sentTr(r)) body.append(sentTr(r));
  const ph = phraseList(r, 4); if (ph) body.append(ph);
  if (r.explanation) body.append(h('div', { class: 'sh-sec full-only' }, h('h4', null, 'Почему так'), h('p', { text: r.explanation })));
  const bookP = h('p', { class: 'book', lang: 'en' }); const i = c.sentence.toLowerCase().indexOf(c.sel.toLowerCase());
  if (i >= 0) bookP.append(c.sentence.slice(0, i), h('mark', { text: c.sentence.slice(i, i + c.sel.length) }), c.sentence.slice(i + c.sel.length)); else bookP.textContent = c.sentence;
  body.append(h('div', { class: 'sh-sec full-only' }, h('h4', { class: 'h4-act' }, 'В книге', h('button', { class: 'say', 'aria-label': 'Прослушать предложение', onclick: () => speak(c.sentence, 0.85) }, ico('speak', 16), 'Прослушать')), bookP, r.sentence_translation ? h('p', { class: 'muted', style: 'font-size:14px;margin-top:4px', text: r.sentence_translation }) : null));
  if (ex.length) body.append(h('div', { class: 'sh-sec full-only' }, h('h4', null, 'Пример'), h('div', { class: 'exs' }, ex.slice(0, 1).map(x => h('div', { class: 'row' }, h('div', null, h('div', { class: 'en', lang: 'en', text: x.en }), h('div', { class: 'ru', text: x.ru || '' })), iconBtn('speak', 'Произнести пример', () => speak(x.en), 'icobtn', 18))))));
  body.append(h('div', { class: 'sh-acts peek-only' },
    h('button', { class: 'btn', onclick: () => addQuote(c) }, ico('quote', 18), 'Цитата'),
    h('button', { class: 'btn', onclick: () => openNote(c) }, ico('note', 18), 'Заметка'),
    h('button', { class: 'btn dark', onclick: () => openSheet(true) }, 'Подробнее', ico('up', 16))));
  body.append(h('div', { class: 'sh-acts full-only' },
    h('button', { class: 'btn primary', disabled: !done && !sv, onclick: () => toggleSave(c, r) }, ico('star', 18, sv ? 'fill:currentColor' : ''), sv ? 'В словаре' : 'В словарь'),
    h('button', { class: 'btn sq', 'aria-label': 'Цитата', onclick: () => addQuote(c) }, ico('quote', 20)),
    h('button', { class: 'btn sq', 'aria-label': 'Заметка', onclick: () => openNote(c) }, ico('note', 20))));
  body.scrollTop = top; placeHint();
  paintBubble(c, r, done);
}
let popStar = false;
function toggleSave(c, r) {
  const sv = savedWord(c); popStar = !sv;
  if (sv) { words = words.filter(w => w !== sv); toast('Убрано из словаря'); }
  else { words.unshift({ id: 'w' + uid(), bookId: curBook.id, cfi: c.cfi, w: c.sel, tr: r.translation || '', pos: r.pos || '', tc: r.transcription || '', base: r.base_form || '', exp: r.explanation || '', ex: (Array.isArray(r.examples) ? r.examples : []).slice(0, 1), s: c.sentence, st: r.sentence_translation || '', chapter: c.chapter, t: Date.now(), box: 0, due: Date.now() }); buzz(12); toast('Добавлено в словарь'); }
  saveWords(); updBadge(); paint(c, r, true); popStar = false;
  try { rendition.getContents().forEach(ct => underlineSaved(ct)); } catch (e) {}
}

/* --- вечером предложить ночную тему, утром — вернуть дневную. Спрашиваем раз в вечер (утро), решает человек --- */
function askTheme() {
  const hr = new Date().getHours(), night = hr >= 21 || hr < 6, morning = hr >= 7 && hr < 20;
  const k6 = new Date(Date.now() - 6 * 3600e3), key = k6.getFullYear() + '-' + (k6.getMonth() + 1) + '-' + k6.getDate() + (night ? 'n' : 'd'); // по местному времени; вечер и ночь до 6 утра — один «вечер»
  let q = '', apply = null;
  if (night && S.theme !== 'night') { q = 'Включить ночную тему?'; apply = () => { S.dayTheme = S.theme; S.theme = 'night'; }; }
  else if (morning && S.theme === 'night' && S.dayTheme) { q = 'Вернуть дневную тему?'; apply = () => { S.theme = S.dayTheme; S.dayTheme = ''; }; }
  if (!q || LS.get('lr_themeask', '') === key || current !== 'Reader') return;
  const bar = $('#askBar'), close = () => { LS.set('lr_themeask', key); bar.classList.remove('on'); clearTimeout(askT); };
  bar.replaceChildren(h('span', { text: q }),
    h('button', { class: 'ab-yes', onclick: () => { apply(); saveS(); applyReader(); setTimeout(() => { try { rendition.getContents().forEach(c => underlineSaved(c)); } catch (e) {} }, 400); close(); } }, 'Да'),
    h('button', { class: 'ab-no', onclick: () => { if (!night) { S.dayTheme = ''; saveS(); } close(); } }, 'Нет')); // утром «Нет» — больше не предлагать вернуть
  bar.classList.add('on'); clearTimeout(askT); askT = setTimeout(close, 12000);
}
let askT = null;

/* --- подчёркивание сохранённых слов во всём тексте --- */
const ulAdded = new Map(); // документ главы → его подчёркивания: в прокрутке видно несколько глав сразу
// формы слова: acknowledge → acknowledges, acknowledged, acknowledging; study → studies, studied
function wordForms(x) {
  const out = new Set([x]); if (!/^[a-z]+$/.test(x) || x.length < 3) return out;
  // только надёжные окончания: -er/-est/-ly и удвоение с -er дают чужие слова (let → letter, for → forest)
  out.add(x + 's');
  if (/(s|x|z|ch|sh|o)$/.test(x)) out.add(x + 'es');
  if (x.endsWith('e')) { out.add(x + 'd'); out.add(x.slice(0, -1) + 'ing'); }
  else { out.add(x + 'ed'); out.add(x + 'ing'); }
  if (/[^aeiou]y$/.test(x)) { out.add(x.slice(0, -1) + 'ies'); out.add(x.slice(0, -1) + 'ied'); }
  if (/[^aeiou][aeiou][bdgmnprt]$/.test(x) && x.length <= 5) { const d = x + x.slice(-1); out.add(d + 'ed'); out.add(d + 'ing'); }
  return out;
}
// состояние слова в книге: пора повторить важнее, чем «учу», «учу» важнее, чем «выучено»
const UL_RANK = { 'lr-due': 3, 'lr-saved': 2, 'lr-known': 1 };
// новое слово (ещё ни разу не повторяли) — «учу», а не «пора повторить»
function ulState(w) { return isDue(w) && (w.seen || w.missed) ? 'lr-due' : (w.box || 0) >= INTERVALS.length ? 'lr-known' : 'lr-saved'; }
const apos = s => s.replace(/’/g, "'"); // в книгах апостроф бывает и прямой, и типографский
function ulIndex() {
  const single = new Map(), phrases = new Map();
  const put = (m, k, st) => { if (!m.has(k) || UL_RANK[st] > UL_RANK[m.get(k)]) m.set(k, st); };
  for (const w of words) {
    const st = ulState(w);
    for (const raw of [w.w, w.base]) {
      const x = apos(norm(raw).toLowerCase()); if (x.length < 2 || x.length > 60) continue;
      // фразы и слова с апострофом или дефисом (don't, well-known) — через регулярное выражение
      if (!/^[a-zÀ-ÿ]+$/.test(x)) put(phrases, x, st); else wordForms(x).forEach(f => put(single, f, st));
    }
  }
  return { single, phrases };
}
function underlineSaved(contents) {
  if (!contents || !rendition) return;
  const mine = ulAdded.get(contents.document) || new Set(); ulAdded.set(contents.document, mine);
  // главы, которых уже нет: epub.js хранит их подчёркивания и вернёт при повторном показе — убираем совсем
  for (const [d, set] of ulAdded) if (d !== contents.document && !d.defaultView) { set.forEach(cfi => { try { rendition.annotations.remove(cfi, 'underline'); } catch (e) {} }); ulAdded.delete(d); }
  mine.forEach(cfi => { try { rendition.annotations.remove(cfi, 'underline'); } catch (e) {} }); mine.clear();
  if (S.ul === false || !words.length) return;
  const { single, phrases } = ulIndex();
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+').replace(/'/g, "['’]");
  const reP = phrases.size ? new RegExp('(^|[^A-Za-zÀ-ÿ])(' + [...phrases.keys()].sort((a, b) => b.length - a.length).map(esc).join('|') + ')(?![A-Za-zÀ-ÿ])', 'gi') : null;
  const reW = /[A-Za-zÀ-ÿ]+/g;
  const doc = contents.document, walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT); let n, count = 0;
  const mark = (node, a, b, st) => { const r = doc.createRange(); r.setStart(node, a); r.setEnd(node, b); try { const cfi = contents.cfiFromRange(r); rendition.annotations.underline(cfi, {}, null, st, { 'stroke-opacity': '1', 'mix-blend-mode': 'normal' }); mine.add(cfi); count++; } catch (e) {} };
  while ((n = walker.nextNode()) && count < 400) {
    const taken = []; let m;
    if (reP) { reP.lastIndex = 0; while ((m = reP.exec(n.data)) && count < 400) { const a = m.index + m[1].length, b = a + m[2].length; taken.push([a, b]); mark(n, a, b, phrases.get(apos(norm(m[2]).toLowerCase())) || 'lr-saved'); } }
    reW.lastIndex = 0;
    while ((m = reW.exec(n.data)) && count < 400) {
      const st = single.get(m[0].toLowerCase()); if (!st) continue;
      const a = m.index, b = a + m[0].length; if (taken.some(([x, y]) => a < y && b > x)) continue; // слово уже внутри подчёркнутой фразы
      mark(n, a, b, st);
    }
  }
}

/* --- цитаты и заметки --- */
function addQuoteMark(n) { try { rendition.annotations.highlight(n.cfi, {}, null, 'lr-quote', { fill: THEME[S.theme].quote, 'fill-opacity': '0.5' }); } catch (e) {} }
function addQuote(c, noteText) {
  const ex = notes.find(n => n.bookId === curBook.id && n.cfi === c.cfi);
  if (ex) { if (noteText != null) ex.note = noteText; saveNotes(); toast(noteText != null ? 'Заметка сохранена' : 'Цитата уже сохранена'); return; }
  const text = c.kind === 'word' ? c.sentence : c.sel;
  let cfi = c.cfi;
  // для одного слова сохраняем всё предложение как цитату — проще найти и перечитать
  if (c.kind === 'word') { try { const doc = rendition.getContents()[0]; const blk = phrase && phrase.block; if (blk && doc) { const tn = findTextRange(blk, c.sentence); if (tn) cfi = doc.cfiFromRange(tn); } } catch (e) {} }
  const n = { id: 'n' + uid(), bookId: curBook.id, cfi, text, note: noteText || '', chapter: c.chapter, pct: curBook.pct || 0, t: Date.now() };
  notes.unshift(n); saveNotes(); addQuoteMark(n); buzz(10); toast(noteText ? 'Заметка сохранена' : 'Цитата сохранена');
}
function findTextRange(blk, sentence) {
  const doc = blk.ownerDocument, walker = doc.createTreeWalker(blk, NodeFilter.SHOW_TEXT); const nodes = []; let n, full = '';
  while ((n = walker.nextNode())) { nodes.push([n, full.length]); full += n.data; }
  const target = sentence.slice(0, 40); const flat = full.replace(/\s+/g, ' ');
  if (flat !== full) return null; // сложный пробельный текст — оставляем исходный диапазон
  const i = full.indexOf(target), j = full.indexOf(sentence.slice(-20), i); if (i < 0 || j < 0) return null;
  const endPos = j + Math.min(20, sentence.length);
  const at = pos => { for (let k = nodes.length - 1; k >= 0; k--) if (nodes[k][1] <= pos) return [nodes[k][0], pos - nodes[k][1]]; return null; };
  const s = at(i), e = at(endPos); if (!s || !e) return null; const r = doc.createRange(); r.setStart(s[0], s[1]); r.setEnd(e[0], Math.min(e[1], e[0].data.length)); return r;
}
function openNote(c) {
  const ta = h('textarea', { class: 'field', rows: '4', placeholder: 'Ваша мысль, перевод, вопрос…', style: 'resize:vertical;min-height:110px' });
  openModal([
    h('h3', null, 'Заметка'),
    h('div', { class: 'qcard' }, h('div', { class: 'q', lang: 'en', text: c.kind === 'word' ? c.sentence : c.sel })),
    h('label', { class: 'vh', for: 'noteTa' }, 'Текст заметки'), Object.assign(ta, { id: 'noteTa' }),
    h('div', { style: 'display:flex;gap:8px' }, h('button', { class: 'btn', style: 'flex:1', onclick: closeModal }, 'Отмена'), h('button', { class: 'btn primary', style: 'flex:1', onclick: () => { addQuote(c, norm(ta.value)); closeModal(); } }, 'Сохранить'))
  ]);
  setTimeout(() => ta.focus(), 250);
}

/* --- закладки --- */
const CFIc = () => new ePub.CFI();
function markHere() { if (!lastLoc || !curBook) return null; const cmp = CFIc(); return marks.find(m => m.bookId === curBook.id && cmp.compare(m.cfi, lastLoc.start.cfi) >= 0 && cmp.compare(m.cfi, lastLoc.end.cfi) <= 0); }
function updMarkBtn() { const on = !!markHere(); const b = $('#rMark'); b.setAttribute('aria-pressed', String(on)); b.querySelector('svg').style.fill = on ? 'currentColor' : 'none'; b.style.color = on ? 'var(--accent)' : ''; }
$('#rMark').onclick = async () => {
  if (!lastLoc) return; const ex = markHere();
  if (ex) { marks = marks.filter(m => m !== ex); saveMarks(); updMarkBtn(); toast('Закладка убрана'); return; }
  let excerpt = ''; try { const r = await book.getRange(lastLoc.start.cfi); const blk = blockOf(r.startContainer); excerpt = norm((blk || r.startContainer).textContent).slice(0, 120); } catch (e) {}
  marks.unshift({ id: 'm' + uid(), bookId: curBook.id, cfi: lastLoc.start.cfi, excerpt, chapter: curChapter, pct: curBook.pct || 0, t: Date.now() }); saveMarks(); updMarkBtn(); buzz(10); toast('Закладка добавлена');
};

/* --- модальная шторка --- */
const modal = $('#modal'), scrim = $('#scrim');
function openModal(kids, opts = {}) { modalOnClose = opts.onClose || null; $('#modalBody').replaceChildren(...kids); modal.classList.toggle('tall', !!opts.tall); scrim.classList.toggle('clear', !!opts.clear); modal.classList.add('open'); scrim.classList.add('on'); modal.setAttribute('aria-hidden', 'false'); }
let modalOnClose = null; // закрыли шторку (кнопкой, касанием мимо, жестом) — сказать тому, кто её открыл
function closeModal() { const f = modalOnClose; modalOnClose = null; if (f) f(); modal.classList.remove('open'); scrim.classList.remove('on'); modal.setAttribute('aria-hidden', 'true'); }
scrim.onclick = closeModal;
(() => { let y0 = null; const g = modal.querySelector('.grab'); g.addEventListener('pointerdown', e => { y0 = e.clientY; g.setPointerCapture(e.pointerId); }); g.addEventListener('pointerup', e => { if (y0 != null && e.clientY - y0 > 40) closeModal(); y0 = null; }); })();

/* Aa */
function seg(opts, val, fn, label) { return h('div', { class: 'seg', role: 'radiogroup', 'aria-label': label }, opts.map(([v, t]) => h('button', { role: 'radio', 'aria-checked': String(v === val), onclick: () => fn(v) }, t))); }
function renderAa() {
  const T = { paper: ['Бумага', '#FBF8F1', '#2A2620'], sepia: ['Сепия', '#F1E4C8', '#3B2F1E'], night: ['Ночь', '#1E1D1A', '#D9D4C7'] };
  const upd = () => { saveS(); applyReader(); renderAa(); setTimeout(() => { try { rendition.getContents().forEach(c => underlineSaved(c)); } catch (e) {} }, 400); };
  $('#modalBody').replaceChildren(
    h('h3', null, 'Шрифт и вид'),
    h('div', { class: 'fonts', role: 'radiogroup', 'aria-label': 'Шрифт' }, FONTS.map(f => h('button', { role: 'radio', 'aria-checked': String(S.font === f.id), onclick: () => { S.font = f.id; upd(); } }, h('b', { style: `font-family:${f.css}` }, 'Aa'), h('small', null, f.name)))),
    h('div', { class: 'aa-row' }, h('span', null, 'Размер'),
      h('button', { class: 'btn', style: 'width:52px;padding:0', 'aria-label': 'Меньше', onclick: () => { S.size = Math.max(14, S.size - 1); upd(); } }, 'A−'),
      h('b', { style: 'flex:1;text-align:center;font-size:16px', text: S.size }),
      h('button', { class: 'btn', style: 'width:52px;padding:0;font-size:19px', 'aria-label': 'Больше', onclick: () => { S.size = Math.min(30, S.size + 1); upd(); } }, 'A+')),
    h('div', { class: 'aa-row' }, h('span', null, 'Чтение'), seg([['paged', 'Страницы'], ['scroll', 'Прокрутка']], S.flow || 'paged', v => { if ((S.flow || 'paged') === v) return; S.flow = v; saveS(); closeModal(); if (curBook) openBook(curBook, lastLoc && lastLoc.start && lastLoc.start.cfi); }, 'Режим чтения')),
    h('div', { class: 'aa-row' }, h('span', null, 'Интервал'), seg([['s', 'Плотно'], ['m', 'Обычно'], ['l', 'Свободно']], S.lh, v => { S.lh = v; upd(); }, 'Интервал')),
    h('div', { class: 'aa-row' }, h('span', null, 'Поля'), seg([['s', 'Узкие'], ['m', 'Средние'], ['l', 'Широкие']], S.margin, v => { S.margin = v; upd(); }, 'Поля')),
    h('div', { class: 'aa-row' }, h('span', null, 'Слова главы'), seg([['on', 'Показывать'], ['off', 'Нет']], S.chw === false ? 'off' : 'on', v => { S.chw = v === 'on'; if (!S.chw) hideChw(); upd(); }, 'Новые слова главы')),
    h('div', { class: 'aa-row' }, h('span', null, 'Словарь'), seg([['on', 'Подчёркивать'], ['off', 'Нет']], S.ul === false ? 'off' : 'on', v => { S.ul = v === 'on'; upd(); }, 'Слова из словаря')),
    S.ul === false ? null : h('p', { class: 'aa-legend' }, h('i', { class: 'lg-saved' }), 'учу', h('i', { class: 'lg-due' }), 'пора повторить', h('i', { class: 'lg-known' }), 'выучено'),
    h('div', { class: 'aa-row' }, h('span', null, 'Тема'), h('div', { class: 'themes', role: 'radiogroup', 'aria-label': 'Тема' }, Object.entries(T).map(([k, [t, bg, fg]]) => h('button', { role: 'radio', 'aria-checked': String(S.theme === k), style: `background:${bg};color:${fg}`, onclick: () => { S.theme = k; S.dayTheme = ''; upd(); } }, t))))
  );
}
$('#rBack2').onclick = () => $('#rBack').click();
$('#aaBtn').onclick = () => { openModal([], { clear: true }); renderAa(); };

/* оглавление / закладки / заметки */
let tocTab = 'toc';
function renderToc() {
  const tabs = h('div', { class: 'seg', role: 'tablist' }, [['toc', 'Главы'], ['marks', 'Закладки'], ['notes', 'Заметки']].map(([v, t]) => h('button', { role: 'tab', 'aria-selected': String(tocTab === v), onclick: () => { tocTab = v; renderToc(); } }, t)));
  const kids = [tabs];
  const go = cfi => { hold = null; closeModal(); toggleChrome(false); rendition.display(cfi); };
  if (tocTab === 'toc') {
    if (!navToc.length) kids.push(h('div', { class: 'empty', text: 'В этой книге нет оглавления' }));
    else kids.push(h('ul', { class: 'tlist' }, navToc.map(t => h('li', null, h('button', { onclick: () => go(t.href), style: `padding-left:${2 + t.depth * 16}px` }, h('span', { class: t.label === curChapter ? 'cur' : '', style: 'flex:1;font-size:16px', text: t.label }), t.label === curChapter ? h('small', { text: 'Вы здесь' }) : null)))));
  } else if (tocTab === 'marks') {
    const ms = marks.filter(m => m.bookId === curBook.id);
    if (!ms.length) kids.push(h('div', { class: 'empty', text: 'Закладок пока нет. Нажмите значок закладки в верхней панели.' }));
    else kids.push(h('ul', { class: 'tlist' }, ms.map(m => h('li', null, h('button', { onclick: () => go(m.cfi) }, ico('mark', 20, 'color:var(--accent)'), h('span', { class: 'sub' }, h('b', { style: 'font-size:15px', text: [m.chapter, Math.round(m.pct * 100) + '%'].filter(Boolean).join(' · ') }), h('span', { class: 'ex', lang: 'en', text: m.excerpt }), h('small', { text: new Date(m.t).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }) })), iconBtn('x', 'Удалить закладку', () => { marks = marks.filter(x => x !== m); saveMarks(); updMarkBtn(); renderToc(); }, 'icobtn', 16))))));
  } else {
    const ns = notes.filter(n => n.bookId === curBook.id);
    if (!ns.length) kids.push(h('div', { class: 'empty', text: 'Коснитесь слова и нажмите «Цитата» или «Заметка».' }));
    else ns.forEach(n => kids.push(h('div', { class: 'qcard' },
      h('div', { class: 'lbl' }, h('span', { text: (n.note ? 'Заметка' : 'Цитата') + (n.chapter ? ' · ' + n.chapter : '') }), iconBtn('x', 'Удалить', () => { notes = notes.filter(x => x !== n); saveNotes(); try { rendition.annotations.remove(n.cfi, 'highlight'); } catch (e) {} renderToc(); }, 'icobtn', 16)),
      h('button', { class: 'q', lang: 'en', onclick: () => go(n.cfi), text: n.text }),
      n.note ? h('div', { style: 'font-size:14px;color:var(--ink2);display:flex;gap:6px' }, ico('note', 16, 'margin-top:2px'), n.note) : null)));
  }
  $('#modalBody').replaceChildren(...kids);
}
$('#rToc').onclick = () => { openModal([], { tall: true }); renderToc(); };

/* поиск */
let searchRun = 0;
$('#rSearch').onclick = () => {
  const inp = h('input', { class: 'field', type: 'search', placeholder: 'Слово или фраза', 'aria-label': 'Поиск по книге', enterkeyhint: 'search' });
  const out = h('div'); const status = h('div', { class: 'muted', style: 'font-size:13px' });
  const run = async () => {
    const q = norm(inp.value); const my = ++searchRun; out.innerHTML = ''; if (q.length < 2) { status.textContent = ''; return; }
    status.replaceChildren(h('span', { class: 'spin' }), '  Ищу…'); let found = 0; const ul = h('ul', { class: 'tlist' }); out.append(ul);
    for (const item of book.spine.spineItems) {
      if (my !== searchRun) return;
      try { await item.load(book.load.bind(book)); const res = item.find(q); item.unload();
        res.slice(0, 40).forEach(r => { if (found >= 150) return; found++; const ex = norm(r.excerpt); const i = ex.toLowerCase().indexOf(q.toLowerCase());
          const sp = h('span', { class: 'ex', lang: 'en' }); if (i >= 0) sp.append(ex.slice(0, i), h('mark', { text: ex.slice(i, i + q.length) }), ex.slice(i + q.length)); else sp.textContent = ex;
          ul.append(h('li', null, h('button', { onclick: () => { hold = null; closeModal(); rendition.display(r.cfi); } }, h('span', { class: 'sub' }, sp)))); });
      } catch (e) {}
      status.textContent = found ? 'Найдено: ' + found + '…' : 'Ищу…';
    }
    if (my === searchRun) status.textContent = found ? 'Найдено: ' + found : 'Ничего не найдено';
  };
  let t; inp.addEventListener('input', () => { clearTimeout(t); t = setTimeout(run, 350); });
  openModal([h('h3', null, 'Поиск по книге'), inp, status, out], { tall: true });
  setTimeout(() => inp.focus(), 250);
};

/* клавиатура (компьютер) */
function keyNav(e) {
  if (current !== 'Reader' || /INPUT|TEXTAREA|SELECT/.test(e.target instanceof Element ? e.target.tagName : '')) return;
  if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') next();
  else if (e.key === 'ArrowLeft' || e.key === 'PageUp') prev();
  else if (e.key === 'Escape') { if (modal.classList.contains('open')) closeModal(); else closeSheet(); }
  else if ((e.key === 's' || e.key === 'ы') && curCtx && isSheetOpen()) { const r = cache[cacheKey(curCtx)]; if (r) toggleSave(curCtx, r); }
  else if ((e.key === 'p' || e.key === 'з') && curCtx && isSheetOpen()) speak(curCtx.sel);
}
document.addEventListener('keyup', keyNav);

/* ================= старт ================= */
applyTheme();
if ('serviceWorker' in navigator && /^https:|^http:\/\/localhost/.test(location.href)) navigator.serviceWorker.register('sw.js').catch(() => {});
try { speechSynthesis.getVoices(); } catch (e) {}
function nextAfterLogin() {
  if (!S.level) { lvlReturn = 'Key'; renderLevels(); show('Level'); }
  else if (!getKey() && !LS.get('lr_skipkey', false)) openKey('Lib');
  else show('Lib');
}
const setK4 = v => { keyLast4 = v; LS.set('lr_k4', v); }; // последние 4 знака ключа: помним, чтобы стартовать без ожидания сервера
// после фоновой загрузки с сервера — обновить то, что на экране
function afterPull() {
  updBadge();
  if (current === 'Lib') renderLib(); else if (current === 'Words') renderWords();
  if (current !== 'Reader') applyTheme();
  refreshUl();
}
// состояние слов могло измениться (повторение, другое устройство) — перерисовать подчёркивания в открытой книге
function refreshUl() { try { if (rendition) rendition.getContents().forEach(c => underlineSaved(c)); } catch (e) {} }
async function afterLogin() {
  if (!user || loggedFor === user.id) return; loggedFor = user.id;
  const prev = LS.get('lr_uid', '');
  if (prev !== user.id) {
    if (prev) { // другой аккаунт на этом устройстве — начинаем с чистого листа
      books = []; words = []; notes = []; marks = []; days = []; S = Object.assign({}, DEF); queue = {};
      for (const k of ['lr_books', 'lr_words', 'lr_notes', 'lr_marks', 'lr_days', 'lr_s', 'lr_queue', 'lr_skipkey', 'lr_syncok', 'lr_k4']) localStorage.removeItem(k);
      keyLast4 = '';
    }
    snap = EMPTY_SNAP(); LS.set('lr_uid', user.id); localStorage.removeItem('lr_pulled'); srvAt = {}; localStorage.removeItem('lr_seen');
    diffAll(); // книги и слова из локального режима переезжают в аккаунт
    if (!S.level) { delete queue['set|S']; snap.set = {}; } // пустые настройки нового устройства не должны затирать серверные
    LS.set('lr_queue', queue); LS.set('lr_snap', snap);
  }
  // на этом устройстве с сервера ещё ничего не брали — ждём его; иначе сразу показываем сохранённое, а свежее подтянется следом
  const first = !LS.get('lr_pulled', null);
  if (!keyLast4) keyLast4 = LS.get('lr_k4', '');
  const keyNow = withTimeout(sb.rpc('get_key_status'), 8000).then(r => { if (!r.error) setK4((r.data && r.data[0] && r.data[0].last4) || ''); }).catch(() => {});
  const raw = pull();
  raw.then(() => { lastPull = Date.now(); if (!first) afterPull(); }).catch(() => {});
  const pulling = withTimeout(raw, 8000).catch(e => { if (isNetErr(e)) setOffline(true); });
  if (first) { show('Lib'); $('#bookList').replaceChildren(h('li', { class: 'empty', style: 'display:block;border:0' }, h('span', { class: 'spin' }), '  Загружаю библиотеку…')); await pulling; }
  if (first || !keyLast4) await keyNow;
  applyTheme(); ensureUploads();
  nextAfterLogin();
}
$('#btnGoogle').onclick = async () => {
  $('#loginMsg').innerHTML = '';
  const r = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname, queryParams: { prompt: 'select_account' } } });
  if (r.error) $('#loginMsg').replaceChildren(h('div', { class: 'err', text: r.error.message }));
};
function withTimeout(p, ms) { return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]); }
// запуск без сети: работаем с тем, что на устройстве, под прежним аккаунтом; настоящий вход — когда связь вернётся
function offlineStart() {
  user = { id: LS.get('lr_uid', '') }; loggedFor = user.id;
  applyTheme(); sync.offline = false; setOffline(true); show('Lib');
}
// связь вернулась после запуска без сети: берём настоящую сессию
let upgrading = false;
async function upgradeSession() {
  if (!CLOUD || !user || user.email || upgrading) return;
  upgrading = true;
  try {
    const r = await withTimeout(sb.auth.getSession(), 8000);
    const ses = r.data.session;
    if (ses && ses.user.id === user.id) {
      user = ses.user; loggedFor = user.id; updNet(); ensureUploads(); flush(); resync(true);
      try { const k = await withTimeout(sb.rpc('get_key_status'), 8000); if (!k.error) setK4((k.data && k.data[0] && k.data[0].last4) || ''); } catch (e) {}
    } else if (!ses && !r.error) { user = null; loggedFor = ''; show('Login'); } // вход истёк: войти заново (неотправленное ждёт на устройстве)
  } catch (e) {} finally { upgrading = false; }
}
async function boot() {
  if (!CLOUD) { nextAfterLogin(); return; }
  sb.auth.onAuthStateChange((ev, sess) => {
    if (ev === 'SIGNED_OUT') { user = null; loggedFor = ''; setK4(''); setOffline(false); show('Login'); return; }
    if (sess && sess.user && user && !user.email && user.id === sess.user.id) { setTimeout(upgradeSession, 0); return; }
    if (sess && sess.user && (!user || user.id !== sess.user.id)) { user = sess.user; setTimeout(afterLogin, 0); }
  });
  let session = null, failed = false;
  try { const r = await withTimeout(sb.auth.getSession(), 7000); session = r.data.session; failed = !!r.error; } catch (e) { failed = true; }
  if (session) { user = session.user; await afterLogin(); return; }
  if ((failed || !navigator.onLine) && LS.get('lr_uid', '')) { offlineStart(); return; } // сервер не отвечает — работаем с тем, что на устройстве
  const qs = new URLSearchParams(location.search + '&' + location.hash.replace(/^#/, ''));
  show('Login');
  if (qs.get('error_description')) $('#loginMsg').replaceChildren(h('div', { class: 'err', text: 'Вход не удался: ' + qs.get('error_description') }));
  if (qs.get('code')) $('#loginMsg').replaceChildren(h('div', { class: 'muted' }, h('span', { class: 'spin' }), '  Входим…'));
}
/* --- вернулись на вкладку: забираем свежее с сервера. Телефон держит сайт в фоне сутками, и без этого показывал бы старое --- */
let lastPull = Date.now(), resyncing = false;
async function resync(force) {
  if (CLOUD && user && !user.email) { upgradeSession(); return; }
  if (!CLOUD || !user || loggedFor !== user.id || resyncing || (!force && Date.now() - lastPull < 15000)) return;
  resyncing = true; saveNow();
  const rd = current === 'Reader' && curBook && rendition ? { id: curBook.id, cfi: curBook.cfi, t: curBook.lastRead || 0, r: rendition } : null;
  try { await withTimeout(pull(), 12000); lastPull = Date.now(); }
  catch (e) { console.warn('resync', e); return; }
  finally { resyncing = false; }
  afterPull();
  // в этой же книге на другом устройстве прочитано дальше — встаём туда
  if (rd && current === 'Reader' && rendition === rd.r) {
    const live = books.find(x => x.id === rd.id);
    if (live && live.cfi && live.cfi !== rd.cfi && (live.lastRead || 0) > rd.t) {
      curBook = live; hold = null;
      try { await rendition.display(live.cfi); toast('Открыл место, где вы остановились на другом устройстве', 3500); } catch (e) {}
    }
  }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') resync(); });
addEventListener('pageshow', e => { if (e.persisted) resync(); });
addEventListener('focus', () => resync());
addEventListener('online', () => resync(true));
addEventListener('offline', () => { if (CLOUD && user) setOffline(true); });
setInterval(() => { if (sync.offline && document.visibilityState === 'visible') resync(true); }, 30000); // без сети: раз в полминуты проверяем, не вернулась ли
const saveNow = () => { if (progT) { clearTimeout(progT); progT = null; saveBooks(); } };
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { saveNow(); flush(); } });
addEventListener('pagehide', saveNow);
boot();
// читалку подгружаем заранее, когда телефон свободен: «Читать» открывает книгу без ожидания
setTimeout(() => { const go = () => loadEpub().catch(() => {}); 'requestIdleCallback' in window ? requestIdleCallback(go, { timeout: 4000 }) : go(); }, 1200);
$('#keySkip').addEventListener('click', () => LS.set('lr_skipkey', true));
window.__lr = { get rendition() { return rendition; }, get book() { return book; }, get S() { return S; }, timings, sync, get queue() { return queue; }, get user() { return user; } };
})();
