// electron scripts/make-icon.cjs : renders resources/icons/icon.svg to icon.png (512 px) for the Windows build.
const { app, BrowserWindow } = require('electron');
const { readFileSync, writeFileSync } = require('node:fs');
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 512, height: 512, show: false, frame: false, transparent: true, webPreferences: { offscreen: true } });
  const svg = readFileSync('resources/icons/icon.svg', 'utf8');
  const painted = new Promise((r) => win.webContents.on('paint', (_e, _d, image) => { if (!image.isEmpty()) r(image); }));
  await win.loadURL('data:text/html,' + encodeURIComponent(`<style>body{margin:0;overflow:hidden}svg{display:block;width:512px;height:512px}</style>${svg}`));
  await painted; await new Promise((r) => setTimeout(r, 300));
  writeFileSync('resources/icons/icon.png', (await win.webContents.capturePage()).resize({ width: 512, height: 512 }).toPNG());
  app.quit();
});
