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
  await new Promise((r) => setTimeout(r, path === '/page' ? 1800 : 350));
  if (path === '/books' && !body) return { books: [{ id: 'a', title: '夜裡的房間', author: '示範' }, { id: 'b', title: '慢慢走', author: '示範' }] };
  if (path === '/books') return { id: String(Date.now()), ...body };
  if (path === '/cover') return { title: '新的一本書', author: '示範作者' };
  if (path === '/save') return { blockIds: ['x'] };
  if (path === '/undo') return { ok: true };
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
let book = store.get('book', null);
const persist = () => store.set('cards', cards.filter((c) => c.state === 'ready' || c.state === 'saving')
  .map(({ id, page, sentences, bookId, bookTitle }) => ({ id, page, sentences, bookId, bookTitle, state: 'ready' })));

let queue = Promise.resolve(); // 一次送一張，免得撞到每分鐘上限
function addPhotos(files) {
  for (const file of files) {
    const card = { id: crypto.randomUUID(), state: 'reading', bookId: book.id, bookTitle: book.title, file };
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
  $('empty').hidden = cards.length > 0;
}

function draw(card) {
  const node = el('article', { id: card.id, className: `card ${card.state}` });
  if (card.state === 'reading' || card.state === 'failed') {
    const photo = el('div', { className: 'photo' }, card.photo && el('img', { src: card.photo, alt: '' }));
    node.append(photo);
    if (card.state === 'failed') {
      node.append(el('div', { className: 'bar' },
        el('span', { className: 'error page', textContent: card.error }),
        iconButton('x', '丟掉這張', () => drop(card)),
        iconButton('retry', '再試一次', () => { card.state = 'reading'; draw(card); read(card); })));
    }
  } else if (card.state === 'saved') {
    node.append(icon('check'), el('p', { textContent: card.picked.join('') }),
      iconButton('undo', '復原', (e) => undo(card, e.currentTarget)));
  } else {
    drawText(card, node);
  }
  const old = $(card.id);
  if (old) old.replaceWith(node); else $('cards').prepend(node);
  $('empty').hidden = true;
}

function drawText(card, node) {
  const text = el('div', { className: 'text' });
  const save = el('button', { className: 'save' });
  const count = el('span');
  save.append(icon('check'), count);
  save.setAttribute('aria-label', '存進 Notion');
  const refresh = () => {
    const n = card.sentences.filter((s) => s.pick).length;
    count.textContent = n;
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
      card.picked = quotes.map((s) => s.text.trim());
      card.blockIds = (await api('POST', '/save', { bookId: card.bookId, page: card.page, quotes: card.picked })).blockIds;
      Object.assign(card, { state: 'saved', error: '' });
    } catch (e) { Object.assign(card, { state: 'ready', error: say(e) }); }
    persist();
    draw(card);
  };
  refresh();
  const other = card.bookId !== book?.id && el('p', { className: 'page', style: 'color:var(--dim)', textContent: card.bookTitle });
  node.append(...[other, text, el('div', { className: 'bar' }, el('label', { className: 'page' }, 'p.', page),
    iconButton('x', '丟掉這張', () => drop(card)), pen, save), error].filter(Boolean));
}

async function undo(card, button) {
  button.disabled = true;
  try {
    await api('POST', '/undo', { blockIds: card.blockIds });
    Object.assign(card, { state: 'ready', error: '' });
    persist();
    draw(card);
  } catch (e) { button.disabled = false; button.previousSibling.textContent = say(e); }
}

// ---------- 書 ----------

let pending = null; // 沒選書就先拍了，選完接著讀
function setBook(b) {
  book = b;
  store.set('book', b);
  $('book-title').textContent = b.title;
  $('books').close();
  if (pending) { addPhotos(pending); pending = null; }
}
async function openBooks() {
  $('books-error').textContent = '';
  if (!$('books').open) $('books').showModal();
  try {
    const { books } = await api('GET', '/books');
    $('book-list').replaceChildren(...books.map((b) => {
      const btn = el('button', { onclick: () => setBook(b) }, el('span', { textContent: b.title }), el('small', { textContent: b.author }));
      btn.setAttribute('aria-current', b.id === book?.id);
      return btn;
    }));
  } catch (e) { $('books-error').textContent = say(e); }
}
$('book').onclick = openBooks;
$('books').onclick = (e) => { if (e.target === $('books')) $('books').close(); };
$('books').onclose = () => { if (!book) pending = null; };
$('new-book').onsubmit = async (e) => {
  e.preventDefault();
  const button = e.submitter ?? e.target.querySelector('button');
  button.disabled = true;
  try {
    setBook(await api('POST', '/books', { title: $('new-title').value, author: $('new-author').value }));
    e.target.reset();
  } catch (err) { $('books-error').textContent = say(err); }
  button.disabled = false;
};
$('cover').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const box = document.querySelector('.cover');
  box.classList.add('busy');
  $('books-error').textContent = '';
  try {
    const r = await api('POST', '/cover', base64(await toJpeg(file)));
    $('new-title').value = r.title;
    $('new-author').value = r.author;
  } catch (err) { $('books-error').textContent = say(err); }
  box.classList.remove('busy');
};

for (const id of ['camera', 'library']) {
  $(id).onchange = (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (!files.length) return;
    if (book) addPhotos(files); else { pending = files; openBooks(); }
  };
}

// ---------- 通關碼 ----------

function askPasscode() { if (!$('login').open) { $('books').close(); $('login').showModal(); } }
$('login').oncancel = (e) => e.preventDefault();
$('login-form').onsubmit = async (e) => {
  e.preventDefault();
  store.set('pass', $('passcode').value.trim());
  $('login-error').textContent = '';
  try {
    if (/[^\x21-\x7e]/.test(store.get('pass', ''))) throw new Error('passcode'); // 標頭只能放英數符號
    await api('GET', '/books');
    $('login').close();
    if (!book) openBooks();
  } catch (err) { $('login-error').textContent = say(err); }
};

// 掃 QR code 登入：通關碼放在 # 後面，不會送到網頁伺服器，讀完就從網址拿掉。
const key = new URLSearchParams(location.hash.slice(1)).get('k');
if (key) { store.set('pass', key); history.replaceState(null, '', location.pathname + location.search); }

$('demo-tag').hidden = !DEMO;
if (book) $('book-title').textContent = book.title;
for (const c of [...cards].reverse()) draw(c);
if (!DEMO && !store.get('pass', '')) askPasscode();
