// PDF → книга: переделка настоящим pdf.js в браузере и добавление через кнопку «EPUB / PDF».
const { test, expect } = require('@playwright/test');
const { FakeDB, attach } = require('./fake-supabase');
const { sampleBook, sampleScan, sampleSpread } = require('./make-pdf');

// Подменённое распознавание (настоящее — в tests/ocr.spec.js, @slow): страница n → готовые блоки tesseract.js.
// window.__ocr — что запросил сайт; __ocrDelay / __ocrFail задаёт тест.
function fakeTesseract() {
  const line = (text, y, hgt = 60) => {
    let cx = 300; const words = text.split(' ').map(t => { const w = { text: t, confidence: 92, bbox: { x0: cx, y0: y - hgt, x1: cx + t.length * 30, y1: y } }; cx += t.length * 30 + 30; return w; });
    return { text, confidence: 92, words, bbox: { x0: 300, y0: y - hgt, x1: cx, y1: y + 15 }, baseline: { x0: 300, y0: y, x1: cx, y1: y }, rowAttributes: { rowHeight: hgt + 15, descenders: 15 } };
  };
  const PAGES = [
    [line('Chapter One', 500, 120), line('The lighthouse keeper climbed the stairs', 800), line('every evening before the storm came in.', 900), line('He liked the quiet hour at the top.', 1000)],
    [line('The sea was calm and grey that night,', 500), line('and the lamp burned until the morning.', 600)],
  ];
  window.__ocr = { calls: 0, terminated: false };
  window.Tesseract = { createWorker: async (lang, oem, opts) => {
    Object.assign(window.__ocr, { lang, oem, opts: { workerPath: opts.workerPath, corePath: opts.corePath, langPath: opts.langPath } });
    return {
      recognize: async (img, o, out) => {
        const n = window.__ocr.calls++; window.__ocr.out = out;
        if (window.__ocrDelay) await new Promise(r => setTimeout(r, window.__ocrDelay));
        if (window.__ocrFail) throw new Error('ocr failed');
        return { data: { blocks: [{ paragraphs: [{ lines: PAGES[n % PAGES.length] }] }] } };
      },
      terminate: async () => { window.__ocr.terminated = true; },
    };
  } };
}
const SCAN = { name: 'Ann_Smith_-_The_Lighthouse_Keeper.pdf', mimeType: 'application/pdf' };
const libBooks = page => page.evaluate(() => JSON.parse(localStorage.getItem('lr_books') || '[]'));

