'use strict';
const $ = (id) => document.getElementById(id);
const DEMO = new URLSearchParams(location.search).has('demo') || !window.API;
const PREFIX = DEMO ? 'demo-' : '';
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(PREFIX + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(PREFIX + k, JSON.stringify(v)); } catch { /* 無痕模式或空間不足 */ } },
};
const MESSAGES = {
  passcode: '通關碼不對', quota: '今天的免費次數用完了', no_text: '讀不到文字，靠近一點再拍',
  blocked: 'Gemini 不肯抄這一頁', gemini: 'Gemini 沒有回應', notion: 'Notion 沒有回應',
  notion_access: 'Notion 連接失效', offline: '連不上網路', setup: '後端還沒設定好',
  too_big: '照片太大', bad_image: '這張照片打不開',
};
const say = (e) => MESSAGES[e.message] ?? '出錯了，再試一次';

// ---------- 後端 ----------

async function api(method, path, body) {
  if (DEMO) return demo(path, body);
  const isText = typeof body === 'string';
  let res;
  try {
    res = await fetch(window.API + path, {
      method,
      headers: { Authorization: `Bearer ${store.get('pass', '')}`, ...(body && { 'Content-Type': isText ? 'text/plain' : 'application/json' }) },
      body: isText || !body ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(90_000),
    });
  } catch { throw new Error('offline'); }
  const data = await res.json().catch(() => ({ error: 'server' }));
  if (res.status === 401) askPasscode();
  if (!res.ok) throw new Error(data.error);
  return data;
}

async function demo(path, body) {
  await new Promise((r) => setTimeout(r, path === '/page' ? 1800 : 250));
  if (path === '/books' && !body) {
    return { books: [['夜裡的房間', 9], ['慢慢走', 4], ['海的另一邊有人在說話', 14], ['沉默練習', 2], ['光', 6], ['屋頂上的植物', 0], ['寫給明天的短信', 0]]
      .map(([title, days], i) => ({ id: `demo${i}`, title, author: '示範作者', days, status: i === 3 || i === 4 ? '已讀完' : '閱讀中', color: '', edited: '1' })) };
  }
  if (path === '/books') return { id: String(Date.now()), days: 0, status: '閱讀中', edited: '1', ...body };
  if (path === '/cover') return { title: '新的一本書', author: '示範作者' };
  if (path === '/save') return { date: '2026-12-30', blockIds: body.quotes.map(() => crypto.randomUUID()) };
  if (path === '/undo') return { ok: true };
  if (path === '/book') return { ...books.find((b) => b.id === body.id), ...(body.color && { color: body.color }), ...(body.title && { title: body.title, author: body.author }), ...('done' in body && { status: body.done ? '已讀完' : '閱讀中' }) };
  if (path === '/record') return { thoughtId: body.thought ? 'thought' : '' };
  if (path === '/theme') return { ids: body.texts.map((_, i) => i).slice(0, 3) };
  if (path.startsWith('/records')) {
    if (/demo[56]$/.test(path)) return { records: [] };
    return { records: [
      { id: '1', date: '2026-12-02', kind: 'quote', text: '走得慢的人，會先看見影子轉彎。', page: '18', tags: ['夜行'], thought: '像走在阿嬤家的走廊。', thoughtId: 't1' },
      { id: '2', date: '2026-12-02', kind: 'note', text: '可以用在下一件作品的開頭。', page: '' },
      { id: '3', date: '2026-12-21', kind: 'quote', text: '房間暗下來以後，家具才開始像它們自己。', page: '63' },
      { id: '4', date: '2026-12-21', kind: 'quote', text: '他把沒說完的話折好，放回抽屜最裡面。', page: '64' }] };
  }
  return { page: '42', sentences: [
    { text: '那天下午他把椅子搬到窗邊，等光慢慢移過地板。', pick: false },
    { text: '安靜不是沒有聲音，而是你終於聽得見自己站在哪裡。', pick: true },
    { text: '樓下有人在搬家具，斷斷續續，像一首忘了結尾的曲子。', pick: false },
    { text: '他想，記得一件事最好的方法，也許是先讓它離開一會兒。', pick: true },
    { text: '天黑以前，他又把椅子搬了回去。', pick: false }] };
}

// ---------- 照片 ----------

