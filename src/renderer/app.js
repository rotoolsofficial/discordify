'use strict';
/* global discordify */

const MAX_BYTES = 256 * 1024;
const EMOJI_SIZE = 128;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const state = {
  file: null,
  sourceUri: null,     // original file as data URI
  sourceImg: null,     // HTMLImageElement of the source
  dataUri: null,       // final payload sent to Discord
  animated: false,
  fit: 'contain',
  guilds: [],
  selected: new Set(),
  info: new Map(),     // guildId -> { limit, static, animated, names }
  connected: false,
  busy: false,
};

/* ================= helpers ================= */
const el = {
  dropzone: $('#dropzone'), fileInput: $('#fileInput'), previewImg: $('#previewImg'), fileMeta: $('#fileMeta'),
  clearBtn: $('#clearBtn'), tools: $('#tools'), fitMode: $('#fitMode'), animToggle: $('#animToggle'), keepAnim: $('#keepAnim'),
  name: $('#emojiName'), nameWrap: $('.name-input'), nameHint: $('#nameHint'),
  guildList: $('#guildList'), refresh: $('#refreshGuilds'), invite: $('#inviteBtn'), upload: $('#uploadBtn'),
  chat: $('.chat-preview'), emoName: $('.emo-name'),
  modal: $('#authModal'), token: $('#tokenInput'), connect: $('#connectBtn'), authError: $('#authError'),
  logout: $('#logoutBtn'), closeModal: $('#closeModal'),
  botChip: $('#botChip'), botAvatar: $('#botAvatar'), botName: $('#botName'),
};

const fmtBytes = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const dataUriBytes = (uri) => Math.floor((uri.length - uri.indexOf(',') - 1) * 0.75);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function sanitizeName(raw) {
  let n = String(raw).replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32);
  if (n.length < 2) n = (n + 'emoji').slice(0, 32);
  return n;
}

function toast(msg, type = 'info', img) {
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  const icon = img ? `<img src="${img}" alt="">` : `<span class="t-icon">${type === 'ok' ? '✅' : type === 'err' ? '⚠️' : '💡'}</span>`;
  t.innerHTML = `${icon}<span>${escapeHtml(msg)}</span>`;
  $('#toasts').appendChild(t);
  setTimeout(() => { t.classList.add('out'); t.addEventListener('animationend', () => t.remove()); }, type === 'err' ? 5200 : 3400);
}

/* ================= window controls ================= */
$$('[data-win]').forEach((b) => b.addEventListener('click', () => discordify.win[b.dataset.win]()));
$$('[data-open]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); discordify.open(a.dataset.open); }));

/* ================= image loading ================= */
function readAsDataURL(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(file);
  });
}
function loadImage(src) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('Could not decode image'));
    img.src = src;
  });
}

async function loadFile(file) {
  if (!file || !/^image\/(png|jpeg|gif|webp)$/.test(file.type)) {
    toast('Please use a PNG, JPG, GIF or WEBP image.', 'err');
    return;
  }
  try {
    state.file = file;
    state.sourceUri = await readAsDataURL(file);
    state.sourceImg = await loadImage(state.sourceUri);
  } catch (e) {
    toast(e.message, 'err');
    return clearImage();
  }

  const isGif = file.type === 'image/gif';
  el.animToggle.classList.toggle('hidden', !isGif);
  el.keepAnim.disabled = false;
  el.keepAnim.checked = isGif;
  if (isGif && file.size > MAX_BYTES) {
    el.keepAnim.checked = false;
    el.keepAnim.disabled = true;
    toast(`GIF is ${fmtBytes(file.size)} (max 256 KB) — converted to a still image.`, 'info');
  }

  if (!el.name.value || el.name.dataset.auto === '1') {
    el.name.value = sanitizeName(file.name || 'pasted_emoji');
    el.name.dataset.auto = '1';
  }

  el.dropzone.classList.remove('has-image');
  void el.dropzone.offsetWidth; // restart pop animation
  await render();
  el.dropzone.classList.add('has-image');
  el.tools.classList.remove('disabled');
  validate();
}

