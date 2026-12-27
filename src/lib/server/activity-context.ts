import type { PoolClient } from 'pg';
export async function activityContext(
  client: PoolClient,
  action: string,
  command: string | null = null,
  scope = 'business',
) {
  await client.query(
    "SELECT set_config('gf.history_action',$1,true),set_config('gf.history_command',$2,true),set_config('gf.history_scope',$3,true),set_config('gf.history_group','',true),set_config('gf.history_actor_kind','user',true),set_config('gf.history_actor_name',display_name,true),set_config('gf.history_actor_role',role,true) FROM gf.users WHERE id=current_setting('gf.actor_id')::uuid",
    [action, command ?? '', scope],
  );
}
export async function activityPlanningContext(client: PoolClient) {
  await client.query(
    "SELECT set_config('gf.history_action','system.planning',true),set_config('gf.history_command','',true),set_config('gf.history_scope','business',true),set_config('gf.history_group','',true),set_config('gf.actor_id','',true),set_config('gf.history_actor_kind','system',true),set_config('gf.history_actor_name','System',true),set_config('gf.history_actor_role','system',true)",
  );
}