// 縮小並轉成 JPEG，iPhone 的 HEIC 也在這裡轉。
async function toJpeg(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, 2200 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * k);
    canvas.height = Math.round(img.naturalHeight * k);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.85);
  } catch { throw new Error('bad_image'); } finally { URL.revokeObjectURL(url); }
}
// 封面的主要顏色：取中間一塊，偏向鮮明的色塊，不被白底和陰影帶走。
async function coverColor(dataUrl) {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 48;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, img.width * 0.2, img.height * 0.2, img.width * 0.6, img.height * 0.6, 0, 0, 48, 48);
  const px = ctx.getImageData(0, 0, 48, 48).data;
  const bins = new Map();
  for (let i = 0; i < px.length; i += 4) {
    const [R, G, B] = [px[i], px[i + 1], px[i + 2]];
    const key = `${R >> 5},${G >> 5},${B >> 5}`;
    const bin = bins.get(key) ?? { w: 0, n: 0, sum: [0, 0, 0] };
    const max = Math.max(R, G, B);
    bin.w += 0.35 + (max ? (max - Math.min(R, G, B)) / max : 0) * (max / 255);
    bin.n++;
    [R, G, B].forEach((v, k) => { bin.sum[k] += v; });
    bins.set(key, bin);
  }
  const top = [...bins.values()].reduce((a, b) => (b.w > a.w ? b : a));
  return `#${top.sum.map((v) => Math.round(v / top.n).toString(16).padStart(2, '0')).join('')}`;
}
const base64 = (dataUrl) => dataUrl.slice(dataUrl.indexOf(',') + 1);

// ---------- 卡片 ----------

let cards = store.get('cards', []); // 還沒存的句子，關掉網頁也留著
const persist = () => store.set('cards', cards.filter((c) => c.state === 'ready' || c.state === 'saving')
  .map(({ id, page, sentences, bookId }) => ({ id, page, sentences, bookId, state: 'ready' })));

let queue = Promise.resolve(); // 一次送一張，免得撞到每分鐘上限
function addPhotos(files, book) {
  for (const file of files) {
    const card = { id: crypto.randomUUID(), state: 'reading', bookId: book.id, file };
    cards.unshift(card);
    draw(card);
    read(card);
  }
  scrollTo({ top: 0, behavior: 'smooth' });
}
function read(card) {
  queue = queue.then(async () => {
    try {
      card.photo ??= await toJpeg(card.file);
      card.file = null;
      draw(card);
      Object.assign(card, await api('POST', '/page', base64(card.photo)), { state: 'ready', photo: null });
      persist();
    } catch (e) { Object.assign(card, { state: 'failed', error: say(e) }); }
    draw(card);
  });
}

function el(tag, props = {}, ...children) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...children.filter(Boolean));
  return n;
}
function icon(name) {
  const NS = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(NS, 'svg');
  const u = document.createElementNS(NS, 'use');
  u.setAttribute('href', `#i-${name}`);
  s.append(u);
  return s;
}
function iconButton(name, label, onclick) {
  const b = el('button', { className: 'icon', onclick, title: label }, icon(name));
  b.setAttribute('aria-label', label);
  return b;
}
function drop(card) {
  cards = cards.filter((c) => c !== card);
  $(card.id)?.remove();
  persist();
  drawEmpty();
}

function draw(card) {
  if (card.bookId !== open?.id) return; // 不在這本書的頁面，之後翻開時再畫
  const node = el('article', { id: card.id, className: `card ${card.state}` });
  if (card.state === 'reading' || card.state === 'failed') {
    node.append(el('div', { className: 'photo' }, card.photo && el('img', { src: card.photo, alt: '' })));
    if (card.state === 'failed') {
      node.append(el('div', { className: 'bar' },
        el('span', { className: 'error page', textContent: card.error }),
        iconButton('x', '丟掉這張', () => drop(card)),
        iconButton('retry', '再試一次', () => { card.state = 'reading'; draw(card); read(card); })));
    }
  } else if (card.state === 'saved') {
    node.append(icon('check'), el('p', { textContent: card.error || `存了 ${card.blockIds.length} 句` }),
      iconButton('undo', '復原', (e) => undo(card, e.currentTarget)));
  } else {
    drawText(card, node);
  }
  const old = $(card.id);
  if (old) old.replaceWith(node); else $('cards').prepend(node);
  drawEmpty();
}

