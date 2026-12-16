/** Creates the tables, then loads the sample data if the database is empty. */
import { readFile } from 'node:fs/promises';
import { connect } from '../server/db.js';
import { insertRows } from '../server/store.js';
import type { TableName } from '../server/tables.js';
import * as seed from '../src/mock/mockData.js';

// Schema changes should bypass the connection pooler when a direct URL exists.
const sql = connect(process.env.POSTGRES_URL_NON_POOLING || undefined);
try {
  await sql.unsafe(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  const [{ empty }] = await sql`select not exists (select 1 from spr_cycle) as empty`;
  if (empty) {
    const tables: Record<TableName, object[]> = {
      students: seed.initialStudents,
      companies: seed.initialCompanies,
      drives: seed.initialDrives,
      rounds: seed.initialRounds,
      roundStudents: seed.initialRoundStudents.map((s) => ({ ...s, scanToken: crypto.randomUUID() })),
      sprs: seed.initialSPRs,
      sprCycles: [{ key: 'current', ...seed.initialSPRCycle }],
      dutyAssignments: seed.initialDutyAssignments,
      offers: seed.initialOffers,
      auditLogs: seed.initialAuditLogs,
    };
    await sql.begin(async (tx) => {
      for (const [name, rows] of Object.entries(tables)) {
        await insertRows(tx, name as TableName, rows as Record<string, unknown>[]);
        console.log(`Seeded ${name}: ${rows.length}`);
      }
      await tx`update portal_meta set version = version + 1`;
    });
  } else {
    console.log('Data already present, seed skipped.');
  }
  console.log('Database ready.');
} finally {
  await sql.end();
}
