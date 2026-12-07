// PDF → EPUB прямо на устройстве: текст собирается в абзацы и главы, картинки уменьшаются и сжимаются.
// Получается обычная EPUB-книга, дальше с ней работает читалка, перевод и синхронизация как с любой другой.
// Сканы (страницы-картинки без текста) распознаются на устройстве (tesseract.js, lib/ocr/), если человек согласен: ocrItems → itemsToLines.
// Чистая часть (layoutToBlocks, blocksToChapters, buildEpub) проверяется в Node: tests/pdf2epub.test.js.
(function (root) {
  'use strict';
  const NUM_RE = /^[\s\-–—.]*(\d{1,4}|[ivxlcdm]{1,7})[\s\-–—.]*$/i; // строка — только номер страницы
  const CHAPTER_RE = /^(chapter|part|book|prologue|epilogue|preface|introduction|contents)\b/i;
  const END_RE = /[.!?:;\u2026]['"\u2019\u201D\u00BB)\]]*$/; // строка заканчивает предложение: точка, может быть с кавычкой или скобкой
  const CHUNK_WORDS = 6000; // книга без заголовков режется на части такого размера (иначе читалка тормозит)

  const quant = (a, q) => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); return s[Math.floor((s.length - 1) * q)]; };
  const median = a => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; };
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const words = s => (s.match(/\S+/g) || []).length;
  // символы, которые XML запрещает, ломают всю главу в читалке
  const clean = s => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replace(/\u00AD/g, '').replace(/[ \t\u00A0]+/g, ' ');

  // Две колонки или разворот (две страницы книги на одной странице PDF): ищем пустую вертикальную полосу
  // в середине страницы, которую не пересекает текст. Возвращает x середины полосы или null.
  function findGutter(items, pageW, pageH) {
    const parts = items.filter(it => (it.str || '').trim()).map(it => ({ x: it.transform[4], x2: it.transform[4] + (it.width || 0), n: it.str.length }));
    const total = parts.reduce((s, p) => s + p.n, 0);
    if (parts.length < 8 || total < 200) return null;
    const W = Math.ceil(pageW), cover = new Array(W + 1).fill(0);
    for (const p of parts) for (let x = Math.max(0, Math.floor(p.x)); x <= Math.min(W, Math.ceil(p.x2)); x++) cover[x]++;
    // заголовок во всю ширину может пересечь полосу; допуск считаем по строкам, а не по фрагментам (их бывает по слову)
    const rows = new Set(items.filter(it => (it.str || '').trim()).map(it => Math.round(it.transform[5] / 4))).size;
    const allow = Math.max(1, Math.floor(rows * 0.04));
    const minLen = Math.max(6, W * 0.008); // у разворотов промежуток бывает узким, ~10 pt
    const longest = lim => {
      let best = null, run = 0;
      for (let x = Math.floor(W * 0.3); x <= Math.ceil(W * 0.7); x++) {
        run = cover[x] <= lim ? run + 1 : 0;
        if (run && (!best || run > best.len)) best = { len: run, mid: x - (run - 1) / 2 };
      }
      return best && best.len >= minLen ? best : null;
    };
    // сначала чистая полоса; допуск — только если её нет (иначе подпись в одну строку сойдёт за пустое место)
    const best = longest(0) || longest(allow);
    if (!best) return null;
    const left = parts.filter(p => p.x2 <= best.mid).reduce((s, p) => s + p.n, 0);
    // альбомная страница — почти всегда разворот: на одной из страниц может быть только картинка с подписью
    const share = pageH && pageW > pageH * 1.15 ? 0.02 : 0.15;
    return left > total * share && total - left > total * share ? best.mid : null;
  }

  // Фрагменты текста страницы (как их отдаёт pdf.js) → строки сверху вниз
  function itemsToLines(items, pageH) {
    const parts = [];
    for (const it of items) {
      const s = clean(it.str || ''); if (!s.trim()) continue;
      const t = it.transform; const size = Math.hypot(t[2], t[3]) || it.height || 10;
      parts.push({ x: t[4], x2: t[4] + (it.width || 0), y: pageH - t[5], size, s });
    }
    parts.sort((a, b) => a.y - b.y || a.x - b.x);
    const lines = [];
    for (const p of parts) {
      const ln = lines.find(l => Math.abs(l.y - p.y) < Math.min(l.size, p.size) * 0.5);
      if (ln) ln.parts.push(p), ln.size = Math.max(ln.size, p.size);
      else lines.push({ y: p.y, size: p.size, parts: [p] });
    }
    return lines.map(l => {
      l.parts.sort((a, b) => a.x - b.x);
      let text = '', end = -Infinity;
      for (const p of l.parts) {
        const gap = p.x - end;
        if (text && gap > l.size * 0.15 && !/\s$/.test(text) && !/^\s/.test(p.s)) text += ' ';
        text += p.s; end = p.x2;
      }
      return { y: l.y, x: l.parts[0].x, x2: end, size: l.size, text: text.trim() };
    }).filter(l => l.text).sort((a, b) => a.y - b.y);
  }

  // Колонтитулы и номера страниц: строки у верхнего и нижнего края, которые повторяются на многих страницах
  function stripRunning(pages) {
    const key = t => t.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
    const edge = (p, l) => l.y < p.h * 0.1 || l.y > p.h * 0.9;
    const count = new Map();
    for (const p of pages) {
      const seen = new Set();
      for (const l of p.lines) if (edge(p, l)) seen.add(key(l.text));
      for (const k of seen) count.set(k, (count.get(k) || 0) + 1);
    }
    const many = Math.max(3, pages.length * 0.25);
    // «32 The Phantom of the Opera», «The house on the lake 33»: короткая строка с номером страницы у края,
    // отделённая от текста пустым местом, — колонтитул, даже если название главы встречается на немногих страницах
    const numbered = (p, l, i) => {
      if (l.text.length > 70 || !/^\d{1,4}\s+\S|\S\s+\d{1,4}$/.test(l.text)) return false;
      const nb = p.lines[l.y < p.h / 2 ? i + 1 : i - 1];
      return !nb || Math.abs(nb.y - l.y) > l.size * 2;
    };
    return pages.map(p => Object.assign({}, p, {
      lines: p.lines.filter((l, i) => !(edge(p, l) && (NUM_RE.test(l.text) || numbered(p, l, i) || (count.get(key(l.text)) || 0) >= many))),
    }));
  }

  // Строки и картинки страниц → блоки книги: {t:'h', lvl, text} | {t:'p', text} | {t:'img', id, w, h}
  function layoutToBlocks(rawPages) {
    const pages = stripRunning(rawPages);
    const all = pages.flatMap(p => p.lines);
    const body = median(all.flatMap(l => Array(Math.min(20, Math.ceil(l.text.length / 10))).fill(Math.round(l.size * 10) / 10)));
    const gaps = [];
    for (const p of pages) for (let i = 1; i < p.lines.length; i++) {
      const g = p.lines[i].y - p.lines[i - 1].y; if (g > 0 && Math.abs(p.lines[i].size - body) < body * 0.15) gaps.push(g);
    }
    const lead = median(gaps) || body * 1.3;
    const blocks = []; let para = null; let lastLine = null;
    let pend = [];      // картинки посреди абзаца: встают после него, чтобы не рвать предложение
    let capImg = null;  // картинка, под которой может идти подпись (мелкий шрифт сразу после неё)
    const flush = () => { if (para && para.text) blocks.push(para); para = null; if (pend.length) { blocks.push(...pend); pend = []; } };
    // перенос через дефис помечаем табуляцией (в строках её не бывает: clean заменяет на пробел), решаем в fixHyphens
    const join = (a, b) => /\p{L}-$/u.test(a) && /^\p{Ll}/u.test(b) ? a.slice(0, -1) + '\t' + b : a + ' ' + b;
    for (const p of pages) {
      const left = quant(p.lines.filter(l => Math.abs(l.size - body) < body * 0.15).map(l => l.x), 0.2) || 0; // левое поле: красные строки правее
      const right = Math.max(0, ...p.lines.map(l => l.x2));
      const items = p.lines.map(l => ({ y: l.y, line: l })).concat((p.images || []).map(im => ({ y: im.y, img: im }))).sort((a, b) => a.y - b.y);
      let prev = null; // предыдущая строка на этой странице
      capImg = null; // подпись не переходит на другую страницу: там сверху колонтитул
      for (const it of items) {
        if (it.img) {
          const im = { t: 'img', id: it.img.id, w: it.img.w, h: it.img.h };
          if (para && !END_RE.test(para.text)) pend.push(im); else { flush(); blocks.push(im); }
          capImg = im; prev = null; continue; // lastLine не сбрасываем: абзац может продолжиться после картинки
        }
        const l = it.line;
        const big = l.size >= body * 1.25 && l.text.length < 120;
        if (capImg && !big && l.size < body * 0.93) { capImg.cap = capImg.cap ? capImg.cap + ' ' + l.text : l.text; continue; }
        capImg = null;
        if (big || (CHAPTER_RE.test(l.text) && l.text.length < 60 && (!prev || l.y - prev.y > lead * 1.8))) {
          flush();
          const lvl = l.size >= body * 1.6 ? 1 : 2;
          const last = blocks[blocks.length - 1];
          if (last && last.t === 'h' && last.lvl === lvl && prev && l.y - prev.y < l.size * 2) last.text += ' ' + l.text;
          else blocks.push({ t: 'h', lvl, text: l.text });
          prev = l; lastLine = null; continue;
        }
        let fresh = !para;
        if (para) {
          if (prev) {
            if (l.y - prev.y > lead * 1.5) fresh = true; // пустая строка между абзацами
            else if (l.x > left + body * 0.8 && l.x > prev.x + body * 0.5) fresh = true; // красная строка
            else if (l.x > left + body * 0.8 && END_RE.test(prev.text)) fresh = true; // реплики подряд: у обеих красная строка
            else if (END_RE.test(prev.text) && prev.x2 < right - body * 3) fresh = true; // предыдущая строка короткая и кончается точкой
          } else if (lastLine) {
            // первая строка новой страницы: абзац продолжается, если прошлая страница оборвалась посреди предложения
            if (END_RE.test(lastLine.text) && !/^\p{Ll}/u.test(l.text)) fresh = true;
            else if (l.x > left + body * 0.8) fresh = true;
          } else fresh = true;
        }
        if (fresh) { flush(); para = { t: 'p', text: l.text }; } else para.text = join(para.text, l.text);
        prev = l; lastLine = l;
      }
    }
    flush();
    return fixHyphens(dropTitleRepeats(chapterNumbers(blocks)));
  }

  // Колонтитул без номера страницы («Madame Giry visits the Persian» над текстом главы) — абзац, который
  // повторяет заголовок главы. Такой абзац убираем.
  function dropTitleRepeats(blocks) {
    const norm = t => t.toLowerCase().replace(/^\d+\.?\s*|\s*\d+$/g, '').replace(/[^\p{L}\d]+/gu, ' ').trim();
    const titles = new Set(blocks.filter(b => b.t === 'h').map(b => norm(b.text)).filter(t => t.length > 3));
    return blocks.filter(b => !(b.t === 'p' && b.text.length < 90 && titles.has(norm(b.text))));
  }

  // Номер главы отдельной строкой над заголовком («9» и ниже «The house on the lake») входит в заголовок;
  // одиночные числа в остальном тексте — потерянные номера страниц
  function chapterNumbers(blocks) {
    const out = [];
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (b.t === 'p' && /^\d{1,3}\.?$/.test(b.text)) {
        const nx = blocks[i + 1];
        if (nx && nx.t === 'h') nx.text = b.text.replace(/\.$/, '') + '. ' + nx.text;
        continue;
      }
      out.push(b);
    }
    return out;
  }

  // Перенос «forty-|seven» или «remem-|ber»: дефис оставляем, если слово с дефисом встречается в книге
  // или обе половины — отдельные слова книги; иначе склеиваем (это перенос по слогам)
  function fixHyphens(blocks) {
    const all = blocks.filter(b => b.t !== 'img').map(b => b.text).join(' ').toLowerCase();
    const hyph = new Set(all.match(/\p{L}+-\p{L}+/gu) || []);
    const plain = new Set(all.replace(/\p{L}+\t\p{L}+/gu, ' ').match(/\p{L}+/gu) || []); // половинки самих переносов не в счёт
    for (const b of blocks) if (b.text && b.text.includes('\t')) {
      b.text = b.text.replace(/(\p{L}+)\t(\p{L}+)/gu, (m, a, c) => {
        const A = a.toLowerCase(), C = c.toLowerCase();
        if (hyph.has(A + '-' + C)) return a + '-' + c;
        if (plain.has(A + C)) return a + c;
        return A.length > 1 && C.length > 1 && plain.has(A) && plain.has(C) ? a + '-' + c : a + c;
      }).replace(/\t/g, '');
    }
    return blocks;
  }

  // Блоки → главы. Режем по заголовкам первого уровня; если их меньше трёх (только название книги) — и по второму.
  // Без заголовков — по объёму.
  function blocksToChapters(blocks) {
    const lvl = blocks.filter(b => b.t === 'h' && b.lvl === 1).length >= 3 ? 1 : 2;
    const chapters = []; let cur = null;
    const start = (title, base, k) => { cur = { title, base, k, blocks: [], words: 0 }; chapters.push(cur); };
    for (const b of blocks) {
      if (b.t === 'h' && b.lvl <= lvl) start(b.text, b.text, 1); // многострочные заголовки уже склеены в layoutToBlocks
      else if (!cur) start('Начало', 'Начало', 1);
      // слишком длинная глава делится по абзацам: «Глава · 2», «Глава · 3»
      else if (b.t === 'p' && cur.words >= CHUNK_WORDS) start(cur.base + ' · ' + (cur.k + 1), cur.base, cur.k + 1);
      cur.blocks.push(b); if (b.t === 'p') cur.words += words(b.text);
    }
    // глава из одних заголовков (титульная страница, номер главы на отдельной странице) — к следующей главе
    for (let i = chapters.length - 2; i >= 0; i--) {
      if (chapters[i].blocks.some(b => b.t !== 'h')) continue;
      const nx = chapters[i + 1];
      const own = chapters[i].blocks.filter(b => !nx.blocks.some(x => x.t === 'h' && x.text === b.text));
      nx.blocks = own.concat(nx.blocks); if (own.length && nx.title === 'Начало') nx.title = nx.base = chapters[i].title;
      chapters.splice(i, 1);
    }
    return chapters;
  }

  const CSS = 'body{margin:0 4%;font-family:serif;line-height:1.5}p{margin:0;text-indent:1.4em}h1,h2{text-align:center;line-height:1.25;margin:1.2em 0 .8em}h1+p,h2+p,figure+p{text-indent:0}h1{font-size:1.5em}h2{font-size:1.2em}figure{margin:1em 0;text-align:center}figure img{max-width:100%;height:auto}figcaption{font-size:.85em;font-style:italic;margin-top:.4em}';

  // Главы и картинки → файл EPUB (ArrayBuffer). JSZip передаётся снаружи: в браузере window.JSZip, в тестах — require.
  async function buildEpub(JSZip, { title, author, chapters, images, cover, lang = 'en', id }) {
    const zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
    zip.file('META-INF/container.xml', '<?xml version="1.0" encoding="UTF-8"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
    zip.file('OEBPS/style.css', CSS);
    const manifest = ['<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>', '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>', '<item id="css" href="style.css" media-type="text/css"/>'];
    const spine = [];
    const page = (t, body) => '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="' + lang + '" xml:lang="' + lang + '"><head><meta charset="UTF-8"/><title>' + esc(t) + '</title><link rel="stylesheet" type="text/css" href="style.css"/></head><body>' + body + '</body></html>';
    chapters.forEach((c, i) => {
      const f = 'ch' + String(i + 1).padStart(3, '0') + '.xhtml';
      const body = c.blocks.map(b => b.t === 'h' ? '<h' + b.lvl + '>' + esc(b.text) + '</h' + b.lvl + '>'
        : b.t === 'img' ? '<figure><img src="' + esc(b.id) + '" alt=""' + (b.w ? ' width="' + b.w + '" height="' + b.h + '"' : '') + '/>' + (b.cap ? '<figcaption>' + esc(b.cap) + '</figcaption>' : '') + '</figure>'
          : '<p>' + esc(b.text) + '</p>').join('\n');
      zip.file('OEBPS/' + f, page(c.title, body));
      manifest.push('<item id="c' + (i + 1) + '" href="' + f + '" media-type="application/xhtml+xml"/>');
      spine.push('<itemref idref="c' + (i + 1) + '"/>');
    });
    (images || []).forEach((im, i) => { zip.file('OEBPS/' + im.id, im.data); manifest.push('<item id="i' + (i + 1) + '" href="' + esc(im.id) + '" media-type="' + im.type + '"/>'); });
    let coverMeta = '';
    if (cover) { zip.file('OEBPS/cover.jpg', cover); manifest.push('<item id="cover" href="cover.jpg" media-type="image/jpeg" properties="cover-image"/>'); coverMeta = '<meta name="cover" content="cover"/>'; }
    const uid = 'urn:uuid:' + (id || 'pdf-' + Date.now());
    zip.file('OEBPS/content.opf', '<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">' + esc(uid) + '</dc:identifier><dc:title>' + esc(title) + '</dc:title>' + (author ? '<dc:creator>' + esc(author) + '</dc:creator>' : '') + '<dc:language>' + lang + '</dc:language><meta property="dcterms:modified">' + new Date().toISOString().replace(/\.\d+Z$/, 'Z') + '</meta>' + coverMeta + '</metadata><manifest>' + manifest.join('') + '</manifest><spine toc="ncx">' + spine.join('') + '</spine></package>');
    const toc = chapters.map((c, i) => ({ f: 'ch' + String(i + 1).padStart(3, '0') + '.xhtml', t: c.title }));
    zip.file('OEBPS/nav.xhtml', page(title, '<nav epub:type="toc"><ol>' + toc.map(x => '<li><a href="' + x.f + '">' + esc(x.t) + '</a></li>').join('') + '</ol></nav>'));
    zip.file('OEBPS/toc.ncx', '<?xml version="1.0" encoding="UTF-8"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="' + esc(uid) + '"/></head><docTitle><text>' + esc(title) + '</text></docTitle><navMap>' + toc.map((x, i) => '<navPoint id="n' + (i + 1) + '" playOrder="' + (i + 1) + '"><navLabel><text>' + esc(x.t) + '</text></navLabel><content src="' + x.f + '"/></navPoint>').join('') + '</navMap></ncx>');
    return zip.generateAsync({ type: 'arraybuffer', mimeType: 'application/epub+zip', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  }

  /* ---------- браузерная часть: чтение PDF через pdf.js ---------- */
  const IMG_MAX = 800;  // ширина картинки в книге, px: хватает на экран телефона
  const IMG_Q = 0.6;    // качество JPEG: штриховые рисунки сканов жмутся плохо, выше — файл тяжелеет вдвое
  const IMG_MIN = 60;   // меньше (в пунктах PDF) — украшения и значки, пропускаем
  const toJpeg = (canvas, q) => new Promise((ok, no) => canvas.toBlob(b => b ? b.arrayBuffer().then(ok, no) : no(new Error('не удалось сжать картинку')), 'image/jpeg', q));
  const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];

  // где на странице нарисованы картинки (в пунктах, отсчёт сверху)
  async function imageBoxes(lib, page, pageW, pageH) {
    const ops = await page.getOperatorList(); const O = lib.OPS;
    const paint = new Set([O.paintImageXObject, O.paintInlineImageXObject, O.paintJpegXObject, O.paintImageXObjectRepeat].filter(x => x != null));
    let ctm = [1, 0, 0, 1, 0, 0]; const stack = []; const out = [];
    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i];
      if (fn === O.save) stack.push(ctm);
      else if (fn === O.restore) ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
      else if (fn === O.transform) ctm = mul(ctm, ops.argsArray[i]);
      else if (fn === O.paintFormXObjectBegin) { stack.push(ctm); const m = ops.argsArray[i][0]; if (m && m.length === 6) ctm = mul(ctm, m); }
      else if (fn === O.paintFormXObjectEnd) ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
      else if (paint.has(fn)) {
        const xs = [0, 1, 0, 1].map((u, k) => ctm[0] * u + ctm[2] * (k >> 1) + ctm[4]);
        const ys = [0, 1, 0, 1].map((u, k) => ctm[1] * u + ctm[3] * (k >> 1) + ctm[5]);
        const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = pageH - Math.max(...ys), y1 = pageH - Math.min(...ys);
        const cx0 = Math.max(0, x0), cx1 = Math.min(pageW, x1), cy0 = Math.max(0, y0), cy1 = Math.min(pageH, y1);
        // у картинок из файла pdf.js передаёт их собственный размер в точках: крупнее него рисовать незачем
        const a = ops.argsArray[i] || [], px = fn === O.paintImageXObject && typeof a[1] === 'number' ? a[1] : 0;
        if (cx1 - cx0 >= IMG_MIN && cy1 - cy0 >= IMG_MIN) out.push({ x0: cx0, x1: cx1, y0: cy0, y1: cy1, px: px * (cx1 - cx0) / (x1 - x0) });
      }
    }
    return out;
  }

  async function renderPage(page, scale) {
    const vp = page.getViewport({ scale });
    const c = document.createElement('canvas'); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
    const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    return c;
  }

  // Распознанный скан (блоки tesseract.js: абзацы → строки → слова, координаты в пикселях картинки)
  // → элементы текста в виде pdf.js. Дальше скан собирается в строки, абзацы и главы тем же кодом, что и обычный PDF.
  const OCR_LINE_CONF = 45; // строка с меньшей уверенностью — пятна, рамки, куски картинок
  function ocrItems(blocks, scale, pageH) {
    const items = [];
    for (const b of blocks || []) for (const p of (b && b.paragraphs) || []) for (const l of (p && p.lines) || []) {
      const lb = l && l.bbox; if (!lb || !(l.confidence >= OCR_LINE_CONF)) continue;
      const ws = (l.words || []).filter(w => w && w.bbox && /[A-Za-z0-9]/.test(w.text || ''));
      const all = (l.words || []).reduce((s, w) => s + String((w && w.text) || '').length, 0);
      const good = ws.reduce((s, w) => s + w.text.replace(/[^A-Za-z0-9]/g, '').length, 0);
      if (!ws.length || good < all * 0.5) continue; // больше мусора, чем букв
      // кегль — по высоте строки (без выносных элементов, если они известны): заголовки выйдут крупнее текста
      const ra = l.rowAttributes || {};
      const size = ((ra.rowHeight > 0 ? ra.rowHeight - (ra.descenders > 0 ? ra.descenders : 0) : (lb.y1 - lb.y0) * 0.8)) / scale;
      const base = l.baseline && l.baseline.y0 > 0 ? (l.baseline.y0 + l.baseline.y1) / 2 : lb.y1;
      if (!(size > 0)) continue;
      for (const w of ws) items.push({ str: w.text, transform: [size, 0, 0, size, w.bbox.x0 / scale, pageH - base / scale], width: (w.bbox.x1 - w.bbox.x0) / scale, height: size });
    }
    return items;
  }

  // Распознать страницы скана: каждая рисуется отдельно и сразу освобождается (на iPhone мало памяти)
  const OCR_PX = 6e6; // пикселей на страницу: около 300 точек на дюйм для обычной книги
  async function ocrPages(doc, ocr, onProgress) {
    const pages = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const vp = page.getViewport({ scale: 1 });
      const scale = Math.min(4, Math.sqrt(OCR_PX / (vp.width * vp.height)));
      const canvas = await renderPage(page, scale);
      let blocks;
      try { blocks = await ocr.recognize(canvas); } finally { canvas.width = canvas.height = 0; page.cleanup(); }
      const items = ocrItems(blocks, scale, vp.height);
      const gutter = findGutter(items, vp.width, vp.height);
      if (gutter == null) pages.push({ h: vp.height, lines: itemsToLines(items, vp.height), images: [] });
      else {
        const side = it => it.transform[4] + it.width / 2 < gutter;
        pages.push({ h: vp.height, lines: itemsToLines(items.filter(side), vp.height), images: [] });
        pages.push({ h: vp.height, lines: itemsToLines(items.filter(it => !side(it)), vp.height), images: [] });
      }
      if (onProgress) onProgress(n / doc.numPages, { ocr: true, page: n, pages: doc.numPages });
    }
    return pages;
  }

  // code pdf_user: сайт показывает текст ошибки как есть и не пишет её в журнал
  const scanError = () => Object.assign(new Error('В этом PDF нет текста: похоже, это скан страниц. Без распознавания его не прочитать.'), { code: 'pdf_user' });
  const SCAN_PROBE = 10; // страниц по всей книге для проверки «это скан»: тогда картинки страниц не вырезаем зря

  // opts.ocr(pages) — для скана: спросить человека и вернуть распознавание { recognize(canvas) → blocks } или null
  async function convert(buf, name, onProgress, opts = {}) {
    const lib = root.pdfjsLib;
    lib.GlobalWorkerOptions.workerSrc = 'lib/pdf.worker.min.js';
    // isEvalSupported: false закрывает выполнение кода из шрифтов PDF (CVE-2024-4367)
    let doc;
    try { doc = await lib.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, disableFontFace: true, useSystemFonts: false }).promise; }
    catch (e) { if (e && e.name === 'PasswordException') throw Object.assign(new Error('PDF защищён паролем. Снимите пароль и добавьте файл снова.'), { code: 'pdf_user' }); throw e; }
    try {
      let info = {}; try { info = (await doc.getMetadata()).info || {}; } catch (e) {}
      const { title, author } = pickTitle(info, name);
      const pages = [], images = []; let chars = 0, cover = null;
      // текст есть хоть где-то из десяти страниц по всей книге — не скан (обложка и картинки в начале не обманут)
      const probe = [...new Set(Array.from({ length: Math.min(SCAN_PROBE, doc.numPages) }, (_, i) => 1 + Math.floor(i * doc.numPages / Math.min(SCAN_PROBE, doc.numPages))))];
      let probeChars = 0;
      for (const n of probe) { const tc = await (await doc.getPage(n)).getTextContent(); probeChars += tc.items.reduce((s, it) => s + String(it.str || '').trim().length, 0); }
      const scan = probeChars < probe.length * 20;
      if (scan) { const p1 = await doc.getPage(1); const c = await renderPage(p1, 400 / p1.getViewport({ scale: 1 }).width); cover = await toJpeg(c, 0.75); c.width = c.height = 0; }
      for (let n = 1; !scan && n <= doc.numPages; n++) {
        const page = await doc.getPage(n);
        const vp = page.getViewport({ scale: 1 });
        const tc = await page.getTextContent();
        const gutter = findGutter(tc.items, vp.width, vp.height);
        const lines = itemsToLines(tc.items, vp.height);
        chars += lines.reduce((s, l) => s + l.text.length, 0);
        const imgs = [];
        // картинка почти во всю страницу при тексте на ней — это фон или подложка, а не иллюстрация
        const boxes = (await imageBoxes(lib, page, vp.width, vp.height)).filter(b => !lines.length || (b.x1 - b.x0) * (b.y1 - b.y0) < vp.width * vp.height * 0.85);
        if (n === 1 || boxes.length) {
          // рисуем страницу один раз и вырезаем из неё картинки: так верно выходят маски, прозрачность и цвета
          const big = Math.max(1, ...boxes.map(b => b.x1 - b.x0));
          const native = Math.max(0, ...boxes.map(b => b.px / (b.x1 - b.x0)));
          const want = Math.min(IMG_MAX / big, native || 3); // не крупнее самой картинки: растянутая весит больше и не чётче
          const scale = Math.min(3, Math.sqrt(16e6 / (vp.width * vp.height)), Math.max(n === 1 ? 400 / vp.width : 0.5, want));
          const canvas = await renderPage(page, scale);
          if (n === 1) { const c = document.createElement('canvas'); const w = 400, hh = Math.round(w * canvas.height / canvas.width); c.width = w; c.height = hh; c.getContext('2d').drawImage(canvas, 0, 0, w, hh); cover = await toJpeg(c, 0.75); }
          for (const b of boxes) {
            const sx = Math.max(0, b.x0 * scale), sy = Math.max(0, b.y0 * scale);
            const sw = Math.min(canvas.width - sx, (b.x1 - b.x0) * scale), sh = Math.min(canvas.height - sy, (b.y1 - b.y0) * scale);
            if (sw < 10 || sh < 10) continue;
            const k = Math.min(1, IMG_MAX / sw);
            const c = document.createElement('canvas'); c.width = Math.round(sw * k); c.height = Math.round(sh * k);
            c.getContext('2d').drawImage(canvas, sx, sy, sw, sh, 0, 0, c.width, c.height);
            const id = 'img' + (images.length + 1) + '.jpg';
            images.push({ id, data: await toJpeg(c, IMG_Q), type: 'image/jpeg' });
            imgs.push({ id, y: b.y0, x: (b.x0 + b.x1) / 2, w: c.width, h: c.height });
            c.width = c.height = 0;
          }
          canvas.width = canvas.height = 0; // освобождаем память сразу: на iPhone её мало
        }
        if (gutter == null) pages.push({ h: vp.height, lines, images: imgs });
        else { // разворот или две колонки: левая половина, потом правая — как две страницы
          const side = it => it.transform[4] + (it.width || 0) / 2 < gutter;
          pages.push({ h: vp.height, lines: itemsToLines(tc.items.filter(side), vp.height), images: imgs.filter(im => im.x < gutter) });
          pages.push({ h: vp.height, lines: itemsToLines(tc.items.filter(it => !side(it)), vp.height), images: imgs.filter(im => im.x >= gutter) });
        }
        page.cleanup();
        if (onProgress) onProgress(n / doc.numPages);
      }
      let chapters = chars < Math.max(200, doc.numPages * 20) ? [] : blocksToChapters(layoutToBlocks(pages));
      if (!chapters.length) {
        // скан страниц: распознать текст, если человек согласен; картинки страниц в книгу не идут
        const ocr = opts.ocr ? await opts.ocr(doc.numPages) : null;
        if (!ocr) throw scanError();
        images.length = 0;
        chapters = blocksToChapters(layoutToBlocks(await ocrPages(doc, ocr, onProgress)));
        if (!chapters.length) throw Object.assign(new Error('Не удалось распознать текст: страницы слишком нечёткие или текст не на английском.'), { code: 'pdf_user' });
      }
      const id = 'pdf-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      return { buf: await buildEpub(root.JSZip, { title, author, chapters, images, cover, id }), title, author };
    } finally { doc.destroy(); }
  }

  // Название и автор. Служебные поля PDF часто врут: там имя исходного файла («…djvu», «Microsoft Word - …»)
  // и имя того, кто его сделал. Тогда берём имя файла: «Jennifer_Bassett_-_The_Phantom_of_the_Opera_-_Elementary»
  // → автор «Jennifer Bassett», название «The Phantom of the Opera».
  function pickTitle(info, fileName) {
    const t = String((info && info.Title) || '').trim();
    const bad = t.length < 3 || /^(untitled|microsoft|document|doc\d|scan)/i.test(t) || /\.(djvu|pdf|docx?|rtf|txt|indd|fb2|epub)\b/i.test(t) || /_/.test(t);
    if (!bad) return { title: t, author: String((info && info.Author) || '').trim() };
    const nm = String(fileName || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
    const parts = nm.split(/\s+[-\u2013\u2014]\s+/);
    if (parts.length >= 2 && /^(\p{Lu}[\p{L}.'\u2019]*\s+){1,3}\p{Lu}[\p{L}'\u2019]+$/u.test(parts[0])) return { title: parts[1], author: parts[0] };
    return { title: nm || 'Без названия', author: '' };
  }

  const api = { convert, ocrItems, pickTitle, findGutter, itemsToLines, stripRunning, layoutToBlocks, blocksToChapters, buildEpub };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.LRPdf = api;
})(typeof self !== 'undefined' ? self : this);
