const path = require('node:path');
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const crypto = require('node:crypto');
const BetterSqlite3 = require('better-sqlite3');

const ELECTRON_RUNTIME_ENTRIES = new Set([
  'Cache',
  'Code Cache',
  'Crash Reports',
  'Crashpad',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'Dictionaries',
  'GPUCache',
  'GPUPersistentCache',
  'GrShaderCache',
  'IndexedDB',
  'Local State',
  'Local Storage',
  'Network',
  'Preferences',
  'Session Storage',
  'ShaderCache',
  'Shared Dictionary',
  'SharedStorage',
  'SingletonCookie',
  'SingletonLock',
  'SingletonSocket',
  'Trust Tokens',
  'WebStorage',
  'blob_storage',
  'databases',
  'logs'
]);

function isElectronRuntimeEntry(name) {
  return ELECTRON_RUNTIME_ENTRIES.has(name) || name.startsWith('.org.chromium.');
}

function findTauriSources({ appId, dbName, appDataDir, localDataDir, homeDir, platform, environment }) {
  const configBase = platform === 'win32'
    ? (environment.APPDATA || appDataDir)
    : (environment.XDG_CONFIG_HOME || path.join(homeDir, '.config'));
  const localBase = platform === 'win32'
    ? (environment.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local'))
    : (environment.XDG_DATA_HOME || path.join(homeDir, '.local', 'share'));
  const configDirs = [...new Set([
    path.join(configBase, appId),
    path.join(appDataDir, appId),
    path.join(homeDir, '.config', appId)
  ])];
  const localDirs = [...new Set([
    path.join(localBase, appId),
    ...(localDataDir ? [path.join(localDataDir, appId)] : []),
    path.join(appDataDir, appId),
    path.join(homeDir, '.local', 'share', appId)
  ])];
  return { configDirs, localDirs, dbName };
}

async function getLegacyDatabasePath(configDirs, localDirs, dbName) {
  for (const dir of [...configDirs, ...localDirs]) {
    const candidate = path.join(dir, dbName);
    try {
      const info = await fs.lstat(candidate);
      if (info.isSymbolicLink()) throw new Error(`Tauri database is a symbolic link: ${candidate}`);
      if (info.isFile()) return candidate;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
}

async function findLegacyProfileDirectory(configDirs, localDirs) {
  for (const dir of [...configDirs, ...localDirs]) {
    try {
      if ((await fs.stat(dir)).isDirectory()) return dir;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
}

function validateLegacyDatabase(filePath) {
  const source = new BetterSqlite3(filePath, { readonly: true, fileMustExist: true });
  try {
    const integrity = source.pragma('integrity_check');
    if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok') {
      throw new Error('SQLite integrity check failed');
    }
    if (source.pragma('foreign_key_check').length) throw new Error('SQLite foreign-key integrity check failed');
    const tables = new Set(source.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((row) => row.name));
    for (const required of ['profiles', 'projects', 'tasks', 'settings', 'media']) {
      if (!tables.has(required)) throw new Error(`Required table is missing: ${required}`);
    }
    return source.prepare('SELECT id FROM media').all().map((row) => row.id);
  } finally {
    source.close();
  }
}

async function copyDirectoryContents(sourceDir, targetDir) {
  try {
    if ((await fs.lstat(sourceDir)).isSymbolicLink()) throw new Error(`Tauri data directory is a symbolic link: ${sourceDir}`);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  let entries;
  try {
    entries = await fs.readdir(sourceDir, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  await fs.mkdir(targetDir, { recursive: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) throw new Error(`Tauri data contains an unsupported symbolic link: ${entry.name}`);
    const source = path.join(sourceDir, entry.name);
    const target = path.join(targetDir, entry.name);
    if (entry.isDirectory()) await copyDirectoryContents(source, target);
    else if (entry.isFile()) await fs.copyFile(source, target, constants.COPYFILE_EXCL);
  }
}

async function migrateTauriData({ dataDir, appId, dbName, appDataDir, localDataDir, homeDir, platform, environment = process.env }) {
  const sources = findTauriSources({ appId, dbName, appDataDir, localDataDir, homeDir, platform, environment });
  const sourceDatabase = await getLegacyDatabasePath(sources.configDirs, sources.localDirs, dbName);
  const targetDatabase = path.join(dataDir, dbName);
  if (!sourceDatabase) {
    const legacyProfileDirectory = await findLegacyProfileDirectory(sources.configDirs, sources.localDirs);
    if (legacyProfileDirectory) {
      throw new Error(`Tauri profile data was found at ${legacyProfileDirectory}, but ${dbName} is missing. No empty Electron profile was created; the existing files were kept unchanged.`);
    }
    await fs.mkdir(dataDir, { recursive: true });
    return { migrated: false };
  }

  try {
    const targetInfo = await fs.lstat(targetDatabase);
    if (targetInfo.isSymbolicLink()) throw new Error('The Electron database path is a symbolic link; migration was stopped to avoid overwriting another file.');
    if (targetInfo.isFile()) return { migrated: false, reason: 'destination-database-exists' };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  let replaceRuntimeOnlyDirectory = false;
  try {
    const entries = await fs.readdir(dataDir);
    const profileEntries = entries.filter((name) => !isElectronRuntimeEntry(name));
    if (profileEntries.length > 0) {
      throw new Error(`An existing Canvas Critique profile is present at ${dataDir}; Tauri data was not copied over it.`);
    }
    replaceRuntimeOnlyDirectory = true;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const mediaIds = validateLegacyDatabase(sourceDatabase);
  await fs.mkdir(path.dirname(dataDir), { recursive: true });
  const stage = await fs.mkdtemp(`${dataDir}.tauri-migration-`);
  try {
    const source = new BetterSqlite3(sourceDatabase, { readonly: true, fileMustExist: true });
    try {
      await source.backup(path.join(stage, dbName));
    } finally {
      source.close();
    }

    for (const sourceDir of sources.localDirs) {
      await copyDirectoryContents(path.join(sourceDir, 'media'), path.join(stage, 'media'));
      await copyDirectoryContents(path.join(sourceDir, 'canvas_data'), path.join(stage, 'canvas_data'));
    }
    const syncStateDirs = platform === 'win32'
      ? [...sources.configDirs, ...sources.localDirs]
      : [...sources.localDirs, ...sources.configDirs];
    for (const sourceDir of syncStateDirs) {
      try {
        await fs.copyFile(
          path.join(sourceDir, 'canvascritique_sync_state.json'),
          path.join(stage, 'canvascritique_sync_state.json'),
          constants.COPYFILE_EXCL
        );
      } catch (error) {
        if (error.code !== 'ENOENT' && error.code !== 'EEXIST') throw error;
      }
    }

    const stagedDb = new BetterSqlite3(path.join(stage, dbName), { readonly: true, fileMustExist: true });
    try {
      const integrity = stagedDb.pragma('integrity_check');
      if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok') throw new Error('Copied SQLite integrity check failed');
      const stagedMedia = new Set(stagedDb.prepare('SELECT id FROM media').all().map((row) => row.id));
      for (const id of mediaIds) {
        if (typeof id !== 'string' || !id || /[\\/]/.test(id) || id === '.' || id === '..') {
          throw new Error(`Invalid media filename in database: ${id}`);
        }
        if (!stagedMedia.has(id)) throw new Error(`Media reference was lost while copying: ${id}`);
        try {
          await fs.access(path.join(stage, 'media', id));
        } catch {
          throw new Error(`Referenced media file is missing: ${id}`);
        }
      }
    } finally {
      stagedDb.close();
    }

    await fs.writeFile(
      path.join(stage, '.tauri-migration-v1.json'),
      JSON.stringify({ version: 1, source: sourceDatabase, completedAt: new Date().toISOString() }, null, 2),
      { flag: 'wx' }
    );
    let runtimeBackup = null;
    if (replaceRuntimeOnlyDirectory) {
      runtimeBackup = `${dataDir}.tauri-migration-electron-${crypto.randomUUID()}`;
      try {
        await fs.rename(dataDir, runtimeBackup);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        runtimeBackup = null;
      }
    }
    try {
      await fs.rename(stage, dataDir);
    } catch (error) {
      if (runtimeBackup) {
        try { await fs.rename(runtimeBackup, dataDir); } catch {}
      }
      throw error;
    }
    if (runtimeBackup) await fs.rm(runtimeBackup, { recursive: true, force: true });
    return { migrated: true, source: sourceDatabase };
  } catch (error) {
    await fs.rm(stage, { recursive: true, force: true });
    throw new Error(`Tauri data migration failed. Source files were kept unchanged and can be retried. ${error.message}`);
  }
}

module.exports = { findTauriSources, validateLegacyDatabase, migrateTauriData };