async function render() {
  const img = state.sourceImg;
  if (!img) return;
  const keepGif = state.file.type === 'image/gif' && el.keepAnim.checked && state.file.size <= MAX_BYTES;
  el.fitMode.classList.toggle('disabled', keepGif);
  el.fitMode.style.opacity = keepGif ? '.4' : '';
  el.fitMode.style.pointerEvents = keepGif ? 'none' : '';

  if (keepGif) {
    state.dataUri = state.sourceUri;
    state.animated = true;
  } else {
    const c = document.createElement('canvas');
    c.width = c.height = EMOJI_SIZE;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    const { naturalWidth: w, naturalHeight: h } = img;
    const scale = state.fit === 'cover' ? Math.max(EMOJI_SIZE / w, EMOJI_SIZE / h) : Math.min(EMOJI_SIZE / w, EMOJI_SIZE / h);
    const dw = w * scale, dh = h * scale;
    ctx.drawImage(img, (EMOJI_SIZE - dw) / 2, (EMOJI_SIZE - dh) / 2, dw, dh);
    let uri = c.toDataURL('image/png');
    if (dataUriBytes(uri) > MAX_BYTES) uri = c.toDataURL('image/webp', 0.9);
    state.dataUri = uri;
    state.animated = false;
  }

  el.previewImg.src = state.dataUri;
  $$('.chat-preview .emo').forEach((i) => { i.src = state.dataUri; });
  el.chat.classList.remove('has-emoji');
  void el.chat.offsetWidth;
  el.chat.classList.add('has-emoji');
  const { naturalWidth: w, naturalHeight: h } = img;
  el.fileMeta.textContent = `${w}×${h} · ${fmtBytes(state.file.size)} → ${fmtBytes(dataUriBytes(state.dataUri))}${state.animated ? ' · animated' : ''}`;
}

function clearImage() {
  Object.assign(state, { file: null, sourceUri: null, sourceImg: null, dataUri: null, animated: false });
  el.dropzone.classList.remove('has-image');
  el.chat.classList.remove('has-emoji');
  el.tools.classList.add('disabled');
  el.animToggle.classList.add('hidden');
  el.fileInput.value = '';
  if (el.name.dataset.auto === '1') el.name.value = '';
  validate();
}

/* dropzone events */
el.dropzone.addEventListener('click', (e) => {
  if (state.file || e.target.closest('#clearBtn')) return;
  el.fileInput.click();
});
el.dropzone.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && !state.file) el.fileInput.click(); });
el.fileInput.addEventListener('change', () => loadFile(el.fileInput.files[0]));
el.clearBtn.addEventListener('click', (e) => { e.stopPropagation(); clearImage(); });

let dragDepth = 0;
window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; el.dropzone.classList.add('dragging'); });
window.addEventListener('dragleave', (e) => { e.preventDefault(); if (--dragDepth <= 0) { dragDepth = 0; el.dropzone.classList.remove('dragging'); } });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault(); dragDepth = 0; el.dropzone.classList.remove('dragging');
  const f = [...(e.dataTransfer?.files || [])].find((x) => x.type.startsWith('image/'));
  if (f) loadFile(f); else toast('That was not an image.', 'err');
});
window.addEventListener('paste', (e) => {
  if (e.target === el.token) return;
  const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
  if (item) {
    e.preventDefault();
    const f = item.getAsFile();
    loadFile(new File([f], 'pasted_emoji.' + (f.type.split('/')[1] || 'png'), { type: f.type }));
  }
});

/* fit mode segmented control */
function moveGlider() {
  const active = $('button.active', el.fitMode);
  const g = $('.seg-glider', el.fitMode);
  g.style.width = `${active.offsetWidth}px`;
  g.style.transform = `translateX(${active.offsetLeft - 4}px)`;
}
$$('button', el.fitMode).forEach((b) => b.addEventListener('click', () => {
  $$('button', el.fitMode).forEach((x) => x.classList.toggle('active', x === b));
  state.fit = b.dataset.fit;
  moveGlider();
  render();
}));
el.keepAnim.addEventListener('change', render);
requestAnimationFrame(moveGlider);
window.addEventListener('resize', moveGlider);

