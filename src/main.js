'use strict';
const { app, BrowserWindow, ipcMain, safeStorage, shell } = require('electron');
const path = require('path');
const fs = require('fs');

const API = 'https://discord.com/api/v10';
const MANAGE_EXPRESSIONS = 1n << 30n; // MANAGE_GUILD_EXPRESSIONS
const ADMINISTRATOR = 1n << 3n;
const EMOJI_LIMITS = [50, 100, 150, 250]; // per boost tier, static & animated each

let win;

/* ---------------- config / token storage ---------------- */
const configPath = () => path.join(app.getPath('userData'), 'config.json');

function readConfig() {
  try { return JSON.parse(fs.readFileSync(configPath(), 'utf8')); } catch { return {}; }
}
function writeConfig(cfg) {
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(cfg, null, 2), { mode: 0o600 });
}
function getToken() {
  const cfg = readConfig();
  if (!cfg.token) return null;
  try {
    return cfg.encrypted
      ? safeStorage.decryptString(Buffer.from(cfg.token, 'base64'))
      : cfg.token;
  } catch { return null; }
}
function saveToken(token) {
  const cfg = readConfig();
  if (safeStorage.isEncryptionAvailable()) {
    cfg.token = safeStorage.encryptString(token).toString('base64');
    cfg.encrypted = true;
  } else {
    cfg.token = token;
    cfg.encrypted = false;
  }
  writeConfig(cfg);
}
function clearToken() {
  const cfg = readConfig();
  delete cfg.token; delete cfg.encrypted;
  writeConfig(cfg);
}

/* ---------------- Discord REST ---------------- */
const ERROR_HINTS = {
  50013: 'The bot is missing the "Manage Expressions" permission in this server.',
  30008: 'This server has no free emoji slots left.',
  50035: 'Discord rejected the emoji (bad name or image too large — max 256 KB).',
  50001: 'The bot has no access to this server.',
  10004: 'Server not found — is the bot still in it?',
  10014: 'That emoji no longer exists.',
};

async function discord(method, route, body, tokenOverride, attempt = 0) {
  const token = tokenOverride || getToken();
  if (!token) throw new Error('No bot token configured.');

  const headers = {
    Authorization: `Bot ${token}`,
    'User-Agent': 'DiscordBot (https://github.com/discordify, 1.0.0)',
  };
  // Only declare JSON when there is a body: Discord answers an empty body that
  // claims to be JSON (e.g. on DELETE) with 400 "invalid JSON".
  if (body !== undefined && body !== null) headers['Content-Type'] = 'application/json';

  const res = await fetch(API + route, {
    method,
    headers,
    body: body !== undefined && body !== null ? JSON.stringify(body) : undefined,
  });

  if (res.status === 429 && attempt < 3) {
    const data = await res.json().catch(() => ({}));
    const wait = Math.ceil((data.retry_after ?? 1) * 1000);
    await new Promise((r) => setTimeout(r, wait));
    return discord(method, route, body, tokenOverride, attempt + 1);
  }

  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401) throw new Error('Invalid bot token.');
    const hint = data && ERROR_HINTS[data.code];
    const detail = data?.errors ? JSON.stringify(data.errors).slice(0, 200) : '';
    throw new Error(hint || `${data?.message || res.statusText} (HTTP ${res.status}) ${detail}`.trim());
  }
  return data;
}

function canManageEmojis(guild) {
  if (guild.owner) return true;
  try {
    const p = BigInt(guild.permissions ?? 0);
    return (p & ADMINISTRATOR) !== 0n || (p & MANAGE_EXPRESSIONS) !== 0n;
  } catch { return false; }
}

/* IPC wrapper: always resolve to { ok, data } | { ok:false, error } */
function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try { return { ok: true, data: await fn(...args) }; }
    catch (err) { return { ok: false, error: err?.message || String(err) }; }
  });
}

handle('auth:status', async () => {
  if (!getToken()) return { connected: false };
  const bot = await discord('GET', '/users/@me');
  return { connected: true, bot };
});

