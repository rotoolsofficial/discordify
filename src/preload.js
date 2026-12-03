'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('discordify', {
  status: () => ipcRenderer.invoke('auth:status'),
  connect: (token) => ipcRenderer.invoke('auth:connect', token),
  logout: () => ipcRenderer.invoke('auth:logout'),
  guilds: () => ipcRenderer.invoke('guilds:list'),
  guildInfo: (id) => ipcRenderer.invoke('guilds:info', id),
  createEmoji: (payload) => ipcRenderer.invoke('emoji:create', payload),
  listEmojis: (guildId) => ipcRenderer.invoke('emoji:list', guildId),
  deleteEmoji: (payload) => ipcRenderer.invoke('emoji:delete', payload),
  invite: () => ipcRenderer.invoke('app:invite'),
  open: (url) => ipcRenderer.invoke('app:open', url),
  win: {
    minimize: () => ipcRenderer.send('win:minimize'),
    maximize: () => ipcRenderer.send('win:maximize'),
    close: () => ipcRenderer.send('win:close'),
  },
});
