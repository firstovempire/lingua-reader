// Сборка книги из строк PDF без браузера: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const JSZip = require(path.join(__dirname, '..', 'lib', 'jszip.min.js'));
const P = require(path.join(__dirname, '..', 'pdf2epub.js'));

const L = (y, text, { x = 72, size = 11, x2 } = {}) => ({ y, x, x2: x2 != null ? x2 : x + text.length * 5.5, size, text });
const page = (lines, images = []) => ({ h: 842, lines, images });
const texts = blocks => blocks.map(b => b.t + ':' + (b.text || b.id));

test('строки из фрагментов: один y — одна строка, пробел только там, где был промежуток', () => {
  const it = (x, y, str, width) => ({ str, transform: [11, 0, 0, 11, x, 842 - y], width });
  const lines = P.itemsToLines([it(100, 50, 'world', 27), it(72, 50, 'Hello', 25), it(72, 64, 'sec', 16), it(88, 64, 'ond', 17)], 842);
  assert.deepEqual(lines.map(l => l.text), ['Hello world', 'second']);
});

test('строки без текста и запрещённые в XML символы отбрасываются', () => {
  const lines = P.itemsToLines([{ str: '  ', transform: [11, 0, 0, 11, 72, 800], width: 5 }, { str: 'a\u0001b­c', transform: [11, 0, 0, 11, 72, 700], width: 20 }], 842);
  assert.deepEqual(lines.map(l => l.text), ['abc']);
});

test('колонтитулы и номера страниц убираются, текст у края без повторов остаётся', () => {
  const pages = [1, 2, 3, 4].map(n => page([L(30, 'MY BOOK'), L(400, 'Body text number ' + n + '.'), L(820, String(n))]));
  pages[3].lines.push(L(810, 'A unique last line near the bottom.'));
  const out = P.stripRunning(pages).flatMap(p => p.lines.map(l => l.text));
  assert.ok(!out.includes('MY BOOK'));
  assert.ok(!out.some(t => /^\d$/.test(t)));
  assert.equal(out.filter(t => t.startsWith('Body')).length, 4);
  assert.ok(out.includes('A unique last line near the bottom.'));
});

test('повтор на двух страницах из десяти — не колонтитул', () => {
  const pages = Array.from({ length: 10 }, (_, i) => page([L(30, i < 2 ? 'Same heading' : 'Other ' + 'x'.repeat(i)), L(400, 'Body.')]));
  const out = P.stripRunning(pages).flatMap(p => p.lines.map(l => l.text));
  assert.equal(out.filter(t => t === 'Same heading').length, 2);
});

test('абзацы: перенос через дефис склеивается, красная строка и пустая строка начинают новый абзац', () => {
  const b = P.layoutToBlocks([page([
    L(100, 'The keeper climbed the stairs every evening and looked at the', { x2: 520 }),
    L(114, 'sea. The light-', { x2: 520 }),
    L(128, 'house was old.', { x2: 150 }),
    L(142, 'A new paragraph starts with an indent here and goes on', { x: 90, x2: 520 }),
    L(156, 'to the end of the line.', { x2: 200 }),
    L(190, 'After an empty line comes another paragraph.', { x2: 520 }),
  ])]);
  assert.deepEqual(texts(b), [
    'p:The keeper climbed the stairs every evening and looked at the sea. The lighthouse was old.',
    'p:A new paragraph starts with an indent here and goes on to the end of the line.',
    'p:After an empty line comes another paragraph.',
  ]);
});

test('дефис перед заглавной буквой (имя, составное слово) не склеивается', () => {
  const b = P.layoutToBlocks([page([L(100, 'He met Anne-', { x2: 520 }), L(114, 'Marie in town.', { x2: 520 })])]);
  assert.equal(b[0].text, 'He met Anne- Marie in town.');
});

test('абзац продолжается на следующей странице, если страница оборвалась посреди предложения', () => {
  const b = P.layoutToBlocks([
    page([L(700, 'He gave them hot tea and', { x2: 520 })]),
    page([L(80, 'bread before they slept.', { x2: 200 }), L(94, 'Morning came.', { x: 90 })]),
  ]);
  assert.deepEqual(texts(b), ['p:He gave them hot tea and bread before they slept.', 'p:Morning came.']);
});

