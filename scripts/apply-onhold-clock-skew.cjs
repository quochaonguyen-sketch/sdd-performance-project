const fs = require('node:fs');
const { PrismaClient } = require('@prisma/client');
const rollback = Error('rollback');
let db;
async function main() {
  const ref = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname.split('.')[0];
  const url = new URL(process.env.DATABASE_URL);
  if (!url.hostname.includes(ref) && !decodeURIComponent(url.username).includes(ref)) throw Error('Database project mismatch');
  db = new PrismaClient();
  const test = process.argv.includes('--test');
  const reproduce = process.argv.includes('--reproduce');
  try {
    await db.$transaction(async tx => {
      await tx.$executeRawUnsafe("set local lock_timeout='10s'");
      await tx.$executeRawUnsafe('select pg_advisory_xact_lock(948251,1)');
      await tx.$executeRawUnsafe('select pg_advisory_xact_lock(948251,8)');
      if (!reproduce) await tx.$executeRawUnsafe(fs.readFileSync('supabase/migrations/20261122030000_onhold_scan_clock_skew.sql', 'utf8'));
      if (test || reproduce) {
        await tx.$executeRawUnsafe(fs.readFileSync('tests/onhold-clock-skew.integration.sql', 'utf8'));
        if (test) await tx.$executeRawUnsafe(fs.readFileSync('tests/onhold-cumulative.integration.sql', 'utf8'));
        throw rollback;
      }
    }, { timeout: 60000 });
  } catch (error) { if (error !== rollback) throw error; }
  console.log(test ? 'OH clock skew and cumulative integration checks passed; fixtures and migration rolled back.' : 'OH publication tolerates up to 30 seconds of clock skew and clamps stored scan time.');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => db?.$disconnect());