/* ================= name validation ================= */
el.name.addEventListener('input', () => {
  const cleaned = el.name.value.replace(/[^A-Za-z0-9_]/g, '_');
  if (cleaned !== el.name.value) {
    const pos = el.name.selectionStart;
    el.name.value = cleaned;
    el.name.setSelectionRange(pos, pos);
  }
  el.name.dataset.auto = '0';
  validate();
});

function validate() {
  const name = el.name.value;
  el.emoName.textContent = `:${name || 'emoji'}:`;
  let msg = '2–32 characters · letters, numbers, underscores';
  let cls = '';
  const nameOk = /^[A-Za-z0-9_]{2,32}$/.test(name);
  if (name && !nameOk) { msg = 'Name must be at least 2 characters.'; cls = 'err'; }
  else if (nameOk) {
    const clashes = [...state.selected].filter((id) => state.info.get(id)?.names.includes(name))
      .map((id) => state.guilds.find((g) => g.id === id)?.name);
    if (clashes.length) { msg = `:${name}: already exists in ${clashes.join(', ')}`; cls = 'warn'; }
    const full = [...state.selected].filter((id) => {
      const i = state.info.get(id);
      return i && (state.animated ? i.animated : i.static) >= i.limit;
    });
    if (full.length) { msg = `No ${state.animated ? 'animated' : 'static'} slots left in ${full.length} selected server(s)`; cls = 'err'; }
  }
  el.nameHint.textContent = msg;
  el.nameHint.className = `hint ${cls}`;
  el.nameWrap.classList.toggle('invalid', !!name && !nameOk);

  const n = state.selected.size;
  el.upload.disabled = state.busy || !state.dataUri || !nameOk || n === 0 || cls === 'err';
  if (!state.busy) {
    $('.cta-label', el.upload).textContent = !state.dataUri ? 'Drop an image to start'
      : n === 0 ? 'Pick a server'
      : n === 1 ? 'Add emoji to server' : `Add emoji to ${n} servers`;
  }
}

/* ================= guilds ================= */
function guildInitials(name) {
  return name.split(/\s+/).map((w) => w[0]).join('').slice(0, 3).toUpperCase();
}

function renderGuilds() {
  const list = el.guildList;
  list.innerHTML = '';
  if (!state.guilds.length) {
    list.innerHTML = `<div class="empty-state"><div class="big">🤖</div><b>Your bot isn't in any servers yet</b><span>Invite it below, then hit refresh.</span></div>`;
    return;
  }
  const sorted = [...state.guilds].sort((a, b) => b.canManage - a.canManage || a.name.localeCompare(b.name));
  sorted.forEach((g, i) => {
    const b = document.createElement('button');
    b.className = 'guild';
    b.style.setProperty('--i', i);
    b.disabled = !g.canManage;
    b.dataset.id = g.id;
    b.innerHTML = `
      <div class="g-icon">${g.icon ? `<img src="${g.icon}" alt="">` : escapeHtml(guildInitials(g.name))}</div>
      <div class="g-info">
        <div class="g-name">${escapeHtml(g.name)}</div>
        <div class="g-sub">${g.canManage ? 'Click to select' : 'Missing “Manage Expressions” permission'}</div>
        <div class="g-meter"><i></i></div>
      </div>
      <div class="g-check"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>`;
    if (!g.canManage) $('.g-meter', b).remove();
    b.addEventListener('click', () => toggleGuild(g.id, b));
    list.appendChild(b);
    if (state.selected.has(g.id)) b.classList.add('selected');
    if (state.info.has(g.id)) paintInfo(g.id);
  });
}

