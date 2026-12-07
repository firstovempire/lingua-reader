// Маленький генератор PDF для тестов: текст шрифтом Helvetica и картинки RGB без сжатия.
// Координаты как на экране: y отсчитывается от верха страницы, в пунктах (A4 = 595×842).
function makePdf(pages, { title } = {}) {
  const objs = []; // тела объектов, номер = индекс + 1
  const add = body => { objs.push(body); return objs.length; };
  const font = add(Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>', 'latin1'));
  const pagesId = add(null); // заполним, когда будут страницы
  const kids = [];
  for (const p of pages) {
    const W = p.w || 595, H = p.h || 842;
    const res = [], ops = [];
    (p.images || []).forEach((im, i) => {
      const iw = im.iw || 40, ih = im.ih || 30, px = im.px || Buffer.alloc(iw * ih * 3); // im.px — свои пиксели RGB (скан с текстом)
      if (!im.px) for (let y = 0; y < ih; y++) for (let x = 0; x < iw; x++) { const o = (y * iw + x) * 3; px[o] = (x * 255 / iw) | 0; px[o + 1] = (y * 255 / ih) | 0; px[o + 2] = 128; }
      const id = add(Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${iw} /Height ${ih} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${px.length} >>\nstream\n`, 'latin1'), px, Buffer.from('\nendstream', 'latin1')]));
      res.push(`/Im${i} ${id} 0 R`);
      ops.push(`q ${im.w} 0 0 ${im.h} ${im.x} ${H - im.y - im.h} cm /Im${i} Do Q`);
    });
    for (const t of p.texts || []) {
      const s = t.text.replace(/[\\()]/g, m => '\\' + m);
      ops.push(`BT /F1 ${t.size || 11} Tf ${t.x} ${H - t.y} Td (${s}) Tj ET`);
    }
    const content = Buffer.from(ops.join('\n'), 'latin1');
    const cid = add(Buffer.concat([Buffer.from(`<< /Length ${content.length} >>\nstream\n`, 'latin1'), content, Buffer.from('\nendstream', 'latin1')]));
    kids.push(add(Buffer.from(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${W} ${H}] /Contents ${cid} 0 R /Resources << /Font << /F1 ${font} 0 R >> /XObject << ${res.join(' ')} >> >> >>`, 'latin1')));
  }
  objs[pagesId - 1] = Buffer.from(`<< /Type /Pages /Kids [${kids.map(k => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`, 'latin1');
  const catalog = add(Buffer.from(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`, 'latin1'));
  const info = title ? add(Buffer.from(`<< /Title (${title}) >>`, 'latin1')) : 0;
  const chunks = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')]; let len = chunks[0].length; const offs = [];
  objs.forEach((b, i) => { offs.push(len); const c = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, 'latin1'), b, Buffer.from('\nendobj\n', 'latin1')]); chunks.push(c); len += c.length; });
  const xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  chunks.push(Buffer.from(xref + `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R${info ? ` /Info ${info} 0 R` : ''} >>\nstartxref\n${len}\n%%EOF\n`, 'latin1'));
  return Buffer.concat(chunks);
}

// «Книга» для тестов: титул, две главы на трёх страницах, колонтитулы, номера страниц, перенос через дефис, картинка
function sampleBook() {
  const body = (y, text, x = 72) => ({ x, y, size: 11, text });
  const run = n => [{ x: 250, y: 40, size: 8, text: 'THE LIGHTHOUSE KEEPER' }, { x: 290, y: 810, size: 9, text: String(n) }];
  return makePdf([
    { texts: [{ x: 120, y: 300, size: 28, text: 'The Lighthouse Keeper' }, { x: 200, y: 350, size: 14, text: 'A test story' }] },
    { texts: [...run(2), { x: 72, y: 120, size: 20, text: 'Chapter One' },
      body(170, 'The keeper climbed the stairs every evening and looked at the sea with a calm'),
      body(184, 'and patient face. He liked the quiet hours before the storm. The light-'),
      body(198, 'house was old, but the lamp still worked.'),
      body(226, 'One night a small boat appeared near the rocks, and he ran down to help.', 90),
      body(240, 'The sailors were cold and tired, and the keeper gave them hot tea and'),
      ] },
    { texts: [...run(3), body(100, 'bread before they slept by the fire.'),
      body(128, 'In the morning the sea was calm again.', 90)],
    images: [{ x: 150, y: 300, w: 300, h: 200, iw: 60, ih: 40 }] },
    { images: [{ x: 0, y: 0, w: 595, h: 842, iw: 20, ih: 30 }], // подложка во всю страницу — не иллюстрация
      texts: [...run(4), { x: 72, y: 120, size: 20, text: 'Chapter Two' },
      body(170, 'Years later one of the sailors came back with his children to thank the old man.'),
      body(184, 'They stayed for a week and painted the door of the lighthouse bright red.')] },
  ], { title: 'The Lighthouse Keeper' });
}
// «Скан»: страницы только с картинками, без текста
const sampleScan = () => makePdf([1, 2].map(() => ({ images: [{ x: 0, y: 0, w: 595, h: 842, iw: 50, ih: 70 }] })));

// Разворот, как в сканах книг: две страницы на одной альбомной странице PDF, справа картинка с подписью
function sampleSpread() {
  const L = (x, y, text, size = 11) => ({ x, y, size, text });
  const left = ['The keeper climbed the stairs every evening and', 'looked at the sea with a calm face. He liked', 'the quiet hours before the storm came in.'];
  const right = ['Then a small boat appeared near the rocks.', 'He ran down to help the sailors at once.'];
  const page = (a, b, n) => ({ w: 842, h: 596, texts: [
    L(40, 30, n + ' The Keeper', 9), L(700, 30, 'The storm ' + (n + 1), 9),
    ...a.map((t, i) => L(40, 80 + i * 14, t)), ...b.map((t, i) => L(445, 80 + i * 14, t)),
  ] });
  const p1 = page(left, right, 2);
  p1.texts.push({ x: 72, y: 60, size: 18, text: 'Chapter One' });
  const p2 = page(['They stayed for a week and painted the door', 'of the lighthouse bright red before leaving.'], [], 4);
  p2.images = [{ x: 445, y: 80, w: 300, h: 200, iw: 30, ih: 20 }];
  p2.texts.push({ x: 450, y: 300, size: 8, text: 'The door of the lighthouse.' });
  for (let k = 0; k < 8; k++) p2.texts.push({ x: 40, y: 120 + k * 14, size: 11, text: 'More words of the long story go on and on here.' });
  return makePdf([p1, p2], { title: 'Keeper.djvu' });
}

module.exports = { makePdf, sampleBook, sampleScan, sampleSpread };