handle('auth:connect', async (token) => {
  token = String(token || '').trim().replace(/^Bot\s+/i, '');
  if (token.length < 50) throw new Error('That does not look like a bot token.');
  const bot = await discord('GET', '/users/@me', null, token);
  if (!bot.bot) throw new Error('This is not a bot token. Create a bot in the Developer Portal.');
  saveToken(token);
  return { connected: true, bot };
});

handle('auth:logout', async () => { clearToken(); return true; });

handle('guilds:list', async () => {
  const guilds = await discord('GET', '/users/@me/guilds');
  return guilds.map((g) => ({
    id: g.id,
    name: g.name,
    icon: g.icon ? `https://cdn.discordapp.com/icons/${g.id}/${g.icon}.png?size=96` : null,
    canManage: canManageEmojis(g),
  }));
});

handle('guilds:info', async (guildId) => {
  if (!/^\d{5,25}$/.test(String(guildId))) throw new Error('Bad guild id');
  const g = await discord('GET', `/guilds/${guildId}`);
  const limit = EMOJI_LIMITS[g.premium_tier] ?? 50;
  const emojis = g.emojis || [];
  return {
    limit,
    static: emojis.filter((e) => !e.animated).length,
    animated: emojis.filter((e) => e.animated).length,
    names: emojis.map((e) => e.name),
  };
});

handle('emoji:create', async ({ guildId, name, image }) => {
  if (!/^\d{5,25}$/.test(String(guildId))) throw new Error('Bad guild id');
  if (!/^[A-Za-z0-9_]{2,32}$/.test(name)) throw new Error('Name must be 2–32 letters, numbers or underscores.');
  if (!/^data:image\/(png|jpeg|gif|webp);base64,/.test(image)) throw new Error('Unsupported image format.');
  const bytes = Math.floor((image.length - image.indexOf(',') - 1) * 0.75);
  if (bytes > 256 * 1024) throw new Error('Image is larger than 256 KB.');
  const emoji = await discord('POST', `/guilds/${guildId}/emojis`, { name, image });
  return {
    id: emoji.id,
    name: emoji.name,
    animated: !!emoji.animated,
    url: `https://cdn.discordapp.com/emojis/${emoji.id}.${emoji.animated ? 'gif' : 'png'}`,
  };
});

handle('emoji:list', async (guildId) => {
  if (!/^\d{5,25}$/.test(String(guildId))) throw new Error('Bad guild id');
  const emojis = await discord('GET', `/guilds/${guildId}/emojis`);
  return emojis.map((e) => ({
    id: e.id,
    name: e.name,
    animated: !!e.animated,
    managed: !!e.managed, // integration-managed (e.g. Twitch) emojis can't be deleted
    url: `https://cdn.discordapp.com/emojis/${e.id}.${e.animated ? 'gif' : 'png'}?size=96`,
    by: e.user ? (e.user.global_name || e.user.username) : null,
  }));
});

handle('emoji:delete', async ({ guildId, emojiId }) => {
  if (!/^\d{5,25}$/.test(String(guildId)) || !/^\d{5,25}$/.test(String(emojiId))) throw new Error('Bad id');
  await discord('DELETE', `/guilds/${guildId}/emojis/${emojiId}`);
  return true;
});

handle('app:invite', async () => {
  const bot = await discord('GET', '/users/@me');
  const url = `https://discord.com/oauth2/authorize?client_id=${bot.id}&scope=bot&permissions=${MANAGE_EXPRESSIONS}`;
  await shell.openExternal(url);
  return url;
});

const ALLOWED_EXTERNAL = ['https://discord.com/', 'https://discord.com/developers/'];
handle('app:open', async (url) => {
  if (!ALLOWED_EXTERNAL.some((p) => String(url).startsWith(p))) throw new Error('Blocked URL');
  await shell.openExternal(url);
  return true;
});

ipcMain.on('win:minimize', () => win?.minimize());
ipcMain.on('win:maximize', () => (win?.isMaximized() ? win.unmaximize() : win?.maximize()));
ipcMain.on('win:close', () => win?.close());

/* ---------------- window ---------------- */
function createWindow() {
  win = new BrowserWindow({
    width: 1040,
    height: 700,
    minWidth: 880,
    minHeight: 600,
    frame: false,
    backgroundColor: '#0b0c14',
    show: false,
    title: 'Discordify',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