function paintInfo(id) {
  const b = $(`.guild[data-id="${id}"]`, el.guildList);
  const info = state.info.get(id);
  if (!b || !info) return;
  const used = state.animated ? info.animated : info.static;
  const kind = state.animated ? 'animated' : 'static';
  $('.g-sub', b).textContent = `${used} / ${info.limit} ${kind} slots used`;
  const meter = $('.g-meter', b);
  if (meter) {
    meter.classList.add('ready');
    meter.classList.toggle('full', used >= info.limit);
    requestAnimationFrame(() => { $('i', meter).style.width = `${Math.min(100, (used / info.limit) * 100)}%`; });
  }
}

async function toggleGuild(id, btn) {
  if (state.busy) return;
  btn.classList.remove('done');
  if (state.selected.has(id)) { state.selected.delete(id); btn.classList.remove('selected'); }
  else { state.selected.add(id); btn.classList.add('selected'); }
  validate();
  if (!state.info.has(id)) await refreshInfo(id);
}

async function refreshInfo(id) {
  const r = await discordify.guildInfo(id);
  if (r.ok) { state.info.set(id, r.data); paintInfo(id); validate(); }
}

async function loadGuilds() {
  el.refresh.classList.add('spinning');
  el.guildList.innerHTML = Array.from({ length: 4 }, () => '<div class="skeleton"></div>').join('');
  const r = await discordify.guilds();
  await sleep(250);
  el.refresh.classList.remove('spinning');
  if (!r.ok) {
    el.guildList.innerHTML = `<div class="empty-state"><div class="big">😵</div><b>Couldn't load servers</b><span>${escapeHtml(r.error)}</span></div>`;
    return;
  }
  state.guilds = r.data;
  const ids = new Set(r.data.map((g) => g.id));
  state.selected = new Set([...state.selected].filter((id) => ids.has(id)));
  state.info.clear();
  const manageable = r.data.filter((g) => g.canManage);
  if (manageable.length === 1 && state.selected.size === 0) state.selected.add(manageable[0].id);
  renderGuilds();
  state.selected.forEach((id) => refreshInfo(id));
  validate();
}
el.refresh.addEventListener('click', loadGuilds);
el.invite.addEventListener('click', async () => {
  const r = await discordify.invite();
  if (r.ok) toast('Invite page opened in your browser — refresh here when done.', 'info');
  else toast(r.error, 'err');
});
window.addEventListener('focus', () => { if (state.connected && !state.busy && !state.guilds.length) loadGuilds(); });

/* ================= upload ================= */
el.upload.addEventListener('click', upload);
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !el.upload.disabled) upload();
});

async function upload() {
  if (el.upload.disabled) return;
  state.busy = true;
  el.upload.disabled = true;
  el.upload.classList.add('loading');

  const name = el.name.value;
  const targets = [...state.selected];
  const okNames = [];

  for (const id of targets) {
    const g = state.guilds.find((x) => x.id === id);
    const r = await discordify.createEmoji({ guildId: id, name, image: state.dataUri });
    const btn = $(`.guild[data-id="${id}"]`, el.guildList);
    if (r.ok) {
      okNames.push(g?.name ?? 'your server');
      btn?.classList.add('done');
      const info = state.info.get(id);
      if (info) { info[r.data.animated ? 'animated' : 'static']++; info.names.push(r.data.name); paintInfo(id); }
    } else {
      toast(`${g?.name ?? 'Server'}: ${r.error}`, 'err');
    }
  }

  el.upload.classList.remove('loading');
  if (okNames.length) {
    el.upload.classList.add('success');
    burstConfetti();
    toast(okNames.length === 1 ? `:${name}: is live in ${okNames[0]}!` : `:${name}: added to ${okNames.length} servers!`, 'ok', state.dataUri);
    await sleep(1700);
    el.upload.classList.remove('success');
  }
  state.busy = false;
  validate();
}