test('после точки в конце страницы новая страница начинает новый абзац', () => {
  const b = P.layoutToBlocks([page([L(700, 'The end of a thought.', { x2: 520 })]), page([L(80, 'Another thought begins.')])]);
  assert.equal(b.length, 2);
});

test('заголовки: крупный шрифт и «Chapter …», многострочный заголовок склеивается', () => {
  const b = P.layoutToBlocks([page([
    L(80, 'The Long', { size: 22 }), L(104, 'Way Home', { size: 22 }),
    L(160, 'Some text here that is long enough to be the body of the book', { x2: 520 }), L(174, 'and it goes on for one more line.', { x2: 520 }),
    L(230, 'Chapter 2'),
    L(260, 'More body text here.', { x2: 520 }), L(274, 'And here.', { x2: 520 }),
  ])]);
  assert.deepEqual(texts(b), ['h:The Long Way Home', 'p:Some text here that is long enough to be the body of the book and it goes on for one more line.', 'h:Chapter 2', 'p:More body text here. And here.']);
  assert.equal(b[0].lvl, 1);
  assert.equal(b[2].lvl, 2);
});

test('картинка встаёт между абзацами по своему месту на странице', () => {
  const b = P.layoutToBlocks([page([L(100, 'Before the picture.'), L(500, 'After the picture.')], [{ id: 'img1.jpg', y: 200, w: 300, h: 200 }])]);
  assert.deepEqual(texts(b), ['p:Before the picture.', 'img:img1.jpg', 'p:After the picture.']);
});

test('главы режутся по заголовкам первого уровня, второй уровень остаётся внутри', () => {
  const ch = P.blocksToChapters([
    { t: 'h', lvl: 1, text: 'Book' }, { t: 'p', text: 'intro' },
    { t: 'h', lvl: 1, text: 'One' }, { t: 'p', text: 'a' }, { t: 'h', lvl: 2, text: 'Part' }, { t: 'p', text: 'b' },
    { t: 'h', lvl: 1, text: 'Two' }, { t: 'p', text: 'c' },
  ]);
  assert.deepEqual(ch.map(c => c.title), ['Book', 'One', 'Two']);
  assert.equal(ch[1].blocks.length, 4);
});

test('первый уровень — только название книги: главы режутся по второму', () => {
  const ch = P.blocksToChapters([{ t: 'h', lvl: 1, text: 'Book' }, { t: 'p', text: 'x' }, { t: 'h', lvl: 2, text: 'A' }, { t: 'p', text: 'a' }, { t: 'h', lvl: 2, text: 'B' }, { t: 'p', text: 'b' }]);
  assert.deepEqual(ch.map(c => c.title), ['Book', 'A', 'B']);
});

test('глава из одних заголовков присоединяется к следующей, повтор заголовка не дублируется', () => {
  const ch = P.blocksToChapters([
    { t: 'h', lvl: 1, text: 'Title' }, { t: 'h', lvl: 2, text: 'Subtitle' },
    { t: 'h', lvl: 1, text: 'One' }, { t: 'p', text: 'a' },
    { t: 'h', lvl: 1, text: 'Two' }, { t: 'h', lvl: 1, text: 'Two' }, { t: 'p', text: 'b' },
    { t: 'h', lvl: 1, text: 'Three' }, { t: 'p', text: 'c' },
  ]);
  assert.deepEqual(ch.map(c => c.title), ['One', 'Two', 'Three']);
  assert.deepEqual(texts(ch[0].blocks), ['h:Title', 'h:Subtitle', 'h:One', 'p:a']);
  assert.deepEqual(texts(ch[1].blocks), ['h:Two', 'p:b']);
});

// фрагменты строки, как их отдаёт pdf.js: по слову, y снизу
const words = (x, y, text, size = 11, H = 596) => { const out = []; for (const w of text.split(' ')) { out.push({ str: w, transform: [size, 0, 0, size, x, H - y], width: w.length * size * 0.5 }); x += (w.length + 1) * size * 0.5; } return out; };
const column = (x, n, H) => Array.from({ length: n }, (_, i) => words(x, 60 + i * 14, 'some words of the body text here and there ok', 11, H)).flat();

test('разворот: середина между страницами находится даже при узком промежутке', () => {
  const items = column(40, 30, 596).concat(column(352, 30, 596)); // левая кончается на 287, правая с 352
  const g = P.findGutter(items, 842, 596);
  assert.ok(g > 287 && g < 352, 'середина ' + g);
});