async function phone(browser, size = { width: 375, height: 553 }, { ocr = false } = {}) {
  const db = new FakeDB();
  const context = await browser.newContext({ viewport: size, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
  await context.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await attach(context, db, { loggedIn: true });
  const uploads = [];
  await context.route(/\/storage\/v1\//, r => { uploads.push(r.request().url()); return r.fulfill({ status: 200, contentType: 'application/json', body: '{"Key":"x"}', headers: { 'access-control-allow-origin': '*' } }); });
  await context.addInitScript(() => { if (localStorage.getItem('__seeded')) return; localStorage.setItem('__seeded', '1'); localStorage.setItem('lr_s', JSON.stringify({ level: 'B1' })); localStorage.setItem('lr_books', '[]'); });
  if (ocr) await context.addInitScript(fakeTesseract);
  const page = await context.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  return { page, errors, uploads };
}

test('PDF переделывается в EPUB: главы, абзацы, без колонтитулов, картинка сжата', async ({ browser }) => {
  const { page, errors } = await phone(browser);
  await page.goto('/');
  const pdf = sampleBook().toString('base64');
  const r = await page.evaluate(async b64 => {
    const add = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.append(s); });
    for (const s of ['lib/jszip.min.js', 'lib/pdf.min.js', 'pdf2epub.js']) await add(s);
    const buf = Uint8Array.from(atob(b64), c => c.charCodeAt(0)).buffer;
    const steps = [];
    const out = await window.LRPdf.convert(buf, 'file-name', p => steps.push(p));
    const zip = await window.JSZip.loadAsync(out.buf);
    const names = Object.keys(zip.files);
    const chapters = [];
    for (const n of names.filter(n => /ch\d+\.xhtml$/.test(n)).sort()) chapters.push(await zip.file(n).async('string'));
    const img = zip.file('OEBPS/img1.jpg'); const bytes = img ? await img.async('uint8array') : null;
    return { title: out.title, steps, names, chapters, img: bytes && { size: bytes.length, jpeg: bytes[0] === 0xff && bytes[1] === 0xd8 }, cover: !!zip.file('OEBPS/cover.jpg') };
  }, pdf);
  expect(r.title).toBe('The Lighthouse Keeper');
  expect(r.steps.at(-1)).toBe(1);
  expect(r.chapters.length).toBe(2); // титул без текста входит в Chapter One, потом Chapter Two
  const [one, two] = r.chapters;
  expect(one).toContain('<h1>The Lighthouse Keeper</h1>');
  expect(one).toContain('<h1>Chapter One</h1>');
  expect(one).toContain('The lighthouse was old'); // «light-» + «house» склеились
  expect(one).not.toMatch(/light- ?house/);
  expect(one).toContain('hot tea and bread before they slept'); // абзац продолжился на следующей странице
  expect(one).toContain('<p>One night a small boat'); // красная строка — новый абзац
  expect(one).toMatch(/In the morning the sea was calm again\.<\/p>\n<figure><img src="img1\.jpg"/);
  expect(two).toContain('<h1>Chapter Two</h1>');
  for (const c of r.chapters) { expect(c).not.toContain('THE LIGHTHOUSE KEEPER'); expect(c).not.toMatch(/<p>\d<\/p>/); }
  expect(r.img).toEqual({ size: expect.any(Number), jpeg: true });
  expect(r.img.size).toBeLessThan(60000);
  expect(r.cover).toBe(true);
  expect(r.names.filter(n => /img\d+\.jpg$/.test(n)), 'подложка во всю страницу не стала картинкой').toEqual(['OEBPS/img1.jpg']);
  expect(errors).toEqual([]);
});

test('разворот: левая страница, потом правая; колонтитулы убраны; подпись к картинке; название из имени файла', async ({ browser }) => {
  const { page, errors } = await phone(browser);
  await page.goto('/');
  const r = await page.evaluate(async b64 => {
    const add = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.append(s); });
    for (const s of ['lib/jszip.min.js', 'lib/pdf.min.js', 'pdf2epub.js']) await add(s);
    const out = await window.LRPdf.convert(Uint8Array.from(atob(b64), c => c.charCodeAt(0)).buffer, 'John_Smith_-_The_Keeper');
    const zip = await window.JSZip.loadAsync(out.buf);
    let html = ''; for (const n of Object.keys(zip.files).filter(n => n.endsWith('.xhtml') && n.includes('/ch')).sort()) html += await zip.file(n).async('string');
    return { title: out.title, author: out.author, text: html };
  }, sampleSpread().toString('base64'));
  expect(r.title).toBe('The Keeper');
  expect(r.author).toBe('John Smith');
  const t = r.text;
  expect(t).toContain('looked at the sea with a calm face. He liked the quiet hours before the storm came in.');
  expect(t.indexOf('storm came in.'), 'левая страница раньше правой').toBeLessThan(t.indexOf('Then a small boat'));
  expect(t).not.toMatch(/and Then a small|liked He ran/); // строки двух страниц не перемешаны
  expect(t).not.toContain('The Keeper</p>'); // колонтитулы «2 The Keeper», «The storm 3»
  expect(t).not.toContain('The storm 3');
  expect(t).toContain('<figcaption>The door of the lighthouse.</figcaption>');
  expect(errors).toEqual([]);
});