/* ================= confetti ================= */
const cv = $('#confetti');
const cx = cv.getContext('2d');
let parts = [];
let raf = 0;
function burstConfetti() {
  const dpr = window.devicePixelRatio || 1;
  cv.width = innerWidth * dpr; cv.height = innerHeight * dpr;
  cx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const r = el.upload.getBoundingClientRect();
  const ox = r.left + r.width / 2, oy = r.top;
  const colors = ['#5865f2', '#8b5cf6', '#ec4899', '#23a55a', '#fee75c', '#ffffff'];
  const emoji = new Image(); emoji.src = state.dataUri;
  for (let i = 0; i < 140; i++) {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.6;
    const v = 8 + Math.random() * 11;
    parts.push({
      x: ox, y: oy, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
      w: 6 + Math.random() * 6, h: 3 + Math.random() * 5, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4,
      color: colors[i % colors.length], life: 1, img: i % 12 === 0 ? emoji : null,
    });
  }
  if (!raf) raf = requestAnimationFrame(tick);
}
function tick() {
  cx.clearRect(0, 0, innerWidth, innerHeight);
  parts = parts.filter((p) => p.life > 0 && p.y < innerHeight + 40);
  for (const p of parts) {
    p.vy += 0.32; p.vx *= 0.985; p.vy *= 0.985;
    p.x += p.vx; p.y += p.vy; p.rot += p.vr; p.life -= 0.006;
    cx.save(); cx.globalAlpha = Math.max(0, Math.min(1, p.life * 1.5));
    cx.translate(p.x, p.y); cx.rotate(p.rot);
    if (p.img && p.img.complete) cx.drawImage(p.img, -12, -12, 24, 24);
    else { cx.fillStyle = p.color; cx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); }
    cx.restore();
  }
  raf = parts.length ? requestAnimationFrame(tick) : 0;
  if (!raf) cx.clearRect(0, 0, innerWidth, innerHeight);
}

/* ================= auth ================= */
function openModal(canClose) {
  el.modal.classList.add('open');
  el.logout.classList.toggle('hidden', !canClose);
  el.closeModal.classList.toggle('hidden', !canClose);
  el.authError.textContent = '';
  el.token.value = '';
  setTimeout(() => el.token.focus(), 300);
}
function closeModal() { el.modal.classList.remove('open'); }

function setBot(bot) {
  state.connected = true;
  el.botName.textContent = bot.global_name || bot.username;
  el.botAvatar.src = bot.avatar
    ? `https://cdn.discordapp.com/avatars/${bot.id}/${bot.avatar}.png?size=64`
    : `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(bot.id) >> 22n) % 6n)}.png`;
  el.botChip.classList.remove('hidden');
}

async function connect() {
  const token = el.token.value.trim();
  if (!token) { el.authError.textContent = 'Paste your bot token first.'; return; }
  el.connect.classList.add('loading'); el.connect.disabled = true;
  const r = await discordify.connect(token);
  el.connect.classList.remove('loading'); el.connect.disabled = false;
  if (!r.ok) { el.authError.textContent = r.error; return; }
  el.token.value = '';
  setBot(r.data.bot);
  closeModal();
  toast(`Connected as ${r.data.bot.username} 🎉`, 'ok');
  loadGuilds();
}
el.connect.addEventListener('click', connect);
el.token.addEventListener('keydown', (e) => { if (e.key === 'Enter') connect(); });
el.botChip.addEventListener('click', () => openModal(true));
el.closeModal.addEventListener('click', closeModal);
el.logout.addEventListener('click', async () => {
  await discordify.logout();
  Object.assign(state, { connected: false, guilds: [], selected: new Set() });
  state.info.clear();
  el.botChip.classList.add('hidden');
  el.guildList.innerHTML = '';
  openModal(false);
  validate();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && el.modal.classList.contains('open') && state.connected) closeModal();
});

/* ================= boot ================= */
(async function boot() {
  el.tools.classList.add('disabled');
  validate();
  const r = await discordify.status();
  if (r.ok && r.data.connected) {
    setBot(r.data.bot);
    loadGuilds();
  } else {
    if (!r.ok) toast(r.error, 'err');
    openModal(false);
  }
})();
