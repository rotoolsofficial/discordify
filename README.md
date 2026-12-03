# Discordify

Drop an image and pick a server. It becomes a Discord emoji.

## Setup (once)
1. Go to https://discord.com/developers/applications, then **New Application**, then the **Bot** tab, then **Reset Token**. Copy the token.
2. Run the app:
   ```bash
   npm install
   npm start
   ```
3. Paste the token into the welcome screen. It's encrypted with your OS keychain through Electron `safeStorage`.
4. Click **Invite bot to a server**. The invite asks for the *Manage Expressions* permission. Then press refresh.

## Usage
- Drag and drop, browse, or paste (`Ctrl+V`) an image (PNG, JPG, GIF or WEBP).
- Choose **Fit** or **Crop**. Images are resized to 128×128 PNG. GIFs up to 256 KB stay animated.
- Edit the name if you want. It's filled in from the file name.
- Select one or more servers. Each shows how many emoji slots are used.
- Click **Add emoji** (or press `Ctrl+Enter`).

## Removing emojis
Hover over a server and click the grid icon to open its emoji manager. Search or filter by Static or GIF. Click the trash icon on an emoji, then click **Delete?** within 3 seconds to confirm. Emojis managed by integrations, like Twitch, can't be deleted, so they don't get a trash icon.

## Build the Windows installer (Discordify-Setup-x.y.z.exe)
You need NSIS's `makensis` command: on Windows install it from https://nsis.sourceforge.io, on Linux run `apt install nsis`, on macOS run `brew install makensis`. Wine isn't needed.
```bash
npm run dist:win
```
The installer ends up in `dist/`. It installs for the current user only and doesn't ask for admin rights. It adds Start Menu and desktop shortcuts and an Apps & features uninstall entry.
