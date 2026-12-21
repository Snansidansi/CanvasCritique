const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const BetterSqlite3 = require('better-sqlite3');
const { findTauriSources, migrateTauriData } = require('../electron/migration.cjs');
const { assertSafeSql } = require('../electron/sql-policy.cjs');

const appId = 'com.canvascritique.app';
const dbName = 'canvascritique.db';

test('discovers the configured Windows roaming database and local media roots', () => {
  const sources = findTauriSources({
    appId,
    dbName,
    appDataDir: 'C:/Users/test/AppData/Roaming',
    localDataDir: 'C:/Users/test/AppData/Local',
    homeDir: 'C:/Users/test',
    platform: 'win32',
    environment: {
      APPDATA: 'C:/Users/test/AppData/Roaming',
      LOCALAPPDATA: 'C:/Users/test/AppData/Local'
    }
  });
  assert.ok(sources.configDirs.includes(path.join('C:/Users/test/AppData/Roaming', appId)));
  assert.ok(sources.localDirs.includes(path.join('C:/Users/test/AppData/Local', appId)));
});

async function createFixture({ withMedia = true } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'canvascritique-migration-'));
  const homeDir = path.join(root, 'home');
  const configBase = path.join(root, 'xdg-config');
  const localBase = path.join(root, 'xdg-data');
  const configDir = path.join(configBase, appId);
  const localDir = path.join(localBase, appId);
  const dataDir = path.join(root, 'electron', 'Canvas Critique');
  await fs.mkdir(configDir, { recursive: true });
  await fs.mkdir(path.join(localDir, 'media'), { recursive: true });
  await fs.mkdir(path.join(localDir, 'canvas_data'), { recursive: true });

  const sourceDbPath = path.join(configDir, dbName);
  const db = new BetterSqlite3(sourceDbPath);
  db.exec(`
    CREATE TABLE profiles (id TEXT PRIMARY KEY);
    CREATE TABLE projects (id TEXT PRIMARY KEY);
    CREATE TABLE tasks (id TEXT PRIMARY KEY);
    CREATE TABLE settings (id INTEGER PRIMARY KEY);
    CREATE TABLE media (id TEXT PRIMARY KEY, data TEXT);
    INSERT INTO profiles VALUES ('profile-1');
    INSERT INTO projects VALUES ('project-1');
    INSERT INTO tasks VALUES ('task-1');
    INSERT INTO settings VALUES (1);
  `);
  db.prepare('INSERT INTO media (id, data) VALUES (?, ?)').run('image-1.png', 'media/image-1.png');
  db.close();

  if (withMedia) await fs.writeFile(path.join(localDir, 'media', 'image-1.png'), Buffer.from([0, 1, 2, 3]));
  await fs.writeFile(path.join(localDir, 'canvas_data', 'task-1.json'), '{"canvasData":{}}');
  await fs.writeFile(path.join(localDir, 'canvascritique_sync_state.json'), '{"lastSyncedTimestamp":"123"}');

  const options = {
    dataDir,
    appId,
    dbName,
    appDataDir: path.join(root, 'app-data'),
    localDataDir: path.join(root, 'app-local-data'),
    homeDir,
    platform: 'linux',
    environment: { XDG_CONFIG_HOME: configBase, XDG_DATA_HOME: localBase }
  };
  return { root, dataDir, sourceDbPath, localDir, options };
}

test('copies and validates Tauri database, media, canvas data, and sync state', async (t) => {
  const fixture = await createFixture();
  t.after(() => fs.rm(fixture.root, { recursive: true, force: true }));
  const sourceBefore = await fs.readFile(fixture.sourceDbPath);

  const result = await migrateTauriData(fixture.options);
  assert.equal(result.migrated, true);
  assert.deepEqual(await fs.readFile(path.join(fixture.dataDir, 'media', 'image-1.png')), Buffer.from([0, 1, 2, 3]));
  assert.equal(await fs.readFile(path.join(fixture.dataDir, 'canvas_data', 'task-1.json'), 'utf8'), '{"canvasData":{}}');
  assert.equal(await fs.readFile(path.join(fixture.dataDir, 'canvascritique_sync_state.json'), 'utf8'), '{"lastSyncedTimestamp":"123"}');
  assert.equal(await fs.readFile(path.join(fixture.dataDir, '.tauri-migration-v1.json'), 'utf8').then((text) => JSON.parse(text).version), 1);
  assert.deepEqual(await fs.readFile(fixture.sourceDbPath), sourceBefore);

  const target = new BetterSqlite3(path.join(fixture.dataDir, dbName), { readonly: true });
  assert.equal(target.pragma('integrity_check')[0].integrity_check, 'ok');
  assert.equal(target.prepare('SELECT id FROM profiles').get().id, 'profile-1');
  target.close();

  const repeated = await migrateTauriData(fixture.options);
  assert.equal(repeated.migrated, false);
  assert.equal(repeated.reason, 'destination-database-exists');
});

test('uses a valid app-local database copy only when the SQL-plugin config database is absent', async (t) => {
  const fixture = await createFixture();
  t.after(() => fs.rm(fixture.root, { recursive: true, force: true }));
  const localDatabase = path.join(fixture.localDir, dbName);
  await fs.rename(fixture.sourceDbPath, localDatabase);

  const result = await migrateTauriData(fixture.options);
  assert.equal(result.migrated, true);
  assert.equal(result.source, localDatabase);
  const database = new BetterSqlite3(path.join(fixture.dataDir, dbName), { readonly: true });
  assert.equal(database.prepare('SELECT id FROM profiles').get().id, 'profile-1');
  database.close();
});

