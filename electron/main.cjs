const { app, BrowserWindow, dialog, ipcMain, nativeImage, net, screen, shell } = require('electron');
const path = require('node:path');
const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const { fileURLToPath } = require('node:url');
const BetterSqlite3 = require('better-sqlite3');
const { autoUpdater } = require('electron-updater');
const { migrateTauriData } = require('./migration.cjs');
const { assertSafeSql } = require('./sql-policy.cjs');
const { APP_ID, ensureLinuxDesktopIntegration } = require('./linux-desktop.cjs');

if (process.argv.includes('--dev')) process.env.VITE_DEV_SERVER_URL ||= 'http://127.0.0.1:1420';

const appIcon = nativeImage.createFromPath(path.join(__dirname, '..', 'app-icon.png'));
const DB_NAME = 'canvascritique.db';
const ROOTS = new Set(['data', 'localData']);
const externalFileGrants = new Set();
const activeHttpRequests = new Map();
let mainWindow;
let database;
let shutdownRequested = false;
let shutdownTimer;
let closeInProgress = false;
let pendingUpdateInstall = false;
const windowStateListeners = new Map();

app.setName('Canvas Critique');
app.setDesktopName(APP_ID);
app.setAppUserModelId(APP_ID);
app.setPath('userData', path.join(app.getPath('appData'), 'CanvasCritique'));
if (!app.requestSingleInstanceLock()) app.quit();

const dataDir = app.getPath('userData');
const dbPath = path.join(dataDir, DB_NAME);

function isWithin(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function getRoot(rootName) {
  if (!ROOTS.has(rootName)) throw new Error('Unknown application file area');
  return dataDir;
}

function resolveAppPath(rootName, relativePath) {
  if (typeof relativePath !== 'string' || !relativePath || path.isAbsolute(relativePath)) {
    throw new Error('A relative application path is required');
  }
  const candidate = path.resolve(getRoot(rootName), relativePath);
  if (!isWithin(getRoot(rootName), candidate)) throw new Error('Path is outside the selected application area');
  return candidate;
}

function resolveGrantedPath(filePath, { write = false } = {}) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) throw new Error('An absolute path is required');
  const candidate = path.resolve(filePath);
  if (isWithin(dataDir, candidate)) return candidate;
  const grant = [...externalFileGrants].find((item) => item.path === candidate && (!write || item.write));
  if (!grant) throw new Error('File access was not approved by a dialog');
  return candidate;
}

async function assertNoSymlinkEscape(filePath) {
  const relative = path.relative(dataDir, filePath);
  if (!isWithin(dataDir, filePath)) return;
  let currentPath = dataDir;
  const segments = relative ? relative.split(path.sep) : [];
  for (const segment of ['', ...segments]) {
    if (segment) currentPath = path.join(currentPath, segment);
    try {
      if ((await fs.lstat(currentPath)).isSymbolicLink()) throw new Error('Symbolic links are not permitted inside application data');
    } catch (error) {
      if (error.code === 'ENOENT') break;
      throw error;
    }
  }
}

async function safeWrite(filePath, bytes) {
  if (!(bytes instanceof Uint8Array) && !(bytes instanceof ArrayBuffer)) throw new Error('File contents must be binary data');
  if (bytes.byteLength > 256 * 1024 * 1024) throw new Error('File exceeds the 256 MiB limit');
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, Buffer.from(bytes));
}

