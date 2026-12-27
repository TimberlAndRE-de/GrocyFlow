export const load = ({ locals }: import('./$types').LayoutServerLoadEvent) => ({
  identity: locals.actor
    ? {
        userId: locals.actor.userId,
        username: locals.actor.username,
        displayName: locals.actor.displayName ?? locals.actor.username,
        role: locals.actor.role,
        context: locals.actor.context,
        instance: locals.actor.instance,
        csrf: locals.csrf,
      }
    : null,
});