test('PDF через кнопку «EPUB / PDF»: книга в библиотеке, в облаке EPUB, открывается в читалке', async ({ browser }, info) => {
  const { page, errors, uploads } = await phone(browser);
  await page.goto('/');
  await expect(page.locator('#sLib')).toHaveClass(/on/);
  await info.attach('библиотека 375×553', { body: await page.screenshot(), contentType: 'image/png' });
  await page.locator('#fileIn').setInputFiles({ name: 'lighthouse.pdf', mimeType: 'application/pdf', buffer: sampleBook() });
  await expect(page.locator('#toast')).toContainText('Добавлено: The Lighthouse Keeper', { timeout: 30000 });
  const books = await page.evaluate(() => JSON.parse(localStorage.getItem('lr_books') || '[]'));
  expect(books.map(b => b.title)).toEqual(['The Lighthouse Keeper']);
  expect(books[0].cover).toMatch(/^data:image\/jpeg/);
  expect(uploads.some(u => /\.epub/.test(u)), 'в облако ушёл EPUB').toBe(true);
  await page.getByText('The Lighthouse Keeper').first().click();
  await expect(page.locator('#sReader')).toHaveClass(/on/);
  await expect(page.locator('#loading')).toBeHidden({ timeout: 30000 });
  await expect(page.frameLocator('#viewer iframe').first().locator('body')).toContainText('Lighthouse', { timeout: 15000 });
  await info.attach('читалка 375×553', { body: await page.screenshot(), contentType: 'image/png' });
  expect(errors).toEqual([]);
});

test('скан без текста, распознавать не стали: понятное сообщение, книга не добавляется', async ({ browser }) => {
  const { page, errors } = await phone(browser, undefined, { ocr: true });
  await page.goto('/');
  await page.locator('#fileIn').setInputFiles({ name: 'scan.pdf', mimeType: 'application/pdf', buffer: sampleScan() });
  await expect(page.locator('#modalBody')).toContainText('Это скан страниц', { timeout: 30000 });
  await page.getByRole('button', { name: 'Не надо' }).click();
  await expect(page.locator('#toast')).toContainText('похоже, это скан', { timeout: 30000 });
  expect(await libBooks(page)).toEqual([]);
  expect(await page.evaluate(() => window.__ocr.calls)).toBe(0);
  expect(errors).toEqual([]);
});

test('скан: распознаётся на устройстве — вопрос, полоса прогресса, готовая книга с главой и текстом', async ({ browser }) => {
  const { page, errors, uploads } = await phone(browser, undefined, { ocr: true });
  await page.goto('/');
  await page.evaluate(() => { window.__ocrDelay = 400; });
  await page.locator('#fileIn').setInputFiles(Object.assign({ buffer: sampleScan() }, SCAN));
  await expect(page.locator('#modalBody')).toContainText('2 стр., около 1 мин', { timeout: 30000 });
  await page.getByRole('button', { name: 'Распознать' }).click();
  await expect(page.locator('#modalBody')).toContainText(/Распознаю страницу [12] из 2/);
  await expect(page.locator('#toast')).toContainText('Добавлено: The Lighthouse Keeper', { timeout: 30000 });
  await expect(page.locator('#modal')).not.toHaveClass(/open/);
  const o = await page.evaluate(() => window.__ocr);
  expect(o.calls).toBe(2);
  expect(o.terminated, 'распознавание освобождает память после книги').toBe(true);
  expect([o.lang, o.oem]).toEqual(['eng', 1]);
  for (const p of Object.values(o.opts)) expect(p, 'файлы распознавания — со своего сайта').toMatch(/^http:\/\/localhost:8765\/lib\/ocr\/?/);
  expect(o.out).toMatchObject({ blocks: true });
  const books = await libBooks(page);
  expect(books.map(b => [b.title, b.author])).toEqual([['The Lighthouse Keeper', 'Ann Smith']]);
  expect(uploads.some(u => /\.epub/.test(u))).toBe(true);
  await page.getByText('The Lighthouse Keeper').first().click();
  await expect(page.locator('#loading')).toBeHidden({ timeout: 30000 });
  const body = page.frameLocator('#viewer iframe').first().locator('body');
  await expect(body).toContainText('The lighthouse keeper climbed the stairs every evening before the storm came in.', { timeout: 15000 });
  await expect(body.locator('h1, h2').first()).toContainText('Chapter One');
  expect(errors).toEqual([]);
});

