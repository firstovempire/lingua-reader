// Новые слова главы: плашка в начале главы, шторка со словами, «Знаю» / «В словарь».
// Перевод подменён: настоящих запросов к Gemini нет.
const { test, expect } = require('@playwright/test');
const { FakeDB, attach } = require('./fake-supabase');

const SIZES = [{ width: 375, height: 553 }, { width: 390, height: 664 }, { width: 430, height: 740 }];
const T0 = Date.UTC(2026, 10, 20);
const BOOK = { id: 'cat-jane-austen_pride-and-prejudice', cat: 'jane-austen_pride-and-prejudice', title: 'Pride and Prejudice', author: 'Jane Austen', added: T0, pct: 0, lastRead: T0 + 1, up: true };

// ответ Gemini в виде потока, как у сервера: отбрасывает первого кандидата (как «слишком лёгкое»),
// добавляет слово не из списка и дубль — сайт не должен их показать; остальным — «перевод-слово»
const cands = prompt => [...prompt.matchAll(/^\d+\. (\S+) — sentence:/gm)].map(m => m[1]);
function sse(prompt, { none = false } = {}) {
  const ws = none ? [] : cands(prompt).slice(1);
  const out = ws.length ? [ws[0], 'zzbogus', ws[0], ...ws.slice(1)] : []; // чужое слово и дубль — в начале, до предела в 8 слов
  const text = JSON.stringify({ words: out.map(w => ({ w, tr: 'перевод-' + w, tc: 'ipa' })) });
  return 'data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] }) + '\n\n';
}

async function reader(browser, { size = SIZES[1], s = {}, fail = false, none = false, seed = {}, db = new FakeDB() } = {}) {
  const context = await browser.newContext({ viewport: size, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
  await context.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await attach(context, db, { loggedIn: true });
  const calls = [];
  await context.route(/\/functions\/v1\/translate/, async r => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } });
    const prompt = JSON.parse(r.request().postData() || '{}').prompt || ''; calls.push(prompt);
    if (fail) return r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"message":"down"}}', headers: { 'access-control-allow-origin': '*' } });
    return r.fulfill({ status: 200, contentType: 'text/event-stream', body: sse(prompt, { none }), headers: { 'access-control-allow-origin': '*' } });
  });
  const all = Object.assign({ lr_s: Object.assign({ level: 'B1' }, s), lr_books: [BOOK], lr_words: [], lr_tried: true, lr_themeask: Date.now() }, seed);
  await context.addInitScript(all => { if (localStorage.getItem('__seeded')) return; localStorage.setItem('__seeded', '1'); for (const [k, v] of Object.entries(all)) localStorage.setItem(k, JSON.stringify(v)); }, all);
  const page = await context.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto('/');
  await page.locator('#contBox button', { hasText: 'Читать' }).click();
  await expect(page.locator('#loading')).toBeHidden({ timeout: 30000 });
  return { page, errors, calls, context };
}
const go = (page, href) => page.evaluate(h => window.__lr.rendition.display(h), href);
const ls = (page, k) => page.evaluate(k => JSON.parse(localStorage.getItem(k) || 'null'), k);
const pill = page => page.locator('#chWords');
const sheetWords = async page => {
  await expect(pill(page)).toHaveClass(/on/, { timeout: 15000 });
  await pill(page).click();
  await expect(page.locator('#modalBody .cw-it').first().locator('.cw-tr')).toContainText('перевод-');
  return page.locator('#modalBody .cw-it .cw-w b').allTextContents();
};
const knowRow = async (page, i) => {
  const row = page.locator('#modalBody .cw-it').nth(i);
  const w = await row.locator('.cw-w b').textContent();
  await row.getByRole('button', { name: 'Знаю' }).click();
  return page.evaluate(w => window.LRWords.stem(w.toLowerCase()), w);
};