async function runDataMigration() {
  const appDataDir = app.getPath('appData');
  const localDataDir = process.platform === 'win32'
    ? (process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local'))
    : (process.env.XDG_DATA_HOME || path.join(app.getPath('home'), '.local', 'share'));
  return migrateTauriData({
    dataDir,
    appId: APP_ID,
    dbName: DB_NAME,
    appDataDir,
    localDataDir,
    homeDir: app.getPath('home'),
    platform: process.platform,
    environment: process.env
  });
}

function openDatabase() {
  if (database) return database;
  for (const filePath of [dataDir, dbPath]) {
    try {
      if (fsSync.lstatSync(filePath).isSymbolicLink()) throw new Error(`Symbolic link is not permitted: ${filePath}`);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  database = new BetterSqlite3(dbPath);
  database.pragma('foreign_keys = ON');
  return database;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 760,
    minHeight: 560,
    title: 'Canvas Critique',
    icon: appIcon.isEmpty() ? undefined : appIcon.resize({ width: 256 }),
    resizable: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (isAllowedRendererUrl(url)) return;
    event.preventDefault();
    if (url.startsWith('https://') || url.startsWith('http://')) void shell.openExternal(url);
  });
  mainWindow.on('close', (event) => {
    if (closeInProgress) return;
    event.preventDefault();
    requestShutdown();
  });

  if (process.env.VITE_DEV_SERVER_URL) mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  else mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

function requestShutdown() {
  if (shutdownRequested || !mainWindow || mainWindow.isDestroyed()) return;
  shutdownRequested = true;
  mainWindow.hide();
  mainWindow.webContents.send('shutdown:requested');
  shutdownTimer = setTimeout(() => {
    closeInProgress = true;
    if (pendingUpdateInstall) autoUpdater.quitAndInstall(false, true);
    else app.quit();
  }, 60_000);
}

function isAllowedRendererUrl(url) {
  if (process.env.VITE_DEV_SERVER_URL) {
    try { if (new URL(url).origin === new URL(process.env.VITE_DEV_SERVER_URL).origin) return true; } catch {}
  }
  try {
    const rendererRoot = path.resolve(__dirname, '..', 'dist');
    const filePath = path.resolve(fileURLToPath(new URL(url)));
    return isWithin(rendererRoot, filePath);
  } catch {
    return false;
  }
}

function handle(channel, callback) {
  ipcMain.handle(channel, (event, ...args) => {
    if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame || !isAllowedRendererUrl(event.senderFrame.url)) {
      throw new Error('Untrusted renderer IPC request');
    }
    return callback(event, ...args);
  });
}

handle('app:paths', () => ({
  userData: dataDir,
  appData: dataDir,
  localData: dataDir,
  downloads: app.getPath('downloads')
}));

handle('dialog:open', async (_event, options = {}) => {
  const properties = [];
  if (options.multiple) properties.push('multiSelections');
  if (options.directory) properties.push('openDirectory');
  else properties.push('openFile');
  const result = await dialog.showOpenDialog(mainWindow, { properties, filters: options.filters || [] });
  if (result.canceled) return null;
  for (const filePath of result.filePaths) externalFileGrants.add({ path: path.resolve(filePath), write: false });
  return options.multiple ? result.filePaths : result.filePaths[0] || null;
});

handle('dialog:save', async (_event, options = {}) => {
  const result = await dialog.showSaveDialog(mainWindow, {
    defaultPath: options.defaultPath,
    filters: options.filters || []
  });
  if (result.canceled || !result.filePath) return null;
  externalFileGrants.add({ path: path.resolve(result.filePath), write: true });
  return result.filePath;
});

handle('file:operation', async (_event, request) => {
  if (!request || typeof request !== 'object') throw new Error('Invalid file request');
  const { operation, root, relativePath } = request;
  let filePath;
  if (typeof request.absolutePath === 'string') filePath = resolveGrantedPath(request.absolutePath, { write: ['write', 'remove', 'rename', 'copy'].includes(operation) });
  else filePath = resolveAppPath(root, relativePath);
  await assertNoSymlinkEscape(filePath);
  switch (operation) {
    case 'read': return new Uint8Array(await fs.readFile(filePath));
    case 'write': return safeWrite(filePath, request.bytes);
    case 'exists':
      try { await fs.access(filePath); return true; } catch { return false; }
    case 'remove': return fs.rm(filePath, { recursive: false });
    case 'mkdir': return fs.mkdir(filePath, { recursive: !!request.recursive });
    case 'list': return (await fs.readdir(filePath, { withFileTypes: true })).map((entry) => ({ name: entry.name, isFile: entry.isFile(), isDirectory: entry.isDirectory() }));
    case 'stat': {
      const info = await fs.stat(filePath);
      return { mtime: info.mtime.toISOString(), size: info.size, isFile: info.isFile(), isDirectory: info.isDirectory() };
    }
    case 'copy': {
      const source = resolveGrantedPath(request.sourcePath);
      await assertNoSymlinkEscape(source);
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      return fs.copyFile(source, filePath);
    }
    case 'rename': {
      const source = resolveGrantedPath(request.sourcePath, { write: true });
      await assertNoSymlinkEscape(source);
      return fs.rename(source, filePath);
    }
    default: throw new Error('File operation is not permitted');
  }
});

handle('db:select', (_event, sql, parameters = []) => {
  assertSafeSql(sql, parameters);
  if (/^\s*VACUUM\b/i.test(sql)) throw new Error('VACUUM does not return rows');
  return openDatabase().prepare(sql).all(...parameters);
});

handle('db:execute', async (_event, sql, parameters = []) => {
  assertSafeSql(sql, parameters);
  if (/^\s*PRAGMA\s+foreign_keys\s*=\s*ON\s*$/i.test(sql)) {
    openDatabase().pragma('foreign_keys = ON');
    return { rowsAffected: 0 };
  }
  if (/^\s*VACUUM\s+INTO\s+/i.test(sql)) {
    const destination = sql.match(/^\s*VACUUM\s+INTO\s+'((?:''|[^'])*)'\s*$/i)?.[1]?.replaceAll("''", "'");
    if (!destination) throw new Error('Invalid database backup destination');
    const allowedDestination = resolveGrantedPath(destination, { write: true });
    await assertNoSymlinkEscape(allowedDestination);
    await openDatabase().backup(allowedDestination);
    return { rowsAffected: 0 };
  }
  const result = openDatabase().prepare(sql).run(...parameters);
  return { rowsAffected: result.changes, lastInsertId: result.lastInsertRowid };
});

