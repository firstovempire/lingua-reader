// PDF → книга: переделка настоящим pdf.js в браузере и добавление через кнопку «EPUB / PDF».
const { test, expect } = require('@playwright/test');
const { FakeDB, attach } = require('./fake-supabase');
const { sampleBook, sampleScan, sampleSpread } = require('./make-pdf');

async function phone(browser, size = { width: 375, height: 553 }) {
  const db = new FakeDB();
  const context = await browser.newContext({ viewport: size, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
  await context.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await attach(context, db, { loggedIn: true });
  const uploads = [];
  await context.route(/\/storage\/v1\//, r => { uploads.push(r.request().url()); return r.fulfill({ status: 200, contentType: 'application/json', body: '{"Key":"x"}', headers: { 'access-control-allow-origin': '*' } }); });
  await context.addInitScript(() => { if (localStorage.getItem('__seeded')) return; localStorage.setItem('__seeded', '1'); localStorage.setItem('lr_s', JSON.stringify({ level: 'B1' })); localStorage.setItem('lr_books', '[]'); });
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

test('скан без текста: понятное сообщение, книга не добавляется', async ({ browser }) => {
  const { page, errors } = await phone(browser);
  await page.goto('/');
  await page.locator('#fileIn').setInputFiles({ name: 'scan.pdf', mimeType: 'application/pdf', buffer: sampleScan() });
  await expect(page.locator('#toast')).toContainText('похоже, это скан', { timeout: 30000 });
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lr_books') || '[]'))).toEqual([]);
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
