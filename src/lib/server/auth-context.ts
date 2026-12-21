import { AsyncLocalStorage } from 'node:async_hooks';
import type { PoolClient } from 'pg';
export type Actor = {
  userId: string;
  sessionHash: string;
  context: string;
  role: 'admin' | 'user';
  mustChangePassword: boolean;
  username: string;
  displayName?: string;
  instance: string;
};
const actors = new AsyncLocalStorage<Actor | null>();
export const withActor = <T>(actor: Actor | null, work: () => T): T =>
  actors.run(actor, work);
export const currentActor = () => actors.getStore();
export function authorize(action: string, actor = currentActor()) {
  if (!actor || actor.mustChangePassword)
    throw new Error('Authentication required');
  if (
    /^(system\.|smtp\.|users\.|diagnostics$|preferences\.set$)/.test(action) &&
    actor.role !== 'admin'
  )
    throw new Error('Administrator required');
}
/** Locks precede epoch, command and business locks. Revocation takes exclusive locks. */
export async function lockActor(client: PoolClient, action: string) {
  const actor = currentActor();
  authorize(action, actor);
  const user = (
    await client.query(
      'SELECT role,active,must_change_password FROM gf.users WHERE id=$1 FOR SHARE',
      [actor!.userId],
    )
  ).rows[0];
  const session = (
    await client.query(
      `SELECT 1 FROM gf.sessions s JOIN gf.auth_state a ON a.singleton WHERE s.token_hash=$1 AND s.user_id=$2 AND s.context=$3 AND s.generation=a.generation AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() FOR SHARE OF s`,
      [actor!.sessionHash, actor!.userId, actor!.context],
    )
  ).rows[0];
  if (!user?.active || user.must_change_password || !session)
    throw new Error('Authentication required');
  authorize(action, { ...actor!, role: user.role });
  await client.query(
    "SELECT set_config('gf.actor_id',$1,true),set_config('gf.session_context',$2,true)",
    [actor!.userId, actor!.context],
  );
  return actor!;
}