handle('db:close', () => {
  if (database) database.close();
  database = null;
});

handle('http:fetch', async (_event, request) => {
  if (!request || typeof request.url !== 'string' || !/^https?:\/\//i.test(request.url) || !/^[0-9a-f-]{36}$/i.test(request.requestId || '')) {
    throw new Error('Only identified HTTP(S) requests are permitted');
  }
  const method = String(request.method || 'GET').toUpperCase();
  if (!/^[A-Z]{3,12}$/.test(method)) throw new Error('Invalid HTTP method');
  const headers = new Headers(request.headers || {});
  const body = request.body ? Buffer.from(request.body) : undefined;
  if (body && body.byteLength > 256 * 1024 * 1024) throw new Error('HTTP request body exceeds the 256 MiB limit');
  if (activeHttpRequests.has(request.requestId)) throw new Error('Duplicate HTTP request id');
  const controller = new AbortController();
  activeHttpRequests.set(request.requestId, controller);
  try {
    const response = await net.fetch(request.url, { method, headers, body, signal: controller.signal });
    const responseLength = Number(response.headers.get('content-length'));
    if (Number.isFinite(responseLength) && responseLength > 512 * 1024 * 1024) throw new Error('HTTP response exceeds the 512 MiB limit');
    const responseBody = new Uint8Array(await response.arrayBuffer());
    if (responseBody.byteLength > 512 * 1024 * 1024) throw new Error('HTTP response exceeds the 512 MiB limit');
    return {
      status: response.status,
      statusText: response.statusText,
      headers: [...response.headers.entries()],
      body: responseBody
    };
  } finally {
    activeHttpRequests.delete(request.requestId);
  }
});

ipcMain.on('http:abort', (event, requestId) => {
  if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame || !isAllowedRendererUrl(event.senderFrame.url)) return;
  if (typeof requestId === 'string') activeHttpRequests.get(requestId)?.abort();
});