test('одна колонка текста — разворота нет', () => {
  const items = Array.from({ length: 30 }, (_, i) => words(40, 60 + i * 14, 'a long line of body text that goes across the whole page from left to right side done now', 11, 842)).flat();
  assert.equal(P.findGutter(items, 595, 842), null);
});

test('альбомный разворот: на правой странице только подпись к картинке — всё равно делится', () => {
  const items = column(40, 30, 596).concat(words(400, 500, 'The famous chandelier broke away', 9));
  const g = P.findGutter(items, 842, 596);
  assert.ok(g > 287 && g < 400, 'середина ' + g);
});

test('книжная страница с короткой заметкой справа — не колонки', () => {
  const items = Array.from({ length: 30 }, (_, i) => words(40, 60 + i * 14, 'some words of the body text', 11, 842)).flat().concat(words(400, 300, 'note', 9, 842));
  assert.equal(P.findGutter(items, 595, 842), null);
});

test('название: служебное поле с именем файла заменяется именем PDF, автор из имени', () => {
  assert.deepEqual(P.pickTitle({ Title: 'Jennifer_Basset-The_Phantom_of_the_Opera_(Oxford.Bookworms.1).djvu', Author: 'Dmitry' }, 'Jennifer_Bassett_-_The_Phantom_of_the_Opera_-_Elementary'), { title: 'The Phantom of the Opera', author: 'Jennifer Bassett' });
  assert.deepEqual(P.pickTitle({ Title: 'Dracula', Author: 'Bram Stoker' }, 'file'), { title: 'Dracula', author: 'Bram Stoker' });
  assert.deepEqual(P.pickTitle({ Title: 'Microsoft Word - draft.docx' }, 'my notes - draft'), { title: 'my notes - draft', author: '' });
  assert.deepEqual(P.pickTitle({}, ''), { title: 'Без названия', author: '' });
});

test('переносы: слово по слогам склеивается, составное слово сохраняет дефис', () => {
  const b = P.layoutToBlocks([page([
    L(100, 'It cost forty-', { x2: 520 }), L(114, 'seven million. He did not remem-', { x2: 520 }), L(128, 'ber it. A dressing-', { x2: 520 }),
    L(142, 'room is here. Forty people and seven cats in a dressing room. The light-', { x2: 520 }), L(156, 'house and the lighthouse.', { x2: 200 }),
  ])]);
  assert.equal(b[0].text, 'It cost forty-seven million. He did not remember it. A dressing-room is here. Forty people and seven cats in a dressing room. The lighthouse and the lighthouse.');
});

test('картинка посреди предложения встаёт после абзаца, мелкая строка под ней — подпись', () => {
  const b = P.layoutToBlocks([page([
    L(100, 'The pictures moved and danced. Soon', { x2: 520 }),
    L(420, 'The pictures danced in front of their eyes.', { size: 9 }),
    L(450, 'he could not move or speak.', { x2: 200 }),
    L(464, 'Next paragraph.', { x: 90 }),
  ], [{ id: 'img1.jpg', y: 120, w: 300, h: 280 }])]);
  assert.deepEqual(texts(b), ['p:The pictures moved and danced. Soon he could not move or speak.', 'img:img1.jpg', 'p:Next paragraph.']);
  assert.equal(b[1].cap, 'The pictures danced in front of their eyes.');
});

test('подпись не забирает колонтитул следующей страницы', () => {
  const b = P.layoutToBlocks([
    page([L(100, 'Text before.', { x2: 200 })], [{ id: 'img1.jpg', y: 200, w: 300, h: 280 }]),
    page([L(30, 'Small header text', { size: 9 }), L(100, 'Body on the next page.')]),
  ]);
  assert.equal(b[1].cap, undefined);
});

test('реплики подряд с красной строки — разные абзацы, даже если строка длинная', () => {
  const b = P.layoutToBlocks([page([
    L(100, 'Some body text that runs along the full line width here', { x2: 520 }),
    L(114, 'and ends here.', { x2: 150 }),
    L(128, "'There's only one door into this room,' Raoul began.", { x: 85, x2: 515 }),
    L(142, "'Wait,' the Persian said. He put his hands on the mirror,", { x: 85, x2: 520 }),
    L(156, 'first here, then there.', { x2: 200 }),
  ])]);
  assert.equal(b.length, 3);
});