test('в начале главы плашка, в шторке слова, отобранные Gemini; «В словарь», «Знаю», «Добавить все»', async ({ browser }, info) => {
  const { page, errors, calls } = await reader(browser);
  await go(page, 'text/chapter-1.xhtml');
  await expect(pill(page)).toHaveClass(/on/, { timeout: 15000 });
  await expect(pill(page)).toHaveText('Слова главы'); // сколько слов, станет известно после отбора
  await pill(page).click();
  const items = page.locator('#modalBody .cw-it');
  await expect(items.first().locator('.cw-tr')).toContainText('перевод-');
  // в шторке ровно то, что вернул Gemini, из кандидатов: без отброшенного первого, без чужого слова и дубля
  const sent = cands(calls[0]), names = await items.locator('.cw-w b').allTextContents();
  expect(sent.length).toBeGreaterThan(8); expect(sent.length).toBeLessThanOrEqual(20);
  expect(names).toEqual(sent.slice(1, 9));
  const n = names.length;
  const first = await items.first().locator('.cw-w b').textContent();
  expect(await items.first().locator('.cw-s').textContent()).toMatch(new RegExp(first, 'i')); // предложение из главы
  await info.attach('шторка', { body: await page.screenshot(), contentType: 'image/png' });
  // «В словарь»: слово с переводом и предложением — годится и для карточки «Пропуск»
  await items.first().getByRole('button', { name: 'В словарь' }).click();
  await expect(items.first()).toContainText('В словаре');
  let ws = await ls(page, 'lr_words');
  expect(ws).toHaveLength(1);
  expect(ws[0]).toMatchObject({ w: first, tr: 'перевод-' + first, bookId: BOOK.id, box: 0 });
  expect(ws[0].s.toLowerCase()).toContain(first.toLowerCase());
  // «Знаю»: слово больше не предлагается
  const second = await items.nth(1).locator('.cw-w b').textContent();
  await items.nth(1).getByRole('button', { name: 'Знаю' }).click();
  await expect(items.nth(1)).toHaveClass(/done/);
  expect(await page.evaluate(() => window.__lr.S.known.length)).toBe(1);
  // «Добавить все» — остальные
  if (n > 2) {
    await page.getByRole('button', { name: 'Добавить все · ' + (n - 2) }).click();
    ws = await ls(page, 'lr_words');
    expect(ws).toHaveLength(n - 1);
    expect(ws.map(w => w.w)).not.toContain(second);
  }
  expect(calls).toHaveLength(1); // один запрос на главу
  await page.getByRole('button', { name: 'Читать' }).click();
  // вернулись в главу: все слова разобраны (словарь, «Знаю», «Добавить все») — звать незачем
  await go(page, 'text/chapter-2.xhtml'); await go(page, 'text/chapter-1.xhtml');
  await page.waitForTimeout(800);
  await expect(pill(page)).not.toHaveClass(/on/);
  expect(calls.length).toBeLessThanOrEqual(2); // глава 1 снова Gemini не спрашивает
  expect(errors).toEqual([]);
});

test('следующая глава: добавленные в словарь слова не предлагаются; плашка уходит, когда листаешь дальше', async ({ browser }) => {
  const { page, errors } = await reader(browser);
  await go(page, 'text/chapter-2.xhtml');
  await expect(pill(page)).toHaveClass(/on/, { timeout: 15000 });
  await pill(page).click();
  const items = page.locator('#modalBody .cw-it');
  await expect(items.first().locator('.cw-tr')).toContainText('перевод-');
  const names = await items.locator('.cw-w b').allTextContents();
  await page.getByRole('button', { name: /Добавить все/ }).click();
  await page.getByRole('button', { name: 'Читать' }).click();
  // в главе 3 этих слов (и их форм) уже нет
  await go(page, 'text/chapter-3.xhtml');
  await expect(pill(page)).toHaveClass(/on/, { timeout: 15000 });
  await pill(page).click();
  const again = await page.locator('#modalBody .cw-it .cw-w b').allTextContents();
  expect(again.filter(w => names.includes(w))).toEqual([]);
  await page.getByRole('button', { name: 'Читать' }).click();
  // глава 4: плашку не трогаем, просто листаем дальше — она уходит
  await go(page, 'text/chapter-4.xhtml');
  await expect(pill(page)).toHaveClass(/on/, { timeout: 15000 });
  await page.evaluate(() => window.__lr.rendition.next());
  await expect(pill(page)).not.toHaveClass(/on/);
  expect(errors).toEqual([]);
});

test('показанные слова не повторяются в следующих главах, даже если их не трогали', async ({ browser }) => {
  const { page, errors, calls } = await reader(browser);
  const seen = [];
  for (const ch of [1, 2, 3]) {
    await go(page, 'text/chapter-' + ch + '.xhtml');
    const names = await sheetWords(page);
    expect(names.filter(w => seen.includes(w)), 'глава ' + ch).toEqual([]);
    // и кандидаты, ушедшие в Gemini, уже без показанных раньше
    expect(cands(calls[calls.length - 1]).filter(w => seen.includes(w)), 'кандидаты главы ' + ch).toEqual([]);
    seen.push(...names);
    await page.getByRole('button', { name: 'Читать' }).click();
  }
  expect(calls).toHaveLength(3);
  expect(errors).toEqual([]);
});

