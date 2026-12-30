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
      .map(([title, days], i) => ({ id: `demo${i}`, title, author: '示範作者', days })) };
  }
  if (path === '/books') return { id: String(Date.now()), days: 0, ...body };
  if (path === '/cover') return { title: '新的一本書', author: '示範作者' };
  if (path === '/save') return { date: '2026-12-30', blockIds: body.quotes.map(() => crypto.randomUUID()) };
  if (path === '/undo') return { ok: true };
  if (path.startsWith('/records')) {
    if (/demo[56]$/.test(path)) return { records: [] };
    return { records: [
      { id: '1', date: '2026-12-02', kind: 'quote', text: '走得慢的人，會先看見影子轉彎。', page: '18' },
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
        ...r.blockIds.map((id, i) => ({ id, date: r.date, kind: 'quote', text: texts[i], page: card.page.trim() }))]);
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
    await api('POST', '/undo', { blockIds: card.blockIds });
    setRecords(card.bookId, (records[card.bookId] ?? []).filter((r) => !card.blockIds.includes(r.id)));
    Object.assign(card, { state: 'ready', error: '' });
    persist();
  } catch (e) { card.error = say(e); }
  draw(card);
}

// ---------- 書櫃 ----------

const COLORS = [['#1f5a41', '#fff'], ['#23395b', '#fff'], ['#8f2d3b', '#fff'], ['#d6b13f', '#111'], ['#5d4a73', '#fff'], ['#c8c5bd', '#111'], ['#262626', '#fff'], ['#56788a', '#fff'], ['#b4c8ae', '#111']];
let books = store.get('books', []);
let records = store.get('records', {}); // 先顯示上次看到的，再換成最新的
let open = null; // 翻開的書
let centre = 0;

const hash = (s) => [...s].reduce((h, ch) => (Math.imul(h, 295) + ch.charCodeAt(0)) >>> 0, 7);
function paint(node, book) {
  const [c, ink] = COLORS[hash(book.id) % COLORS.length];
  node.style.setProperty('--c', c);
  node.style.setProperty('--ink', ink);
  node.style.setProperty('--tint', `color-mix(in srgb, ${c} ${ink === '#fff' ? 17 : 42}%, #fff)`);
  node.style.setProperty('--c-line', c);
}

function bookNode(i, label, ...faces) {
  const node = el('button', { className: 'book', onclick: () => tapBook(i) }, ...faces);
  node.setAttribute('aria-label', label);
  return node;
}