function drawText(card, node) {
  const text = el('div', { className: 'text' });
  const save = el('button', { className: 'save' });
  const count = el('span');
  save.append(count);
  const refresh = () => {
    const n = card.sentences.filter((s) => s.pick).length;
    count.textContent = `存 ${n} 句`;
    save.disabled = !n || card.state === 'saving';
  };
  for (const s of card.sentences) {
    const span = el('span', { textContent: s.text, tabIndex: 0 });
    span.setAttribute('role', 'checkbox');
    span.setAttribute('aria-checked', s.pick);
    const toggle = () => {
      if (node.classList.contains('editing') || card.state === 'saving') return;
      s.pick = !s.pick;
      span.setAttribute('aria-checked', s.pick);
      refresh();
      persist();
    };
    span.onclick = toggle;
    span.onkeydown = (e) => {
      if (node.classList.contains('editing')) { if (e.key === 'Enter') e.preventDefault(); return; }
      if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggle(); }
    };
    span.oninput = () => { s.text = span.textContent; persist(); };
    text.append(span);
  }
  const pen = iconButton('pen', '改字', () => {
    const on = node.classList.toggle('editing');
    pen.classList.toggle('on', on);
    for (const span of text.children) span.contentEditable = on ? 'plaintext-only' : 'false';
  });
  const page = el('input', { value: card.page, inputMode: 'numeric', autocomplete: 'off', oninput: () => { card.page = page.value; persist(); } });
  page.setAttribute('aria-label', '頁碼');
  const error = el('p', { className: 'error', textContent: card.error ?? '' });
  save.onclick = async () => {
    const quotes = card.sentences.filter((s) => s.pick && s.text.trim());
    if (!quotes.length || card.state === 'saving') return;
    card.state = 'saving';
    refresh();
    try {
      const texts = quotes.map((s) => s.text.trim());
      const r = await api('POST', '/save', { bookId: card.bookId, page: card.page, quotes: texts });
      Object.assign(card, { state: 'saved', error: '', blockIds: r.blockIds });
      setRecords(card.bookId, [...(records[card.bookId] ?? []),
        ...r.blockIds.map((id, i) => ({ id, date: r.date, kind: 'quote', text: texts[i], page: card.page.trim(), tags: [], thought: '', thoughtId: '' }))]);
    } catch (e) { Object.assign(card, { state: 'ready', error: say(e) }); }
    persist();
    draw(card);
  };
  refresh();
  node.append(text, el('div', { className: 'bar' }, el('label', { className: 'page' }, 'p.', page),
    iconButton('x', '丟掉這張', () => drop(card)), pen, save), error);
}

async function undo(card, button) {
  button.disabled = true;
  try {
    const thoughts = (records[card.bookId] ?? []).filter((r) => card.blockIds.includes(r.id) && r.thoughtId).map((r) => r.thoughtId);
    await api('POST', '/undo', { blockIds: [...card.blockIds, ...thoughts] });
    setRecords(card.bookId, (records[card.bookId] ?? []).filter((r) => !card.blockIds.includes(r.id)));
    Object.assign(card, { state: 'ready', error: '' });
    persist();
  } catch (e) { card.error = say(e); }
  draw(card);
}

// ---------- 書櫃 ----------

const COLORS = ['#1f5a41', '#23395b', '#8f2d3b', '#d6b13f', '#5d4a73', '#c8c5bd', '#262626', '#56788a', '#b4c8ae'];
let books = store.get('books', []);
let items = []; // 書櫃上的順序：還在讀的、空白書（null）、讀完的
let records = store.get('records', {}); // 先顯示上次看到的，再換成最新的
let open = null; // 翻開的書
let centre = 0;

