import { Database } from '../../src/lib/server/database/database.ts';
import { InventoryEngine } from '../../src/lib/server/inventory/engine.ts';
if (
  process.env.GF_PG_DISPOSABLE !== '1' ||
  !process.env.GF_TEST_RUNTIME_URL ||
  !process.env.GF_TEST_COMMAND
)
  throw new Error('Disposable worker only');
const database = new Database(process.env.GF_TEST_RUNTIME_URL, 4, {
  schemaVersion: 2,
});
try {
  const engine = new InventoryEngine(database, {
    fault: (point) => {
      if (point === process.env.GF_WORKER_FAULT) process.exit(77);
    },
  });
  const result = await engine.execute(JSON.parse(process.env.GF_TEST_COMMAND));
  console.log(JSON.stringify(result));
} finally {
  await database.close();
}