test('вернулись в главу или открыли книгу посреди главы — плашка снова есть, слова те же, без нового запроса', async ({ browser }) => {
  const { page, errors, calls } = await reader(browser);
  await go(page, 'text/chapter-1.xhtml');
  const first = await sheetWords(page);
  // «Знаю» на одном слове — на плашке остальные
  await knowRow(page, 0);
  await page.getByRole('button', { name: 'Читать' }).click();
  await expect(pill(page)).not.toHaveClass(/on/);
  // листаем внутрь главы, уходим в другую и возвращаемся на середину главы 1
  await page.evaluate(() => window.__lr.rendition.next());
  const mid = await page.evaluate(() => window.__lr.rendition.currentLocation().start.cfi);
  await go(page, 'text/chapter-2.xhtml');
  await expect(pill(page)).toHaveClass(/on/, { timeout: 15000 });
  await go(page, mid);
  await expect(pill(page)).toHaveText('Слова главы · ' + (first.length - 1), { timeout: 15000 });
  await pill(page).click();
  await expect(page.locator('#modalBody .cw-it .cw-w b')).toHaveText(first);
  await expect(page.locator('#modalBody .cw-it').first()).toHaveClass(/done/);
  expect(calls).toHaveLength(1);
  await page.getByRole('button', { name: 'Читать' }).click();
  // книгу закрыли и открыли снова — плашка на месте
  await page.evaluate(() => document.querySelector('#rBack').click());
  await page.locator('#contBox button', { hasText: 'Читать' }).click();
  await expect(pill(page)).toHaveText('Слова главы · ' + (first.length - 1), { timeout: 30000 });
  expect(calls).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('Gemini не нашёл слов, которые стоит учить: спокойное сообщение, глава больше не зовёт', async ({ browser }) => {
  const { page, errors, calls } = await reader(browser, { none: true });
  await go(page, 'text/chapter-1.xhtml');
  await expect(pill(page)).toHaveClass(/on/, { timeout: 15000 });
  await pill(page).click();
  await expect(page.locator('#modalBody .cw-none')).toBeVisible();
  await expect(page.locator('#modalBody .cw-it')).toHaveCount(0);
  await expect(page.locator('#modalBody .err')).toHaveCount(0);
  await page.getByRole('button', { name: 'Читать' }).click();
  await go(page, 'text/chapter-2.xhtml'); await go(page, 'text/chapter-1.xhtml');
  await page.waitForTimeout(800);
  await expect(pill(page)).not.toHaveClass(/on/);
  expect(calls.filter(c => c === calls[0])).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('настройка «Слова главы: Нет» — плашки нет', async ({ browser }) => {
  const { page, errors, calls } = await reader(browser, { s: { chw: false } });
  await go(page, 'text/chapter-1.xhtml');
  await page.waitForTimeout(1500);
  await expect(pill(page)).not.toHaveClass(/on/);
  expect(calls).toHaveLength(0);
  expect(errors).toEqual([]);
});

test('Gemini не ответил: понятное сообщение и «Повторить», чтение не ломается', async ({ browser }) => {
  const { page, errors } = await reader(browser, { fail: true });
  await go(page, 'text/chapter-1.xhtml');
  await expect(pill(page)).toHaveClass(/on/, { timeout: 15000 });
  await pill(page).click();
  await expect(page.locator('#modalBody .err')).toContainText('Не удалось подобрать слова');
  await expect(page.getByRole('button', { name: 'Повторить' })).toBeVisible();
  await expect(page.locator('#modalBody .cw-it')).toHaveCount(0);
  await page.getByRole('button', { name: 'Читать' }).click();
  await page.evaluate(() => window.__lr.rendition.next());
  expect(errors).toEqual([]);
});

for (const flow of ['paged', 'scroll']) for (const size of SIZES) test('вёрстка плашки и шторки ' + flow + ' ' + size.width + '×' + size.height, async ({ browser }, info) => {
  const { page, errors } = await reader(browser, { size, s: { flow } });
  await go(page, 'text/chapter-1.xhtml');
  await expect(pill(page)).toHaveClass(/on/, { timeout: 15000 });
  await page.waitForTimeout(300);
  const b = await pill(page).boundingBox();
  // открыто меню — плашка не прячется под нижней панелью
  await page.evaluate(() => document.body.classList.add('chrome')); await page.waitForTimeout(300);
  const up = await pill(page).boundingBox(), bar = await page.locator('#rbottom').boundingBox();
  expect(up.y + up.height, 'плашка над панелью меню').toBeLessThanOrEqual(bar.y);
  await page.evaluate(() => document.body.classList.remove('chrome'));
  expect(b.x).toBeGreaterThanOrEqual(0); expect(b.x + b.width).toBeLessThanOrEqual(size.width);
  expect(b.y + b.height).toBeLessThanOrEqual(size.height);
  await info.attach('плашка ' + flow + ' ' + size.width, { body: await page.screenshot(), contentType: 'image/png' });
  await pill(page).click();
  await expect(page.locator('#modalBody .cw-it').first().locator('.cw-tr')).toContainText('перевод-');
  const over = await page.evaluate(() => { const m = document.querySelector('#modalBody'); return m.scrollWidth > m.clientWidth + 1; });
  expect(over, 'шторка не уезжает вбок').toBe(false);
  // шторка выезжает снизу: меряем, когда доехала
  await expect.poll(async () => { const r = await page.getByRole('button', { name: 'Читать' }).boundingBox(); return r.y + r.height; }, { message: 'кнопка «Читать» видна' }).toBeLessThanOrEqual(size.height);
  await info.attach('шторка ' + flow + ' ' + size.width, { body: await page.screenshot(), contentType: 'image/png' });
  expect(errors).toEqual([]);
});

// «Знаю» на всех устройствах: отметки едут в настройках (S.known) и складываются
const srvKnown = db => (db.get('set', 'S') || {}).known || [];

test('«Знаю» на одном устройстве — на другом это слово не предлагается', async ({ browser }) => {
  const db = new FakeDB();
  const a = await reader(browser, { db });
  await go(a.page, 'text/chapter-1.xhtml');
  const before = await sheetWords(a.page);
  const st = await knowRow(a.page, 0);
  await expect.poll(() => srvKnown(db)).toContain(st);
  const b = await reader(browser, { db });
  await go(b.page, 'text/chapter-1.xhtml');
  const after = await sheetWords(b.page);
  expect(after).not.toContain(before[0]);
  expect(await b.page.evaluate(() => window.__lr.S.known)).toContain(st);
  expect(a.errors.concat(b.errors)).toEqual([]);
});

test('«Знаю» на двух устройствах одновременно (одно без сети) — после синхронизации есть обе отметки', async ({ browser }) => {
  const db = new FakeDB();
  const a = await reader(browser, { db }), b = await reader(browser, { db });
  await go(b.page, 'text/chapter-2.xhtml'); await sheetWords(b.page);
  // сервер общий: связи с ним нет только у этого устройства (книга при этом читается — в тестах нет кэша сайта)
  const cut = r => r.abort('internetdisconnected');
  await b.context.route(/\/rest\/v1\//, cut);
  const sb = await knowRow(b.page, 0); // без связи: копится в очереди
  await go(a.page, 'text/chapter-1.xhtml'); await sheetWords(a.page);
  const sa = await knowRow(a.page, 0);
  await expect.poll(() => srvKnown(db)).toContain(sa);
  expect(srvKnown(db)).not.toContain(sb);
  await b.context.unroute(/\/rest\/v1\//, cut);
  await b.page.evaluate(() => dispatchEvent(new Event('online')));
  await expect.poll(() => srvKnown(db), { timeout: 15000 }).toEqual(expect.arrayContaining([sa, sb]));
  await expect.poll(() => b.page.evaluate(() => window.__lr.S.known)).toEqual(expect.arrayContaining([sa, sb]));
  await a.page.evaluate(() => dispatchEvent(new Event('online')));
  await expect.poll(() => a.page.evaluate(() => window.__lr.S.known)).toEqual(expect.arrayContaining([sa, sb]));
  expect(a.errors.concat(b.errors)).toEqual([]);
});

test('отметки «Знаю», сделанные до синхронизации, уходят на сервер', async ({ browser }) => {
  const db = new FakeDB();
  db.put('set', 'S', { level: 'B1', known: ['velvet'] });
  const a = await reader(browser, { db, seed: { lr_known: ['chandelier', 'mirror'] } });
  await expect.poll(() => srvKnown(db)).toEqual(expect.arrayContaining(['velvet', 'chandelier', 'mirror']));
  expect(await a.page.evaluate(() => localStorage.getItem('lr_known'))).toBeNull();
  expect(a.errors).toEqual([]);
});