test('rejects missing referenced media without committing a partial profile', async (t) => {
  const fixture = await createFixture({ withMedia: false });
  t.after(() => fs.rm(fixture.root, { recursive: true, force: true }));
  const sourceBefore = await fs.readFile(fixture.sourceDbPath);

  await assert.rejects(migrateTauriData(fixture.options), /Referenced media file is missing/);
  await assert.rejects(fs.access(fixture.dataDir));
  await assert.deepEqual(await fs.readFile(fixture.sourceDbPath), sourceBefore);
  const leftovers = (await fs.readdir(path.dirname(fixture.dataDir))).filter((name) => name.startsWith(`${path.basename(fixture.dataDir)}.tauri-migration-`));
  assert.deepEqual(leftovers, []);

  await fs.writeFile(path.join(fixture.localDir, 'media', 'image-1.png'), Buffer.from([0, 1, 2, 3]));
  assert.equal((await migrateTauriData(fixture.options)).migrated, true);
});

test('rejects a corrupt source database without replacing it', async (t) => {
  const fixture = await createFixture();
  t.after(() => fs.rm(fixture.root, { recursive: true, force: true }));
  const corruptBytes = Buffer.from('not a sqlite database');
  await fs.writeFile(fixture.sourceDbPath, corruptBytes);

  await assert.rejects(migrateTauriData(fixture.options));
  await assert.rejects(fs.access(fixture.dataDir));
  assert.deepEqual(await fs.readFile(fixture.sourceDbPath), corruptBytes);
});

test('does not create an empty Electron profile when Tauri data exists without its database', async (t) => {
  const fixture = await createFixture();
  t.after(() => fs.rm(fixture.root, { recursive: true, force: true }));
  await fs.rm(fixture.sourceDbPath);
  const mediaBefore = await fs.readFile(path.join(fixture.localDir, 'media', 'image-1.png'));

  await assert.rejects(migrateTauriData(fixture.options), /Tauri profile data was found.*is missing/);
  await assert.rejects(fs.access(fixture.dataDir));
  assert.deepEqual(await fs.readFile(path.join(fixture.localDir, 'media', 'image-1.png')), mediaBefore);
});

test('migrates over Electron runtime artifacts created before app ready', async (t) => {
  const fixture = await createFixture();
  t.after(() => fs.rm(fixture.root, { recursive: true, force: true }));
  await fs.mkdir(path.join(fixture.dataDir, 'Crashpad'), { recursive: true });
  await fs.mkdir(path.join(fixture.dataDir, 'GPUPersistentCache', 'ShaderCache'), { recursive: true });
  await fs.writeFile(path.join(fixture.dataDir, 'Local State'), '{}');
  await fs.writeFile(path.join(fixture.dataDir, 'SingletonLock'), 'lock');

  const result = await migrateTauriData(fixture.options);
  assert.equal(result.migrated, true);
  const target = new BetterSqlite3(path.join(fixture.dataDir, dbName), { readonly: true });
  assert.equal(target.prepare('SELECT id FROM profiles').get().id, 'profile-1');
  target.close();
  assert.deepEqual(await fs.readFile(path.join(fixture.dataDir, 'media', 'image-1.png')), Buffer.from([0, 1, 2, 3]));
  await assert.rejects(fs.access(path.join(fixture.dataDir, 'Crashpad')));
});

test('does not overwrite files in an existing Electron profile', async (t) => {
  const fixture = await createFixture();
  t.after(() => fs.rm(fixture.root, { recursive: true, force: true }));
  await fs.mkdir(fixture.dataDir, { recursive: true });
  await fs.writeFile(path.join(fixture.dataDir, 'user-file.txt'), 'keep');

  await assert.rejects(migrateTauriData(fixture.options), /existing Canvas Critique profile/);
  assert.equal(await fs.readFile(path.join(fixture.dataDir, 'user-file.txt'), 'utf8'), 'keep');
  assert.equal(await fs.readFile(path.join(fixture.localDir, 'media', 'image-1.png')).then((bytes) => bytes.length), 4);
});

test('does not replace an already initialized Electron database', async (t) => {
  const fixture = await createFixture();
  t.after(() => fs.rm(fixture.root, { recursive: true, force: true }));
  await fs.mkdir(fixture.dataDir, { recursive: true });
  const targetPath = path.join(fixture.dataDir, dbName);
  const target = new BetterSqlite3(targetPath);
  target.exec('CREATE TABLE keep (value TEXT); INSERT INTO keep VALUES (\'electron-profile\');');
  target.close();
  const targetBefore = await fs.readFile(targetPath);

  const result = await migrateTauriData(fixture.options);
  assert.equal(result.reason, 'destination-database-exists');
  assert.deepEqual(await fs.readFile(targetPath), targetBefore);
});

test('rejects unsafe database statements and allows current app operations', () => {
  assert.doesNotThrow(() => assertSafeSql('SELECT id FROM profiles WHERE id = ?', ['profile-1']));
  assert.doesNotThrow(() => assertSafeSql('CREATE TABLE IF NOT EXISTS media (id TEXT PRIMARY KEY)', []));
  assert.doesNotThrow(() => assertSafeSql('ALTER TABLE tasks ADD COLUMN background TEXT', []));
  assert.throws(() => assertSafeSql('DROP TABLE tasks', []), /not permitted/);
  assert.throws(() => assertSafeSql('SELECT * FROM secrets', []), /table is not permitted/);
  assert.throws(() => assertSafeSql('SELECT 1; DELETE FROM tasks', []), /Invalid database statement/);
  assert.throws(() => assertSafeSql('ALTER TABLE tasks RENAME TO old_tasks', []), /additive database migrations/);
});
