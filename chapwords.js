// Новые слова главы: какие слова главы стоит выучить до чтения.
// Редкое слово — то, что не входит в N самых частых слов каталога (N зависит от уровня читателя).
// Список частых слов (catalog/freq.json) строит catalog/stats.js той же функцией stem.
// Проверяется в Node: tests/chapwords.test.js.
(function (root) {
  'use strict';
  // сколько частых слов читатель уровня уже знает: всё, что дальше по списку, — кандидаты
  const LEVEL_TOP = { A1: 1500, A2: 1500, B1: 3000, B2: 5000, C1: 8000, C2: 8000 };
  const MAX = 8;

  // грубая основа слова: walked, walking, walks → walk; stories → story (как в catalog/stats.js)
  const stem = w => {
    const k = w.replace(/'s$/, ''); if (k.length < 5) return k;
    if (/[^aeiou]ies$/.test(k)) return k.slice(0, -3) + 'y';
    const m = /^(.+?)(ing|ed|es|s)$/.exec(k); // основа не короче 4 букв: thing, speed, need остаются как есть
    return m && m[1].length >= 4 && !/ss$/.test(k) && !/eed$/.test(k) ? m[1] : k;
  };
  const tokens = text => String(text || '').replace(/[‘’]/g, "'").match(/[A-Za-z]+(?:'[a-z]+)?/g) || [];

  // предложения главы: по точке, вопросу, восклицанию; длинные обрезаются вокруг слова
  function sentenceFor(sents, word) {
    const re = new RegExp('(^|[^A-Za-z])' + word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^A-Za-z]|$)', 'i');
    const s = sents.find(x => re.test(x)); if (!s) return '';
    if (s.length <= 220) return s;
    const i = s.search(re), from = Math.max(0, i - 90);
    return (from ? '…' : '') + s.slice(from, from + 200).trim() + '…';
  }

  // text — текст главы; freq — массив основ, самые частые первыми; skip — основы, которые не показываем
  // (уже в словаре или отмечены «Знаю»). Возвращает [{ w, stem, n, s }] — не больше MAX.
  function pick(text, freq, { level = 'B1', skip = new Set(), max = MAX } = {}) {
    const top = LEVEL_TOP[level] || LEVEL_TOP.B1;
    const rank = new Map(); (freq || []).forEach((k, i) => { if (!rank.has(k)) rank.set(k, i); });
    const all = tokens(text);
    const seen = new Map(); // основа → { n, cap, forms: Map форма → число }
    for (const t of all) {
      const low = t.toLowerCase(); if (low.length < 3 || low.includes("'")) continue;
      const k = stem(low); let e = seen.get(k);
      if (!e) seen.set(k, e = { n: 0, cap: 0, forms: new Map() });
      e.n++; if (t[0] !== low[0]) e.cap++; e.forms.set(low, (e.forms.get(low) || 0) + 1);
    }
    const sents = String(text || '').replace(/\s+/g, ' ').split(/(?<=[.!?…]['"’”]?)\s+(?=[A-Z'"‘“])/);
    const out = [];
    for (const [k, e] of seen) {
      if (skip.has(k)) continue;
      if (e.cap / e.n > 0.8) continue; // почти всегда с заглавной — имя собственное (или слово в начале фразы)
      const r = rank.has(k) ? rank.get(k) : Infinity;
      if (r < top) continue;
      const w = [...e.forms].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0][0];
      out.push({ w, stem: k, n: e.n, r });
    }
    // сначала то, что в главе встречается чаще; при равенстве — более употребительное в языке (полезнее выучить)
    out.sort((a, b) => b.n - a.n || a.r - b.r || (a.w < b.w ? -1 : 1));
    return out.slice(0, max).map(x => ({ w: x.w, stem: x.stem, n: x.n, s: sentenceFor(sents, x.w) }));
  }

  const api = { pick, stem, tokens, LEVEL_TOP, MAX };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.LRWords = api;
})(typeof self !== 'undefined' ? self : this);