function drawShelf() {
  const slots = books.map((book, i) => {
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
  const add = bookNode(books.length, '加入新書',
    el('span', { className: 'face spine' }, icon('plus')), el('span', { className: 'face front' }, icon('plus')));
  const addSlot = el('div', { className: 'slot new', style: '--t:38px;--tall:.9' }, add);
  for (const s of [...slots, addSlot]) s.setAttribute('role', 'listitem');
  $('shelf').replaceChildren(...slots, addSlot);
  goTo(Math.min(centre, books.length), 'instant');
}

const middle = (slot) => slot.offsetLeft + slot.offsetWidth / 2 - $('shelf').clientWidth / 2;
function goTo(i, behavior = 'smooth') {
  $('shelf').scrollTo({ left: middle($('shelf').children[i]), behavior });
  if (behavior === 'instant') turn();
}
function tapBook(i) {
  if (i !== centre) return goTo(i);
  if (books[i]) openBook(books[i]); else $('add').showModal();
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
  centre = best;
  delete $('latest').dataset.stale;
  $('latest').hidden = true;
  if (books[best]) store.set('last', books[best].id);
  drawLatest();
  clearTimeout(latestTimer);
  latestTimer = setTimeout(() => books[best] && loadRecords(books[best]), 350);
}
let ticking = false;
$('shelf').addEventListener('scroll', () => {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => { ticking = false; turn(); });
}, { passive: true });
addEventListener('resize', () => { if (!open && books.length) goTo(centre, 'instant'); });

function drawLatest() {
  const last = records[books[centre]?.id]?.findLast((r) => r.kind === 'quote');
  $('latest').hidden = !last;
  if (last) $('latest-text').textContent = last.text;
}
$('latest').onclick = () => openBook(books[centre]);

function setBooks(list) {
  if (JSON.stringify(list) === JSON.stringify(books) && $('shelf').children.length) return;
  const id = store.get('last', null);
  books = list;
  store.set('books', books);
  centre = Math.max(0, books.findIndex((b) => b.id === id));
  $('latest').dataset.stale = '1';
  if (!open) drawShelf();
}
async function loadBooks() {
  try { setBooks((await api('GET', '/books')).books); notice(''); } catch (e) { if (e.message !== 'passcode') notice(say(e)); }
}
const notice = (text) => { $('notice').textContent = text; };

// ---------- 一本書 ----------

function setRecords(bookId, list) {
  records[bookId] = list;
  store.set('records', records);
  if (open?.id === bookId) drawRecords();
  else if (!open && books[centre]?.id === bookId) drawLatest();
}
async function loadRecords(book) {
  try { setRecords(book.id, (await api('GET', `/records?book=${book.id}`)).records); } catch (e) { if (open) notice(say(e)); }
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
    ...items.map((r) => el(r.kind === 'quote' ? 'blockquote' : 'p', { className: r.kind, textContent: r.text },
      r.page && el('small', { textContent: `p.${r.page}` }))))));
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
function openBook(book, push = true) {
  if (push) history.pushState({ book: book.id }, '');
  morph(() => {
    open = book;
    notice('');
    paint($('book-view'), book);
    $('book-title').textContent = book.title;
    $('book-author').textContent = book.author;
    $('cards').replaceChildren();
    for (const c of cards.filter((x) => x.bookId === book.id).reverse()) draw(c);
    drawRecords();
    $('shelf-view').hidden = true;
    $('book-view').hidden = false;
    scrollTo(0, 0);
  }, true, false);
  loadRecords(book);
}
function closeBook() {
  morph(() => {
    cards = cards.filter((c) => c.state !== 'saved');
    centre = Math.max(0, books.findIndex((b) => b.id === open.id));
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
addEventListener('popstate', (e) => {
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
    const book = await api('POST', '/books', { title: $('new-title').value, author: $('new-author').value });
    e.target.reset();
    $('add').close();
    store.set('last', book.id);
    setBooks([book, ...books]);
  } catch (err) { $('add-error').textContent = say(err); }
  button.disabled = false;
};
async function readCover(file) {
  const box = document.querySelector('.cover-shot');
  box.classList.add('busy');
  $('add-error').textContent = '';
  try {
    const r = await api('POST', '/cover', base64(await toJpeg(file)));
    $('new-title').value = r.title;
    $('new-author').value = r.author;
  } catch (err) { $('add-error').textContent = say(err); }
  box.classList.remove('busy');
}

for (const id of ['camera', 'library', 'cover']) {
  $(id).onchange = (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (!files.length) return;
    if (id === 'cover') return readCover(files[0]);
    const book = open ?? books[centre];
    if (!book) { $('add').showModal(); return readCover(files[0]); } // 停在空白書上拍照＝拍新書封面
    if (!open) openBook(book);
    addPhotos(files, book);
  };
}

// ---------- 通關碼 ----------

function askPasscode() { if (!$('login').open) { if ($('add').open) $('add').close(); $('login').showModal(); } }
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
  } catch (err) { $('login-error').textContent = say(err); }
};

// 掃 QR code 登入：通關碼放在 # 後面，不會送到網頁伺服器，讀完就從網址拿掉。
const key = new URLSearchParams(location.hash.slice(1)).get('k');
if (key) { store.set('pass', key); history.replaceState(null, '', location.pathname + location.search); }

$('demo-tag').hidden = !DEMO;
history.replaceState(null, '');
centre = Math.max(0, books.findIndex((b) => b.id === store.get('last', null)));
$('latest').dataset.stale = '1';
if (books.length) drawShelf();
if (!DEMO && !store.get('pass', '')) askPasscode(); else loadBooks();
