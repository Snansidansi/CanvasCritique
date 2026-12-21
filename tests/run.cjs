const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const electron = require('electron');

const testFiles = fs.readdirSync(__dirname)
  .filter((filename) => filename.endsWith('.test.cjs'))
  .map((filename) => path.join(__dirname, filename));
const result = spawnSync(electron, ['--test', ...testFiles], {
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
});

if (result.error) throw result.error;
process.exit(result.status ?? 1);
