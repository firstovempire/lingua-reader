// Выбор новых слов главы без браузера: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const W = require(path.join(__dirname, '..', 'chapwords.js'));

// частые слова: всё служебное и простое; «редкие» для теста — то, чего тут нет
const FREQ = ['the', 'and', 'was', 'his', 'she', 'her', 'had', 'with', 'that', 'into', 'room', 'old', 'man', 'door', 'look', 'said', 'very',
  'walk', 'house', 'came', 'went', 'tired', 'evening', 'every', 'stair', 'sea', 'face', 'calm', 'liked', 'quiet', 'hour', 'before', 'storm',
  'there', 'long', 'day', 'night', 'when', 'final', 'fell', 'nobody', 'see', 'start', 'run'];
const words = list => list.map(x => x.w);

test('частые слова и имена собственные не попадают, редкие — да', () => {
  const t = 'Mr Darcy walked into the room. The old man looked at the chandelier. Darcy said the chandelier was very old. Elizabeth smiled at Darcy.';
  const out = W.pick(t, FREQ, { level: 'A1' });
  assert.ok(words(out).includes('chandelier'));
  assert.ok(!words(out).includes('darcy') && !words(out).includes('elizabeth'), 'имена не нужны');
  assert.ok(!words(out).includes('room') && !words(out).includes('walked'), 'частые не нужны');
});

test('формы одного слова считаются одним словом, показывается самая частая форма', () => {
  const t = 'She whispered softly. He whispered back. They were whispering all night. A whisper came.';
  const out = W.pick(t, FREQ, { level: 'A1' });
  const ws = out.filter(x => x.stem === 'whisper');
  assert.equal(ws.length, 1);
  assert.equal(ws[0].w, 'whispered');
  assert.equal(ws[0].n, 4);
});

test('слова из словаря и отмеченные «Знаю» не показываются', () => {
  const t = 'The chandelier fell. The chandelier broke. A mirror cracked. The mirror shone. The velvet curtain moved.';
  const out = W.pick(t, FREQ, { level: 'A1', skip: new Set(['chandelier', W.stem('mirror')]) });
  assert.deepEqual(words(out).filter(w => ['chandelier', 'mirror'].includes(w)), []);
  assert.ok(words(out).includes('velvet'));
});

test('порог зависит от уровня: для B2 слово из первых 5000 уже знакомо, для A2 — нет', () => {
  const freq = Array.from({ length: 6000 }, (_, i) => 'w' + i); freq[2500] = 'tremble';
  const t = 'The walls tremble. Her hands tremble too. The ground did tremble.';
  assert.ok(words(W.pick(t, freq, { level: 'A2' })).includes('tremble'));
  assert.ok(!words(W.pick(t, freq, { level: 'B1' })).includes('tremble'), 'B1 знает первые 3000');
  assert.ok(!words(W.pick(t, freq, { level: 'B2' })).includes('tremble'));
});

test('порог B1: слово из первых 3000 знакомо', () => {
  const freq = Array.from({ length: 6000 }, (_, i) => 'w' + i); freq[2999] = 'tremble';
  assert.ok(!words(W.pick('They tremble. We tremble.', freq, { level: 'B1' })).includes('tremble'));
  assert.ok(words(W.pick('They tremble. We tremble.', freq, { level: 'A2' })).includes('tremble'));
  assert.equal(W.LEVEL_TOP.A1, 1500); // уровень без своего порога не ломает выбор
  assert.ok(words(W.pick('They tremble. We tremble.', freq, { level: 'XX' })).length >= 0);
});

test('не больше восьми слов: сначала чаще встречающиеся в главе', () => {
  const rare = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliet'];
  const t = rare.map((w, i) => Array(i + 1).fill('The ' + w + ' was there.').join(' ')).join(' ');
  const out = W.pick(t, FREQ, { level: 'A1' });
  assert.equal(out.length, 8);
  assert.deepEqual(words(out).slice(0, 3), ['juliet', 'india', 'hotel']);
});

test('при равной частоте в главе первым идёт более употребительное слово', () => {
  const freq = FREQ.concat(Array.from({ length: 3000 }, (_, i) => 'z' + i), ['common', 'rarer']);
  const out = W.pick('A rarer bird. A common bird.', freq, { level: 'A1' });
  assert.deepEqual(words(out).filter(w => w === 'common' || w === 'rarer'), ['common', 'rarer']);
});

test('у каждого слова — его предложение из главы, длинное обрезается вокруг слова', () => {
  const long = 'It was ' + 'a very long day and night '.repeat(12) + 'when the chandelier finally fell ' + 'and nobody was there to see it '.repeat(6) + '.';
  const out = W.pick('The keeper smiled. ' + long, FREQ, { level: 'A1' });
  const c = out.find(x => x.w === 'chandelier');
  assert.ok(c.s.includes('chandelier'));
  assert.ok(c.s.length <= 205);
  assert.ok(c.s.startsWith('…'));
  const k = out.find(x => x.w === 'keeper');
  assert.equal(k.s, 'The keeper smiled.');
});

test('слово ищется целиком: «art» не находится внутри «started»', () => {
  const out = W.pick('She started to run. The art was old.', FREQ, { level: 'A1' });
  assert.equal(out.find(x => x.w === 'art').s, 'The art was old.');
});

test('глава без редких слов и пустой текст дают пустой список', () => {
  assert.deepEqual(W.pick('The old man walked into the house. She said the room was very quiet.', FREQ.concat(['man']), { level: 'A1' }), []);
  assert.deepEqual(W.pick('', FREQ), []);
  assert.deepEqual(W.pick(null, FREQ), []);
});

test('короткие слова и сокращения с апострофом не предлагаются', () => {
  const out = W.pick("We don't go. He said it's an ox. You shan't, ox.", FREQ, { level: 'A1' });
  assert.deepEqual(words(out).filter(w => w.includes("'") || w.length < 3), []);
});

test('основа слова совпадает с той, по которой построен список частых слов', () => {
  assert.equal(W.stem('walked'), 'walk');
  assert.equal(W.stem('stories'), 'story');
  assert.equal(W.stem('thing'), 'thing');
  assert.equal(W.stem("keeper's"), 'keeper');
});
