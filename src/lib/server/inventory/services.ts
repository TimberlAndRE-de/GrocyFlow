/** Future SvelteKit integration factory. No route or runtime is switched in M2. */
import { log } from '../logging';
import type { Database } from '../database/database';
import { InventoryEngine, type Timing } from './engine';
export function inventoryTiming(timing: Timing) {
  log('debug', 'database.timing', {
    step: `database.${timing.phase}`,
    duration_ms: timing.durationMs,
    outcome: timing.outcome,
    sql_round_trips: timing.sqlRoundTrips,
    durable_commits: timing.durableCommits,
  });
}
export function createInventoryServices(database: Database) {
  return new InventoryEngine(database, { observe: inventoryTiming });
}
