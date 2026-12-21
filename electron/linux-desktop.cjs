const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');

const APP_ID = 'com.canvascritique.app';
const ICON_NAME = 'canvascritique';
const APP_NAME = 'Canvas Critique';
const APP_COMMENT = 'A desktop application for handwritten practice and AI feedback.';
const ICON_SIZES = [48, 128, 256, 512];

function quoteExecArg(value) {
  if (!/[ \t\n"'\\><~|&;$*?#()`]/.test(value)) return value;
  return `"${value.replace(/(["`$\\])/g, '\\$1')}"`;
}

function desktopEntry(appImagePath) {
  return [
    '[Desktop Entry]',
    `Name=${APP_NAME}`,
    `Comment=${APP_COMMENT}`,
    `Exec=${quoteExecArg(appImagePath)} --no-sandbox %U`,
    `Icon=${ICON_NAME}`,
    'Terminal=false',
    'Type=Application',
    'Categories=Education;',
    `StartupWMClass=${APP_ID}`,
    'StartupNotify=true',
    ''
  ].join('\n');
}

function writeIfChanged(filePath, contents) {
  const buffer = Buffer.isBuffer(contents) ? contents : Buffer.from(contents, 'utf8');
  try {
    if (fs.readFileSync(filePath).equals(buffer)) return false;
  } catch {}
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, buffer);
  return true;
}

function refreshDesktopDatabase(appsDir) {
  try {
    const child = spawn('update-desktop-database', [appsDir], { stdio: 'ignore', detached: true });
    child.on('error', () => {});
    child.unref();
  } catch {}
}

function ensureLinuxDesktopIntegration({ appImagePath, icon, xdgDataHome, homeDir }) {
  if (!appImagePath || !icon || icon.isEmpty()) return false;
  try {
    const dataHome = xdgDataHome || path.join(homeDir, '.local', 'share');
    const appsDir = path.join(dataHome, 'applications');
    let changed = false;
    for (const size of ICON_SIZES) {
      const iconFile = path.join(dataHome, 'icons', 'hicolor', `${size}x${size}`, 'apps', `${ICON_NAME}.png`);
      changed = writeIfChanged(iconFile, icon.resize({ width: size }).toPNG()) || changed;
    }
    const desktopChanged = writeIfChanged(path.join(appsDir, `${APP_ID}.desktop`), desktopEntry(appImagePath));
    if (desktopChanged) refreshDesktopDatabase(appsDir);
    return changed || desktopChanged;
  } catch {
    return false;
  }
}

module.exports = { APP_ID, ensureLinuxDesktopIntegration };
