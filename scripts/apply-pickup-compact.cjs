const fs = require('node:fs');
const { PrismaClient } = require('@prisma/client');
let db;
const rollback = Error('rollback');
function statements(sql) {
  return sql.replace(/^--.*$/gm, '').replace(/\$(\w*)\$[\s\S]*?\$\1\$/g, b => b.replaceAll(';', '\u0001'))
    .split(';').map(s => s.replaceAll('\u0001', ';').trim()).filter(Boolean);
}
async function main() {
  const ref = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname.split('.')[0];
  const url = new URL(process.env.DATABASE_URL);
  if (!url.hostname.includes(ref) && !decodeURIComponent(url.username).includes(ref)) throw Error('Database project mismatch');
  db = new PrismaClient();
  const test = process.argv.includes('--test');
  try {
    await db.$transaction(async tx => {
      await tx.$executeRawUnsafe("set local lock_timeout='10s'");
      for (const statement of statements(fs.readFileSync('supabase/migrations/20261122033000_pickup_compact_transport.sql', 'utf8'))) {
        await tx.$executeRawUnsafe(statement);
      }
      if (test) {
        for (const statement of statements(fs.readFileSync('tests/pickup-compact.integration.sql', 'utf8'))) await tx.$executeRawUnsafe(statement);
        throw rollback;
      }
    }, { timeout: 60000 });
  } catch (error) { if (error !== rollback) throw error; }
  console.log(test ? 'Compact pickup decoding, ownership, permissions and invalid references passed; rolled back.' : 'Private compact pickup publisher installed.');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => db?.$disconnect());
