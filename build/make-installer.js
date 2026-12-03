'use strict';
// Builds dist/Discordify-Setup-<version>.exe:
//   1. electron-builder packages the Windows app into dist/win-unpacked (afterPack embeds icon/version)
//   2. makensis compiles build/installer.nsi (works natively on Windows, Linux and macOS — no Wine)
const { execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const root = path.join(__dirname, '..');
const { version } = require(path.join(root, 'package.json'));
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });

try {
  execFileSync('makensis', ['-VERSION'], { stdio: 'ignore', shell: process.platform === 'win32' });
} catch {
  console.error('makensis not found. Install NSIS: https://nsis.sourceforge.io (Windows), `apt install nsis` (Linux) or `brew install makensis` (macOS).');
  process.exit(1);
}

run('npx', ['electron-builder', '--win', '--x64', '--dir']);
// exact uninstall list so the uninstaller never wipes an arbitrary folder
const unpacked = path.join(root, 'dist', 'win-unpacked');
const lines = fs.readdirSync(unpacked, { withFileTypes: true }).map((e) =>
  e.isDirectory() ? `  RMDir /r "$INSTDIR\\${e.name}"` : `  Delete "$INSTDIR\\${e.name}"`);
fs.writeFileSync(path.join(__dirname, 'uninstall-list.nsh'), lines.join('\n') + '\n');

run('makensis', ['-V2', `-DVERSION=${version}`, path.join('build', 'installer.nsi')]);

const out = path.join(root, 'dist', `Discordify-Setup-${version}.exe`);
console.log(`\n✔ Installer: ${out} (${(fs.statSync(out).size / 1048576).toFixed(1)} MB)`);