const hash = (s) => [...s].reduce((h, ch) => (Math.imul(h, 295) + ch.charCodeAt(0)) >>> 0, 7);
function paint(node, book) {
  const c = /^#[0-9a-f]{6}$/.test(book.color ?? '') ? book.color : COLORS[hash(book.id) % COLORS.length];
  const [R, G, B] = [1, 3, 5].map((k) => { const v = parseInt(c.slice(k, k + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  const light = 0.2126 * R + 0.7152 * G + 0.0722 * B;
  const dark = light < 0.2; // 白字和黑字哪個比較清楚
  const pale = light > 0.7;
  node.style.setProperty('--c', c);
  node.style.setProperty('--ink', dark ? '#fff' : '#111');
  node.classList.toggle('pale', pale);
  node.classList.toggle('deep', light < 0.05); // 黑底時要描邊才看得見
  node.dataset.tone = pale ? 'pale' : dark ? 'dark' : 'mid';
  tone(node);
}

// 標記和線條的顏色要看底色是黑是白
const isDark = () => 'dark' in document.documentElement.dataset;
function tone(node) {
  const [c, t] = [node.style.getPropertyValue('--c'), node.dataset.tone];
  const line = isDark() ? (t === 'dark' ? `color-mix(in srgb, ${c} 50%, #fff)` : c) : t === 'pale' ? '#111' : c;
  const tint = t === 'pale' ? (isDark() ? '#3a3a3a' : '#ececec')
    : isDark() ? `color-mix(in srgb, ${line} 32%, #111)` : `color-mix(in srgb, ${c} ${t === 'dark' ? 17 : 42}%, #fff)`;
  node.style.setProperty('--c-line', line);
  node.style.setProperty('--tint', tint);
}
function drawFlip() { $('flip').setAttribute('aria-pressed', isDark()); }
$('flip').onclick = () => {
  document.documentElement.toggleAttribute('data-dark');
  try { localStorage.setItem('dark', isDark()); } catch { /* 無痕模式 */ }
  document.querySelector('[name=theme-color]').content = isDark() ? '#111111' : '#ffffff';
  for (const node of document.querySelectorAll('[data-tone]')) tone(node);
  drawFlip();
};
drawFlip();

function bookNode(i, label, ...faces) {
  const node = el('button', { className: 'book', onclick: () => tapBook(i) }, ...faces);
  node.setAttribute('aria-label', label);
  return node;
}

function drawShelf() {
  items = [...books.filter((b) => b.status !== '已讀完'), null, ...books.filter((b) => b.status === '已讀完')];
  const slots = items.map((book, i) => {
    if (!book) {
      return el('div', { className: 'slot new', style: '--t:38px;--tall:.9' }, bookNode(i, '加入新書',
        el('span', { className: 'face spine' }, icon('plus')), el('span', { className: 'face front' }, icon('plus'))));
    }
    const h = hash(book.id);
    const thick = 34 + Math.min(book.days ?? 0, 12) * 2; // 讀得越多天越厚
    const tall = 0.9 + (h % 5) * 0.025;
    const n = [...book.title].length;
    const node = bookNode(i, book.title,
      el('span', { className: 'face spine' }, el('b', { textContent: book.title })),
      el('span', { className: 'face front' }, el('b', { textContent: book.title }), el('small', { textContent: book.author }),
        cards.some((c) => c.bookId === book.id && c.state !== 'saved') && el('i', { className: 'ribbon' })));
    const slot = el('div', { className: 'slot' }, node);
    paint(slot, book);
    slot.style.setProperty('--t', `${thick}px`);
    slot.style.setProperty('--tall', tall);
    slot.style.setProperty('--fs', n <= 6 ? `min(38px, calc(var(--bh)*${(tall * 0.7 / (n * 1.1)).toFixed(3)}))` : n <= 12 ? '28px' : '22px');
    slot.style.setProperty('--ss', `min(${Math.round(thick * 0.5)}px, calc((var(--bh)*${tall} - 44px)/${(n * 1.08).toFixed(2)}))`);
    return slot;
  });
  slots[items.indexOf(null) + 1]?.classList.add('gap'); // 讀完的書隔開放
  for (const slot of slots) slot.setAttribute('role', 'listitem');
  $('shelf').replaceChildren(...slots);
  goTo(Math.min(centre, items.length - 1), 'instant');
}

const middle = (slot) => slot.offsetLeft + slot.offsetWidth / 2 - $('shelf').clientWidth / 2;
function goTo(i, behavior = 'smooth') {
  $('shelf').scrollTo({ left: middle($('shelf').children[i]), behavior });
  if (behavior === 'instant') turn();
}
function tapBook(i) {
  if (i !== centre) return goTo(i);
  if (items[i]) openBook(items[i]); else $('add').showModal();
}

// 滑到中間的書轉成正面，兩旁的露出書背。
let latestTimer;
function turn() {
  const shelf = $('shelf');
  const slots = [...shelf.children];
  if (!slots.length || !shelf.clientWidth) return;
  const x = shelf.scrollLeft;
  const mids = slots.map(middle);
  const width = slots[0].querySelector('.front').offsetWidth;
  let best = 0;
  slots.forEach((slot, i) => {
    if (Math.abs(mids[i] - x) < Math.abs(mids[best] - x)) best = i;
    const near = mids[i] > x ? mids[i] - (mids[i - 1] ?? mids[i] - 50) : (mids[i + 1] ?? mids[i] + 50) - mids[i];
    const d = Math.max(-1, Math.min(1, (mids[i] - x) / near));
    const p = Math.abs(d) < 0.04 ? 0 : Math.abs(d) > 0.96 ? 1 : Math.abs(d); // 捲動位置會差半個像素
    const t = slot.offsetWidth - 3;
    // 書轉動時的平面投影：封面變窄多少，書背就露出多少
    const cos = Math.cos((p * Math.PI) / 2), sin = Math.sin((p * Math.PI) / 2);
    const left = Math.sign(d) * p * ((width - t) / 2 + 12) - (width * cos + t * sin) / 2;
    const [spine, front] = slot.firstChild.children;
    front.style.transform = `translateX(${left}px) scaleX(${cos})`;
    spine.style.transform = `translateX(${left + width * cos}px) scaleX(${sin})`;
    front.style.visibility = cos < 0.01 ? 'hidden' : '';
    spine.style.visibility = sin < 0.01 ? 'hidden' : '';
    slot.style.zIndex = Math.round(10 - p * 10);
  });
  if (best === centre && !$('latest').dataset.stale) return;
  if (best !== centre) greeting = null;
  centre = best;
  delete $('latest').dataset.stale;
  $('latest').hidden = true;
  if (items[best]) store.set('last', items[best].id);
  drawLatest();
  clearTimeout(latestTimer);
  latestTimer = setTimeout(() => items[best] && !records[items[best].id] && loadRecords(items[best]), 350);
}
let ticking = false;
$('shelf').addEventListener('scroll', () => {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => { ticking = false; turn(); });
}, { passive: true });
addEventListener('resize', () => { if (!open && books.length) goTo(centre, 'instant'); });

// 打開網站先遇到一句以前記過的；開始滑書之後，改成中間那本最近的一句。
let greeting; // undefined＝還沒挑，null＝不再顯示
function pickGreeting() {
  if (greeting !== undefined) return;
  const today = new Date().toLocaleDateString('sv-SE');
  const old = everything().filter((x) => x.r.date && x.r.date < today);
  if (old.length) greeting = old[Math.floor(Math.random() * old.length)];
}
function drawLatest() {
  pickGreeting();
  const book = items[centre];
  const last = records[book?.id]?.findLast((r) => r.kind === 'quote');
  const shown = greeting ?? (last && { r: last, book });
  $('latest').hidden = !shown;
  if (!shown) return;
  $('latest-text').textContent = shown.r.text;
  $('latest-from').textContent = greeting ? `${shown.book.title}　${shown.r.date.replaceAll('-', '.')}` : '';
  $('latest').onclick = () => openBook(shown.book, true, shown.r.id);
}
const everything = () => books.flatMap((book) => (records[book.id] ?? []).map((r) => ({ r, book })));

function setBooks(list) {
  if (JSON.stringify(list) === JSON.stringify(books) && $('shelf').children.length) return;
  const id = store.get('last', null);
  books = list;
  store.set('books', books);
  centre = placeOf(id);
  $('latest').dataset.stale = '1';
  if (!open) drawShelf();
}
function placeOf(id) {
  const order = [...books.filter((b) => b.status !== '已讀完'), null, ...books.filter((b) => b.status === '已讀完')];
  return Math.max(0, order.findIndex((b) => b?.id === id));
}
// 只重讀在 Notion 有變動的書，一本一本來。
async function refreshRecords() {
  const seen = store.get('seen', {});
  for (const book of books) {
    if (records[book.id] && seen[book.id] === book.edited) continue;
    if (!(await loadRecords(book))) return;
    seen[book.id] = book.edited;
    store.set('seen', seen);
  }
}
function changeBook(book) {
  books = books.map((b) => (b.id === book.id ? book : b));
  store.set('books', books);
  if (open?.id === book.id) { open = book; drawHead(); }
}
async function loadBooks() {
  try { setBooks((await api('GET', '/books')).books); notice(''); refreshRecords(); } catch (e) { if (e.message !== 'passcode') notice(say(e)); }
}
const notice = (text) => { $('notice').textContent = text; };

// ---------- 一本書 ----------

function setRecords(bookId, list) {
  if (JSON.stringify(records[bookId]) === JSON.stringify(list)) return; // 沒變就不重畫，標亮的句子才不會被洗掉
  records[bookId] = list;
  store.set('records', records);
  if (open?.id === bookId) drawRecords();
  else if (!open) drawLatest();
}
async function loadRecords(book) {
  try {
    setRecords(book.id, (await api('GET', `/records?book=${book.id}`)).records);
    return true;
  } catch (e) { if (open) notice(say(e)); return false; }
}
function drawRecords() {
  const days = [];
  for (const r of records[open.id] ?? []) {
    let day = days.find((d) => d.date === r.date);
    if (!day) days.push(day = { date: r.date, items: [] });
    day.items.push(r);
  }
  $('records').replaceChildren(...days.reverse().map(({ date, items }) => el('section', { className: 'day' },
    el('h2', { textContent: date.replaceAll('-', '.') }),
    ...items.map((r) => {
      const meta = [r.page && `p.${r.page}`, ...(r.tags ?? []).map((t) => `#${t}`)].filter(Boolean).join('　');
      const node = el(r.kind === 'quote' ? 'blockquote' : 'p', { className: `entry ${r.kind}`, tabIndex: 0, onclick: () => editRecord(r) }, r.text,
        r.thought && el('div', { className: 'thought', textContent: r.thought }), el('small', {}, el('span', { textContent: meta }), icon('pen')));
      node.setAttribute('role', 'button');
      node.dataset.id = r.id;
      node.onkeydown = (e) => { if (e.key === 'Enter') editRecord(r); };
      return node;
    }))));
  drawEmpty();
}
function drawEmpty() {
  $('empty').hidden = !open || !records[open.id] || records[open.id].length > 0 || $('cards').children.length > 0;
}

// 封面放大成書頁的頁首；不支援的瀏覽器直接切換。
async function morph(change, before, after) {
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion:reduce)').matches) return change();
  const face = () => $('shelf').children[centre]?.querySelector('.front');
  if (before) face()?.style.setProperty('view-transition-name', 'book');
  const t = document.startViewTransition(() => {
    face()?.style.removeProperty('view-transition-name');
    change();
    if (after) face()?.style.setProperty('view-transition-name', 'book');
  });
  await t.finished.catch(() => {});
  face()?.style.removeProperty('view-transition-name');
}
function drawHead() {
  paint($('book-view'), open);
  $('book-title').textContent = open.title;
  $('book-author').textContent = open.author;
  $('done').setAttribute('aria-pressed', open.status === '已讀完');
}
function openBook(book, push = true, recordId = null) {
  if (push) history.pushState({ book: book.id }, '');
  morph(() => {
    open = book;
    notice('');
    drawHead();
    $('cards').replaceChildren();
    for (const c of cards.filter((x) => x.bookId === book.id).reverse()) draw(c);
    drawRecords();
    $('shelf-view').hidden = true;
    $('book-view').hidden = false;
    scrollTo(0, 0);
    const target = recordId && document.querySelector(`[data-id="${CSS.escape(recordId)}"]`);
    if (target) { target.scrollIntoView({ block: 'center' }); target.classList.add('flash'); }
  }, true, false);
  loadRecords(book);
}
function closeBook() {
  morph(() => {
    cards = cards.filter((c) => c.state !== 'saved');
    centre = placeOf(open.id);
    greeting = null;
    open = null;
    notice('');
    $('book-view').hidden = true;
    $('cards').replaceChildren();
    $('shelf-view').hidden = false;
    $('latest').dataset.stale = '1';
    drawShelf();
  }, false, true);
}
$('back').onclick = () => history.back();
$('done').onclick = async () => {
  const button = $('done');
  button.disabled = true;
  try { changeBook(await api('POST', '/book', { id: open.id, done: open.status !== '已讀完' })); notice(''); } catch (e) { notice(say(e)); }
  button.disabled = false;
};
const isEnter = (e) => e.key === 'Enter' && !e.isComposing && e.keyCode !== 229; // 選注音候選字的 Enter 不算
$('name').onclick = () => {
  $('rename-title').value = open.title;
  $('rename-author').value = open.author;
  $('rename-error').textContent = '';
  $('renamer').showModal();
  document.activeElement?.blur();
  grow($('rename-title'));
};
$('rename-title').oninput = (e) => grow(e.target);
$('rename-title').onkeydown = (e) => { if (isEnter(e)) { e.preventDefault(); $('rename-author').focus(); } };
$('rename-form').onsubmit = async (e) => {
  e.preventDefault();
  const title = $('rename-title').value.replace(/\s+/g, ' ').trim();
  const author = $('rename-author').value.trim();
  if (!title) return $('rename-title').focus();
  if (title === open.title && author === open.author) return $('renamer').close();
  const button = e.target.querySelector('.save');
  button.disabled = true;
  try { changeBook(await api('POST', '/book', { id: open.id, title, author })); $('renamer').close(); } catch (err) { $('rename-error').textContent = say(err); }
  button.disabled = false;
};
addEventListener('popstate', (e) => {
  $('renamer').close();
  const book = books.find((b) => b.id === e.state?.book);
  if (book) openBook(book, false); else if (open) closeBook();
});

// ---------- 新書 ----------

$('add').onclick = (e) => { if (e.target === $('add')) $('add').close(); };
$('new-book').onsubmit = async (e) => {
  e.preventDefault();
  const button = e.target.querySelector('button');
  button.disabled = true;
  try {
    const book = await api('POST', '/books', { title: $('new-title').value, author: $('new-author').value, color: newColor });
    newColor = undefined;
    $('add').removeAttribute('style');
    e.target.reset();
    $('add').close();
    store.set('last', book.id);
    setBooks([book, ...books]);
  } catch (err) { $('add-error').textContent = say(err); }
  button.disabled = false;
};
let newColor;
async function readCover(file) {
  const box = document.querySelector('.cover-shot');
  box.classList.add('busy');
  $('add-error').textContent = '';
  try {
    const photo = await toJpeg(file);
    newColor = await coverColor(photo);
    paint($('add'), { id: '', color: newColor });
    const r = await api('POST', '/cover', base64(photo));
    $('new-title').value = r.title;
    $('new-author').value = r.author;
  } catch (err) { $('add-error').textContent = say(err); }
  box.classList.remove('busy');
}

for (const id of ['camera', 'library', 'cover', 'recolor']) {
  $(id).onchange = async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (!files.length) return;
    if (id === 'cover') return readCover(files[0]);
    if (id === 'recolor') {
      try { changeBook(await api('POST', '/book', { id: open.id, color: await coverColor(await toJpeg(files[0])) })); notice(''); } catch (err) { notice(say(err)); }
      return;
    }
    const book = open ?? items[centre];
    if (!book) { $('add').showModal(); return readCover(files[0]); } // 停在空白書上拍照＝拍新書封面
    if (!open) openBook(book);
    addPhotos(files, book);
  };
}

// ---------- 改一句 ----------

let editing = null; // { r, bookId, tags }
const grow = (t) => { t.style.height = 'auto'; t.style.height = `${t.scrollHeight}px`; };
for (const id of ['edit-text', 'edit-thought']) $(id).addEventListener('input', (e) => grow(e.target));
const allTags = () => [...new Set(everything().flatMap(({ r }) => r.tags ?? []))];
const cleanTag = (t) => t.replace(/[\s#＃]+/g, '').slice(0, 30);

function editRecord(r) {
  if (!r.id) return;
  editing = { r, bookId: open.id, tags: [...(r.tags ?? [])] };
  paint($('editor'), open);
  $('edit-text').value = r.text;
  $('edit-thought').value = r.thought ?? '';
  $('edit-page').value = r.page;
  $('edit-tag').value = '';
  $('edit-error').textContent = '';
  $('edit-more').hidden = r.kind !== 'quote';
  askDelete(false);
  drawTags();
  $('editor').showModal();
  document.activeElement?.blur(); // 先看，要改再點，不要一打開就跳鍵盤
  grow($('edit-text'));
  grow($('edit-thought'));
}
function drawTags() {
  $('edit-tags').replaceChildren(...[...new Set([...allTags(), ...editing.tags])].map((t) => {
    const on = editing.tags.includes(t);
    const chip = el('button', { type: 'button', className: 'chip', textContent: `#${t}`, onclick: () => {
      editing.tags = on ? editing.tags.filter((x) => x !== t) : [...editing.tags, t];
      drawTags();
    } });
    chip.setAttribute('aria-pressed', on);
    return chip;
  }));
}
function addTag() {
  const t = cleanTag($('edit-tag').value);
  $('edit-tag').value = '';
  if (t && !editing.tags.includes(t)) editing.tags.push(t);
  drawTags();
}
$('edit-tag').onkeydown = (e) => { if (isEnter(e)) { e.preventDefault(); addTag(); } };
$('edit-tag').onblur = addTag;

$('editor-form').onsubmit = async (e) => {
  e.preventDefault();
  addTag();
  const { r, bookId, tags } = editing;
  const next = { text: $('edit-text').value.trim(), page: $('edit-page').value.replace(/[\s#]+/g, ''), tags, thought: $('edit-thought').value.trim() };
  if (!next.text) return;
  const edited = next.text !== r.text || next.page !== r.page || next.tags.join() !== (r.tags ?? []).join();
  const rethought = next.thought !== (r.thought ?? '');
  if (!edited && !rethought) return $('editor').close();
  await working(async () => {
    const { thoughtId } = await api('POST', '/record', { bookId, id: r.id, thoughtId: r.thoughtId || undefined,
      edit: edited ? { text: next.text, page: next.page, tags } : undefined, thought: rethought ? next.thought : undefined });
    setRecords(bookId, records[bookId].map((x) => (x.id === r.id ? { ...x, ...next, thoughtId } : x)));
  });
};
function askDelete(sure) {
  $('edit-delete').dataset.sure = sure ? '1' : '';
  $('edit-delete').querySelector('span').textContent = sure ? '確定刪除' : '';
  $('edit-delete').setAttribute('aria-label', sure ? '確定刪除' : '刪除這句');
}
$('edit-delete').onclick = () => {
  if (!$('edit-delete').dataset.sure) return askDelete(true);
  const { r, bookId } = editing;
  working(async () => {
    await api('POST', '/undo', { blockIds: [r.id, r.thoughtId].filter(Boolean) });
    setRecords(bookId, records[bookId].filter((x) => x.id !== r.id));
  });
};
async function working(task) {
  const buttons = $('editor').querySelectorAll('button');
  buttons.forEach((b) => { b.disabled = true; });
  try { await task(); $('editor').close(); } catch (e) { $('edit-error').textContent = say(e); }
  buttons.forEach((b) => { b.disabled = false; });
}

// ---------- 找句子 ----------

$('find').onclick = () => { $('query').value = ''; $('search').showModal(); find(); };
$('query').oninput = () => find();
$('search-form').onsubmit = (e) => { e.preventDefault(); $('query').blur(); };
let searchId = 0;
function find() {
  searchId++; // 還在路上的主題結果作廢
  const q = $('query').value.trim();
  const tag = /^[#＃]/.test(q) ? cleanTag(q) : '';
  $('search-error').textContent = '';
  $('theme').hidden = !q || !!tag;
  $('theme').disabled = false;
  $('theme').classList.remove('busy');
  $('theme').textContent = `找和「${q}」有關的`;
  $('all-tags').replaceChildren(...(q ? [] : allTags().map((t) => el('button', { className: 'chip', textContent: `#${t}`, onclick: () => { $('query').value = `#${t}`; find(); } }))));
  const low = q.toLowerCase();
  drawHits(!q ? [] : everything().filter(({ r }) => (tag ? (r.tags ?? []).some((t) => t.startsWith(tag))
    : [r.text, r.thought].some((x) => x?.toLowerCase().includes(low)))));
}
function drawHits(hits) {
  $('results').replaceChildren(...hits.map(({ r, book }) => {
    const node = el('button', { className: 'hit', onclick: () => { $('search').close(); openBook(book, open?.id !== book.id, r.id); } },
      el('span', { textContent: r.text }), r.thought && el('em', { textContent: r.thought }),
      el('small', { textContent: [book.title, r.page && `p.${r.page}`].filter(Boolean).join('　') }));
    paint(node, book);
    return node;
  }));
}
$('theme').onclick = async () => {
  const mine = searchId;
  const all = everything();
  if (!all.length) return;
  $('theme').disabled = true;
  $('theme').classList.add('busy');
  $('query').blur();
  try {
    // 只送句子，不送自己寫的想法
    const { ids } = await api('POST', '/theme', { theme: $('query').value.trim(), texts: all.map(({ r }) => r.text) });
    if (mine !== searchId) return;
    $('search-error').textContent = ids.length ? '' : '沒有相關的句子';
    $('theme').hidden = true;
    drawHits(ids.map((i) => all[i]));
  } catch (e) { if (mine === searchId) { $('search-error').textContent = say(e); $('theme').disabled = false; } }
  if (mine === searchId) $('theme').classList.remove('busy');
};
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close();

// ---------- 通關碼 ----------

function askPasscode() { if (!$('login').open) { for (const d of document.querySelectorAll('dialog[open]')) d.close(); $('login').showModal(); } }
$('login').oncancel = (e) => e.preventDefault();
$('login-form').onsubmit = async (e) => {
  e.preventDefault();
  store.set('pass', $('passcode').value.trim());
  $('login-error').textContent = '';
  try {
    if (/[^\x21-\x7e]/.test(store.get('pass', ''))) throw new Error('passcode'); // 標頭只能放英數符號
    setBooks((await api('GET', '/books')).books);
    $('login').close();
    notice('');
    refreshRecords();
  } catch (err) { $('login-error').textContent = say(err); }
};

// 掃 QR code 登入：通關碼放在 # 後面，不會送到網頁伺服器，讀完就從網址拿掉。
const key = new URLSearchParams(location.hash.slice(1)).get('k');
if (key) { store.set('pass', key); history.replaceState(null, '', location.pathname + location.search); }

$('demo-tag').hidden = !DEMO;
history.replaceState(null, '');
centre = placeOf(store.get('last', null));
$('latest').dataset.stale = '1';
if (books.length) drawShelf();
if (!DEMO && !store.get('pass', '')) askPasscode(); else loadBooks();
