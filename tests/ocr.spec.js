// @slow: настоящее распознавание скана (tesseract.js из lib/ocr/) — то, чего подменённое не покажет:
// файлы библиотеки грузятся со своего сайта, словарь читается, разметка блоков такая, как ждёт ocrItems.
// Запуск: npm run test:slow (в обычный npm test не входит).
const { test, expect } = require('@playwright/test');
const { FakeDB, attach } = require('./fake-supabase');
const { makePdf } = require('./make-pdf');

const TEXT = [
  ['Chapter One', 56],
  ['The lighthouse keeper climbed the narrow', 30],
  ['stairs every evening before the storm came', 30],
  ['in. He liked the quiet hour at the top of', 30],
  ['the tower, when the sea was calm and grey.', 30],
];

test('@slow скан с настоящим распознаванием: файлы со своего сайта, текст и глава в книге', async ({ browser }) => {
  test.setTimeout(180000);
  const context = await browser.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
  await context.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await attach(context, new FakeDB(), { loggedIn: true });
  await context.route(/\/storage\/v1\//, r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"Key":"x"}', headers: { 'access-control-allow-origin': '*' } }));
  // библиотека по умолчанию тянет ядро и словарь с CDN — у нас всё должно идти со своего сайта
  const cdn = []; context.on('request', r => { if (/jsdelivr|unpkg|tessdata|projectnaptha|tesseract/i.test(r.url()) && !/^http:\/\/localhost:8765\//.test(r.url())) cdn.push(r.url()); });
  const own = []; context.on('request', r => { if (/\/lib\/ocr\//.test(r.url())) own.push(r.url().replace(/^.*\/lib\/ocr\//, '')); });
  await context.addInitScript(() => { if (localStorage.getItem('__seeded')) return; localStorage.setItem('__seeded', '1'); localStorage.setItem('lr_s', JSON.stringify({ level: 'B1' })); localStorage.setItem('lr_books', '[]'); });
  const page = await context.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto('/');
  // «скан»: страница A4 при 150 точках на дюйм, текст нарисован картинкой
  const W = 1240, H = 1754;
  const rgb = await page.evaluate(({ W, H, TEXT }) => {
    const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.fillStyle = '#111';
    let y = 260; for (const [t, size] of TEXT) { x.font = size + 'px Georgia, serif'; x.fillText(t, size > 40 ? 420 : 160, y); y += size > 40 ? 140 : 52; }
    const d = x.getImageData(0, 0, W, H).data, out = new Uint8Array(W * H * 3);
    for (let i = 0, j = 0; i < d.length; i += 4) { out[j++] = d[i]; out[j++] = d[i + 1]; out[j++] = d[i + 2]; }
    let s = ''; for (let i = 0; i < out.length; i += 0x8000) s += String.fromCharCode.apply(null, out.subarray(i, i + 0x8000)); return btoa(s);
  }, { W, H, TEXT });
  const pdf = makePdf([{ images: [{ x: 0, y: 0, w: 595, h: 842, iw: W, ih: H, px: Buffer.from(rgb, 'base64') }] }]);
  await page.locator('#fileIn').setInputFiles({ name: 'Ann_Smith_-_The_Lighthouse_Keeper.pdf', mimeType: 'application/pdf', buffer: pdf });
  await page.getByRole('button', { name: 'Распознать' }).click({ timeout: 30000 });
  const t0 = Date.now();
  await expect(page.locator('#toast')).toContainText('Добавлено: The Lighthouse Keeper', { timeout: 150000 });
  console.log('распознавание 1 страницы, с:', ((Date.now() - t0) / 1000).toFixed(1));
  await page.getByText('The Lighthouse Keeper').first().click();
  await expect(page.locator('#loading')).toBeHidden({ timeout: 30000 });
  const body = page.frameLocator('#viewer iframe').first().locator('body');
  await expect(body.locator('h1, h2').first()).toContainText('Chapter One', { timeout: 15000 });
  const text = (await body.textContent()).replace(/\s+/g, ' ');
  // строки склеены в один абзац; отдельные ошибки распознавания допустимы, но не здесь — текст чёткий
  expect(text).toContain('The lighthouse keeper climbed the narrow stairs every evening before the storm came in.');
  expect(text).toContain('when the sea was calm and grey.');
  expect(cdn, 'ничего не грузится с чужих сайтов').toEqual([]);
  expect(own).toEqual(expect.arrayContaining(['tesseract.min.js', 'eng.traineddata.gz']));
  expect(errors).toEqual([]);
});
