const TABLES = new Set([
  'media', 'task_attempts', 'profiles', 'settings', 'api_request_logs', 'projects',
  'lesson_templates', 'tasks', 'custom_backgrounds', 'task_canvas_media'
]);

function assertSafeSql(sql, parameters) {
  if (typeof sql !== 'string' || sql.length > 100_000 || /;\s*\S/.test(sql) || /--|\/\*/.test(sql)) {
    throw new Error('Invalid database statement');
  }
  const normalized = sql.trim();
  const verb = normalized.match(/^([a-z]+)/i)?.[1]?.toUpperCase();
  if (!['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'CREATE', 'ALTER', 'PRAGMA', 'VACUUM'].includes(verb)) {
    throw new Error('Database operation is not permitted');
  }
  if (/\b(ATTACH|DETACH|DROP|TRIGGER|VIEW|LOAD_EXTENSION)\b/i.test(normalized)) {
    throw new Error('Database operation is not permitted');
  }
  if (verb === 'PRAGMA' && !/^PRAGMA\s+foreign_keys\s*=\s*(ON|OFF|1|0)$/i.test(normalized)) {
    throw new Error('Database pragma is not permitted');
  }
  if (verb === 'ALTER' && !/^ALTER\s+TABLE\s+[a-z_][a-z0-9_]*\s+ADD\s+COLUMN\s+[a-z_][a-z0-9_]*/i.test(normalized)) {
    throw new Error('Only additive database migrations are permitted');
  }
  if (verb === 'CREATE' && !/^CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+/i.test(normalized)) {
    throw new Error('Only idempotent application table creation is permitted');
  }
  const referencedTables = [
    ...[...normalized.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE)\s+([a-z_][a-z0-9_]*)/gi)].map((match) => match[1].toLowerCase()),
    ...[...normalized.matchAll(/\bTABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z_][a-z0-9_]*)/gi)].map((match) => match[1].toLowerCase())
  ];
  for (const table of referencedTables) {
    if (table !== 'sqlite_master' && !TABLES.has(table)) throw new Error(`Database table is not permitted: ${table}`);
  }
  if (!Array.isArray(parameters) || parameters.length > 100_000) throw new Error('Invalid database parameters');
}

module.exports = { assertSafeSql };