test('скан: «Отмена» во время распознавания — книга не добавляется, распознавание остановлено', async ({ browser }) => {
  const { page, errors } = await phone(browser, undefined, { ocr: true });
  await page.goto('/');
  await page.evaluate(() => { window.__ocrDelay = 60000; });
  await page.locator('#fileIn').setInputFiles(Object.assign({ buffer: sampleScan() }, SCAN));
  await page.getByRole('button', { name: 'Распознать' }).click({ timeout: 30000 });
  await expect(page.locator('#modalBody')).toContainText('Распознаю страницу 1 из 2');
  await page.getByRole('button', { name: 'Отмена' }).click();
  await expect(page.locator('#toast')).toContainText('Распознавание отменено');
  await expect(page.locator('#modal')).not.toHaveClass(/open/);
  expect(await page.evaluate(() => window.__ocr.terminated)).toBe(true);
  expect(await libBooks(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test('скан: ошибка распознавания — понятное сообщение, шторка закрыта, книга не добавляется', async ({ browser }) => {
  const { page, errors } = await phone(browser, undefined, { ocr: true });
  await page.goto('/');
  await page.evaluate(() => { window.__ocrFail = true; });
  await page.locator('#fileIn').setInputFiles(Object.assign({ buffer: sampleScan() }, SCAN));
  await page.getByRole('button', { name: 'Распознать' }).click({ timeout: 30000 });
  await expect(page.locator('#toast')).toContainText('Не удалось прочитать файл: ocr failed', { timeout: 15000 });
  await expect(page.locator('#modal')).not.toHaveClass(/open/);
  expect(await page.evaluate(() => window.__ocr.terminated)).toBe(true);
  expect(await libBooks(page)).toEqual([]);
  expect(errors).toEqual([]);
});

for (const size of [{ width: 375, height: 553 }, { width: 390, height: 664 }, { width: 430, height: 740 }]) test('скан: вёрстка вопроса и прогресса ' + size.width + '×' + size.height, async ({ browser }, info) => {
  const { page, errors } = await phone(browser, size, { ocr: true });
  await page.goto('/');
  await page.evaluate(() => { window.__ocrDelay = 60000; });
  await page.locator('#fileIn').setInputFiles(Object.assign({ buffer: sampleScan() }, SCAN));
  const yes = page.getByRole('button', { name: 'Распознать' }), no = page.getByRole('button', { name: 'Не надо' });
  await expect(no).toBeVisible({ timeout: 30000 });
  await expect.poll(async () => { const b = await no.boundingBox(); return b.y + b.height; }, { message: 'обе кнопки на экране' }).toBeLessThanOrEqual(size.height);
  await page.waitForTimeout(300);
  await info.attach('вопрос ' + size.width, { body: await page.screenshot(), contentType: 'image/png' });
  await yes.click();
  const cancel = page.getByRole('button', { name: 'Отмена' });
  await expect(page.locator('#modalBody')).toContainText('Распознаю страницу 1 из 2');
  await expect.poll(async () => { const b = await cancel.boundingBox(); return b.y + b.height; }, { message: '«Отмена» на экране' }).toBeLessThanOrEqual(size.height);
  await page.waitForTimeout(300);
  await info.attach('прогресс ' + size.width, { body: await page.screenshot(), contentType: 'image/png' });
  await cancel.click();
  expect(errors).toEqual([]);
});

test('повреждённый PDF: понятное сообщение, книга не добавляется', async ({ browser }) => {
  const { page, errors } = await phone(browser);
  await page.goto('/');
  await page.locator('#fileIn').setInputFiles({ name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 not really') });
  await expect(page.locator('#toast')).toContainText('Не удалось прочитать файл', { timeout: 30000 });
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lr_books') || '[]'))).toEqual([]);
  expect(errors).toEqual([]);
});