test('колонтитул с номером страницы убирается, даже если встречается всего на двух страницах', () => {
  const pg = n => page([L(30, n % 2 ? 'The house on the lake ' + n : n + ' The Phantom of the Opera', { size: 9 }), L(80, 'Body text ' + n + '.')]);
  const out = P.stripRunning([pg(32), pg(33)]).flatMap(p => p.lines.map(l => l.text));
  assert.deepEqual(out, ['Body text 32.', 'Body text 33.']);
});

test('строка с числом вверху, сразу над текстом, — не колонтитул', () => {
  const out = P.stripRunning([page([L(30, '2,500 doors are in the building and 12'), L(44, 'more are closed.')])]).flatMap(p => p.lines.map(l => l.text));
  assert.equal(out.length, 2);
});

test('номер главы над заголовком входит в заголовок, абзац-повтор заголовка убирается', () => {
  const b = P.layoutToBlocks([page([
    L(100, '9'), L(130, 'The house on the lake', { size: 14 }), L(170, 'When the lights came on, Raoul ran.', { x2: 200 }),
    L(300, 'The house on the lake'), L(330, 'They went down.', { x: 90 }),
  ])]);
  assert.deepEqual(texts(b), ['h:9. The house on the lake', 'p:When the lights came on, Raoul ran.', 'p:They went down.']);
});

test('текст до первого заголовка — глава «Начало»; без заголовков длинный текст делится на части', () => {
  const para = { t: 'p', text: Array(1000).fill('word').join(' ') };
  const ch = P.blocksToChapters([para, ...Array(13).fill(para)]);
  assert.deepEqual(ch.map(c => c.title), ['Начало', 'Начало · 2', 'Начало · 3']);
  assert.equal(ch.reduce((s, c) => s + c.blocks.length, 0), 14);
  const one = P.blocksToChapters([{ t: 'p', text: 'x' }, { t: 'h', lvl: 2, text: 'A' }, { t: 'p', text: 'y' }]);
  assert.deepEqual(one.map(c => c.title), ['Начало', 'A']);
});

test('EPUB: mimetype первым без сжатия, главы, оглавление, картинки, обложка, экранирование', async () => {
  const chapters = [{ title: 'Tom & <Jerry>', blocks: [{ t: 'h', lvl: 1, text: 'Tom & <Jerry>' }, { t: 'p', text: 'A "quote" & more' }, { t: 'img', id: 'img1.jpg', w: 10, h: 5 }] }, { title: 'Two', blocks: [{ t: 'p', text: 'b' }] }];
  const buf = await P.buildEpub(JSZip, { title: 'T&T', author: 'A', chapters, images: [{ id: 'img1.jpg', data: new Uint8Array([1, 2, 3]), type: 'image/jpeg' }], cover: new Uint8Array([9]), id: 'x' });
  const bytes = new Uint8Array(buf);
  assert.equal(Buffer.from(bytes.slice(30, 38)).toString('latin1'), 'mimetype');
  assert.equal(bytes[8], 0, 'mimetype не сжат');
  const zip = await JSZip.loadAsync(buf);
  const opf = await zip.file('OEBPS/content.opf').async('string');
  assert.match(opf, /<dc:title>T&amp;T<\/dc:title>/);
  assert.match(opf, /<itemref idref="c1"\/><itemref idref="c2"\/>/);
  assert.match(opf, /href="img1\.jpg" media-type="image\/jpeg"/);
  assert.match(opf, /properties="cover-image"/);
  const ch1 = await zip.file('OEBPS/ch001.xhtml').async('string');
  assert.match(ch1, /<h1>Tom &amp; &lt;Jerry&gt;<\/h1>/);
  assert.match(ch1, /<p>A &quot;quote&quot; &amp; more<\/p>/);
  assert.match(ch1, /<img src="img1\.jpg"/);
  assert.match(await zip.file('OEBPS/nav.xhtml').async('string'), /<a href="ch002\.xhtml">Two<\/a>/);
  assert.match(await zip.file('OEBPS/toc.ncx').async('string'), /<navPoint id="n2"/);
  assert.deepEqual([...await zip.file('OEBPS/img1.jpg').async('uint8array')], [1, 2, 3]);
});