handle('window:state', async () => {
  const bounds = mainWindow.getBounds();
  return {
    ...bounds,
    isMaximized: mainWindow.isMaximized(),
    isFullscreen: mainWindow.isFullScreen(),
    zoomLevel: mainWindow.webContents.getZoomFactor()
  };
});
handle('window:restore', async (_event, state) => {
  if (!state || typeof state !== 'object') return;
  const displays = screen.getAllDisplays();
  const x = Number.isFinite(state.x) ? state.x : undefined;
  const y = Number.isFinite(state.y) ? state.y : undefined;
  const visible = x === undefined || y === undefined || displays.some(({ bounds }) => x >= bounds.x && x < bounds.x + bounds.width && y >= bounds.y && y < bounds.y + bounds.height);
  const bounds = {};
  if (visible && x !== undefined && y !== undefined) { bounds.x = x; bounds.y = y; }
  if (Number.isFinite(state.width)) bounds.width = Math.max(760, Math.min(state.width, 10000));
  if (Number.isFinite(state.height)) bounds.height = Math.max(560, Math.min(state.height, 10000));
  if (Object.keys(bounds).length) mainWindow.setBounds(bounds);
  mainWindow.webContents.setZoomFactor(Number.isFinite(state.zoomLevel) ? Math.max(0.5, Math.min(state.zoomLevel, 3)) : 1);
  if (state.isFullscreen) mainWindow.setFullScreen(true);
  else if (state.isMaximized) mainWindow.maximize();
});
handle('window:available-displays', () => screen.getAllDisplays().map(({ bounds }) => ({ position: { x: bounds.x, y: bounds.y }, size: { width: bounds.width, height: bounds.height } })));
handle('window:subscribe-state', (event) => {
  const senderId = event.sender.id;
  if (windowStateListeners.has(senderId)) return;
  const send = () => { if (!event.sender.isDestroyed()) event.sender.send('window:state-changed'); };
  windowStateListeners.set(senderId, { send });
  mainWindow.on('resize', send);
  mainWindow.on('move', send);
  return true;
});
handle('window:unsubscribe-state', (event) => {
  const listeners = windowStateListeners.get(event.sender.id);
  if (listeners && mainWindow) {
    mainWindow.removeListener('resize', listeners.send);
    mainWindow.removeListener('move', listeners.send);
    windowStateListeners.delete(event.sender.id);
  }
});

handle('app:open-external', async (_event, target) => {
  if (typeof target !== 'string') throw new Error('Invalid external target');
  if (/^https?:\/\//i.test(target)) return shell.openExternal(target);
  const filePath = resolveGrantedPath(target);
  await assertNoSymlinkEscape(filePath);
  return shell.openPath(filePath);
});
handle('app:exit-after-sync', () => {
  if (!shutdownRequested) throw new Error('Application exit is only allowed during shutdown');
  clearTimeout(shutdownTimer);
  closeInProgress = true;
  if (pendingUpdateInstall) autoUpdater.quitAndInstall(false, true);
  else app.quit();
});
handle('app:check-update', async () => {
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  const result = await autoUpdater.checkForUpdates();
  return {
    isUpdateAvailable: result?.isUpdateAvailable === true,
    updateInfo: result?.updateInfo ? { version: result.updateInfo.version } : undefined
  };
});
handle('app:download-update', async () => {
  await autoUpdater.downloadUpdate();
});
handle('app:install-update', () => {
  pendingUpdateInstall = true;
  requestShutdown();
});
handle('app:open-release-page', (_event, url) => {
  if (typeof url !== 'string' || !/^https:\/\/github\.com\/Snansidansi\/CanvasCritique\/releases\//.test(url)) throw new Error('Invalid release URL');
  return shell.openExternal(url);
});
autoUpdater.on('download-progress', (progress) => mainWindow?.webContents.send('update:progress', progress));
autoUpdater.on('update-downloaded', () => mainWindow?.webContents.send('update:downloaded'));
autoUpdater.on('error', (error) => mainWindow?.webContents.send('update:error', error.message));

app.whenReady().then(async () => {
  try {
    if (process.platform === 'linux' && process.env.APPIMAGE) {
      ensureLinuxDesktopIntegration({
        appImagePath: path.resolve(process.env.APPIMAGE),
        icon: appIcon,
        xdgDataHome: process.env.XDG_DATA_HOME,
        homeDir: app.getPath('home')
      });
    }
    await fs.mkdir(path.dirname(dataDir), { recursive: true });
    await runDataMigration();
    await fs.mkdir(dataDir, { recursive: true });
    openDatabase();
    createWindow();
  } catch (error) {
    await dialog.showMessageBox({ type: 'error', title: 'Canvas Critique data migration failed', message: error.message, detail: 'No source data was deleted or overwritten. Resolve the conflict and restart the app to retry.' });
    app.quit();
  }
});

app.on('before-quit', (event) => {
  if (!closeInProgress && mainWindow && !mainWindow.isDestroyed()) {
    event.preventDefault();
    requestShutdown();
    return;
  }
  if (database) {
    try { database.close(); } catch {}
    database = null;
  }
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