test('реплика в прямых кавычках в конце страницы заканчивает абзац', () => {
  const b = P.layoutToBlocks([page([L(700, "'Why don't you kill me?'", { x2: 520 })]), page([L(80, "'Because I love you.'")])]);
  assert.equal(b.length, 2);
  const mid = P.layoutToBlocks([page([L(700, "He said to the dancers'", { x2: 520 })]), page([L(80, 'Mothers that it was late.')])]);
  assert.equal(mid.length, 1, 'кавычка без точки перед ней — не конец предложения');
});

// Распознанный скан: блоки tesseract.js (координаты в пикселях картинки страницы) → строки и абзацы
const SC = 2; // картинка страницы в 2 раза крупнее страницы PDF
function ocrLine(text, x, y, hgt = 24, conf = 90, over = {}) {
  let cx = x; const words = text.split(' ').map(t => { const w = { text: t, confidence: conf, bbox: { x0: cx, y0: y - hgt, x1: cx + t.length * 12, y1: y } }; cx += t.length * 12 + 12; return Object.assign(w, over[t] || {}); });
  return { text, confidence: conf, words, bbox: { x0: x, y0: y - hgt, x1: cx - 12, y1: y + 6 }, baseline: { x0: x, y0: y, x1: cx, y1: y }, rowAttributes: { rowHeight: hgt + 6, descenders: 6, ascenders: 6 } };
}
const ocrPage = (...lines) => [{ paragraphs: [{ lines }] }];

test('скан: распознанные слова становятся строками страницы в её координатах', () => {
  const items = P.ocrItems(ocrPage(ocrLine('It was a dark night.', 200, 300), ocrLine('The wind blew.', 200, 340)), SC, 842);
  const lines = P.itemsToLines(items, 842);
  assert.deepEqual(lines.map(l => l.text), ['It was a dark night.', 'The wind blew.']);
  assert.equal(lines[0].x, 100);
  assert.equal(lines[0].y, 150); // базовая линия 300 px → 150 пт от верха
  assert.equal(lines[0].size, 12); // высота строки без выносных: 24 px → 12 пт
});

test('скан: неуверенные строки и строки из мусора отбрасываются, знаки без букв внутри строки — тоже', () => {
  const items = P.ocrItems(ocrPage(
    ocrLine('Real text here.', 200, 300),
    ocrLine('ii ll oo', 200, 340, 24, 30), // пятна: низкая уверенность
    ocrLine('|| ~~ ## a', 200, 380), // рамка картинки: больше значков, чем букв
    ocrLine('She said — yes.', 200, 420)), SC, 842);
  assert.deepEqual(P.itemsToLines(items, 842).map(l => l.text), ['Real text here.', 'She said yes.']);
});

test('скан: заголовок крупнее текста и становится главой; перенос слова склеивается', () => {
  const page = { h: 842, images: [], lines: P.itemsToLines(P.ocrItems(ocrPage(
    ocrLine('Chapter One', 300, 200, 48),
    ocrLine('The old house stood on the hill, and every-', 200, 300),
    ocrLine('body in the town knew its story very well.', 200, 340),
    ocrLine('Nobody went there after dark, not even the', 200, 380),
    ocrLine('bravest boys of the village school.', 200, 420)), SC, 842), 842) };
  const ch = P.blocksToChapters(P.layoutToBlocks([page]));
  assert.equal(ch.length, 1);
  assert.equal(ch[0].title, 'Chapter One');
  const text = ch[0].blocks.map(b => b.text).join(' ');
  assert.match(text, /everybody in the town/);
  assert.match(text, /not even the bravest boys/);
});

test('скан: пустая страница и неполные данные не ломают сборку', () => {
  assert.deepEqual(P.ocrItems(null, SC, 842), []);
  assert.deepEqual(P.ocrItems([{ paragraphs: [{ lines: [{ confidence: 90, words: [] }] }] }, {}], SC, 842), []);
  const noRow = ocrLine('Plain words.', 200, 300); delete noRow.rowAttributes; delete noRow.baseline;
  const [l] = P.itemsToLines(P.ocrItems(ocrPage(noRow), SC, 842), 842);
  assert.equal(l.text, 'Plain words.');
  assert.equal(l.y, 153); // без базовой линии — низ рамки строки
});
