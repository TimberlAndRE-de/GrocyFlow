<script lang="ts">
  import { onMount } from 'svelte';
  import { api } from '#lib/pending-command.js';
  import { invalidateIdentity } from '#lib/identity-client.js';
  type User = {
    id: string;
    username: string;
    displayName: string;
    email: string | null;
    role: string;
    active: boolean;
    lastLoginAt: string | null;
    mustChangePassword: boolean;
    temporaryExpiresAt: string | null;
    version: string;
  };
  type Session = {
    id: string;
    current: boolean;
    createdAt: string;
    expiresAt: string;
    persistent: boolean;
  };
  let {
    mode,
    blocked,
    onprofile,
    onclean = () => {},
    onbusy = () => {},
  }: {
    mode: string;
    blocked: boolean;
    onprofile: (name: string) => void;
    onclean?: () => void;
    onbusy?: (value: boolean) => void;
  } = $props();
  let users = $state<User[]>([]),
    sessions = $state<Session[]>([]);
  let editing = $state<User | null>(null),
    creating = $state(false),
    resetting = $state(false),
    sessionUser = $state<User | null>(null);
  let name = $state(''),
    login = $state(''),
    email = $state(''),
    role = $state('user'),
    active = $state(true),
    password = $state('');
  let busy = $state(false),
    error = $state(''),
    status = $state('');
  let alive = true;
  $effect(() => onbusy(busy));
  async function change(path: string, payload: unknown) {
    const result = await api(path, payload);
    if (result?.status === 'rejected' || typeof result?.id !== 'string')
      throw new Error(
        result?.message ||
          'Änderung nicht bestätigt. Bitte Kontostand aktualisieren und prüfen.',
      );
    return result;
  }
  const date = (v: string | null) =>
    v ? new Date(v).toLocaleString('de-DE') : 'Noch nie';
  async function load() {
    error = '';
    try {
      const result = await api(
        mode === 'users'
          ? 'users'
          : mode === 'sessions'
            ? 'sessions'
            : 'account',
      );
      if (!alive) return;
      if (mode === 'users') users = result;
      else if (mode === 'sessions') sessions = result;
      else {
        edit(result);
      }
    } catch {
      if (alive) error = 'Kontodaten konnten nicht geladen werden.';
    }
  }
  onMount(() => {
    const invalid = () => {
      alive = false;
      users = [];
      editing = null;
      sessions = [];
      password = '';
    };
    window.addEventListener('grocyflow:identity-invalid', invalid);
    void load();
    return () => {
      invalid();
      onbusy(false);
      window.removeEventListener('grocyflow:identity-invalid', invalid);
    };
  });
  function edit(user: User | null) {
    editing = user;
    creating = !user;
    resetting = false;
    sessionUser = null;
    name = user?.displayName ?? '';
    login = user?.username ?? '';
    email = user?.email ?? '';
    role = user?.role ?? 'user';
    active = user?.active ?? true;
    password = '';
    error = '';
    status = '';
  }
  async function save() {
    if (busy || blocked) return;
    busy = true;
    error = '';
    status = '';
    const payload = resetting
      ? {
          action: 'reset',
          id: editing!.id,
          version: editing!.version,
          password,
        }
      : creating
        ? {
            action: 'create',
            username: login,
            displayName: name,
            email,
            role,
            password,
          }
        : mode === 'users'
          ? {
              action: 'update',
              id: editing!.id,
              version: editing!.version,
              displayName: name,
              email,
              role,
              active,
            }
          : {
              action: 'update',
              version: editing!.version,
              displayName: name,
              email,
            };
    password = '';
    try {
      const result = await change(
        mode === 'users' ? 'users' : 'account',
        payload,
      );
      if (!alive) return;
      onclean();
      if (result.reauthenticate) {
        invalidateIdentity();
        return;
      }
      if (mode !== 'users') {
        editing = result;
        onprofile(result.displayName);
      } else {
        editing = null;
        creating = false;
        resetting = false;
        await load();
      }
      status = 'Gespeichert.';
    } catch (e) {
      if (alive)
        error =
          e instanceof Error
            ? e.message
            : 'Speichern fehlgeschlagen. Angaben aktualisieren und prüfen.';
    } finally {
      password = '';
      busy = false;
    }
  }
  async function showSessions(user: User) {
    try {
      const result = await api('sessions?userId=' + user.id);
      if (alive) {
        sessionUser = user;
        sessions = result;
        editing = null;
        creating = false;
      }
    } catch {
      if (alive) error = 'Sitzungen konnten nicht geladen werden.';
    }
  }
  async function revoke(id: string) {
    if (busy || blocked) return;
    busy = true;
    error = '';
    status = '';
    try {
      const result = await change(mode === 'users' ? 'users' : 'account', {
        action: 'revoke',
        ...(sessionUser ? { id: sessionUser.id } : {}),
        sessionId: id,
      });
      if (!alive) return;
      if (result.reauthenticate) {
        invalidateIdentity();
        return;
      }
      if (sessionUser) await showSessions(sessionUser);
      else await load();
      status = 'Sitzung widerrufen.';
    } catch {
      if (alive) error = 'Widerruf nicht bestätigt. Bitte aktualisieren.';
    } finally {
      busy = false;
    }
  }
</script>

{#if error}<p role="alert" class="notice my-3">{error}</p>{/if}
{#if status}<p role="status" class="my-3">{status}</p>{/if}
{#if mode === 'users'}
  <h3 class="font-bold">Benutzerverwaltung</h3>
  <button
    class="min-h-12 underline"
    disabled={busy || blocked}
    onclick={() => edit(null)}>Benutzer anlegen</button
  >
  {#each users as user (user.id)}
    <article class="my-3 rounded-xl border p-3">
      <h4 class="font-semibold">{user.displayName} · {user.username}</h4>
      <p>
        {user.role === 'admin' ? 'Administrator' : 'Benutzer'} · {user.active
          ? 'Aktiv'
          : 'Deaktiviert'}
      </p>
      <p class="break-all">{user.email ?? 'Keine E-Mail-Adresse'}</p>
      <p>Letzte Anmeldung: {date(user.lastLoginAt)}</p>
      {#if user.mustChangePassword}<p>
          Passwortwechsel erforderlich · temporär gültig bis {date(
            user.temporaryExpiresAt,
          )}
        </p>{/if}
      <div class="flex flex-wrap gap-4">
        <button
          class="min-h-12 underline"
          disabled={busy || blocked}
          onclick={() => edit(user)}>Bearbeiten ({user.username})</button
        >
        <button
          class="min-h-12 underline"
          disabled={busy || blocked}
          onclick={() => {
            edit(user);
            resetting = true;
          }}>Passwort zurücksetzen ({user.username})</button
        >
        <button
          class="min-h-12 underline"
          disabled={busy || blocked}
          onclick={() => showSessions(user)}>Sitzungen ({user.username})</button
        >
      </div>
    </article>
  {/each}
{/if}
{#if (editing || creating) && !sessionUser}
  <form
    class="my-4 space-y-3"
    onsubmit={(e) => {
      e.preventDefault();
      void save();
    }}
  >
    {#if mode !== 'profile'}<h3 class="font-bold">
        {resetting
          ? 'Temporäres Passwort vergeben'
          : creating
            ? 'Neues Konto'
            : mode === 'users'
              ? 'Konto bearbeiten'
              : 'Mein Profil'}
      </h3>{/if}
    <label
      >Benutzername<input
        required
        disabled={!creating}
        maxlength="64"
        autocomplete="off"
        bind:value={login}
      /></label
    >
    {#if !resetting}
      <label
        >Anzeigename<input
          required
          maxlength="200"
          autocomplete="off"
          bind:value={name}
        /></label
      >
      <label
        >E-Mail-Adresse (optional)<input
          type="email"
          maxlength="254"
          autocomplete="off"
          bind:value={email}
        /></label
      >
      {#if mode === 'users'}
        <label
          >Rolle<select bind:value={role}
            ><option value="user">Benutzer</option><option value="admin"
              >Administrator</option
            ></select
          ></label
        >
        {#if !creating}<label class="flex min-h-12 items-center gap-2"
            ><input class="!w-5" type="checkbox" bind:checked={active} />Konto
            aktiv</label
          >{/if}
      {/if}
    {/if}
    {#if creating || resetting}
      <label
        >Temporäres Passwort<input
          type="password"
          required
          minlength="12"
          autocomplete="new-password"
          bind:value={password}
        /></label
      >
      <p class="muted text-sm">
        Mindestens 12 Zeichen. Gültig für 24 Stunden; beim ersten Login ist ein
        Wechsel erforderlich. Bestehende Sitzungen werden beim Reset widerrufen.
      </p>
    {/if}
    {#if mode === 'users' && !creating && !resetting}<p class="muted text-sm">
        Rollen- und Aktivstatusänderungen widerrufen die Sitzungen dieses
        Kontos.
      </p>{/if}
    <button
      class="settings-primary min-h-12 rounded-lg border px-4"
      disabled={busy || blocked}>Speichern</button
    >
    {#if mode === 'users'}<button
        type="button"
        class="ml-4 min-h-12 underline"
        disabled={busy}
        onclick={() => {
          editing = null;
          creating = false;
          resetting = false;
          password = '';
          onclean();
        }}>Abbrechen</button
      >{/if}
    {#if mode === 'profile'}<a class="block min-h-12 underline" href="/password"
        >Eigenes Passwort ändern</a
      >{/if}
  </form>
{/if}
{#if mode === 'sessions' || sessionUser}
  <h3 class="font-bold">
    {sessionUser ? `Sitzungen von ${sessionUser.username}` : 'Meine Sitzungen'}
  </h3>
  <button
    class="min-h-12 underline"
    disabled={busy || blocked || !sessions.length}
    onclick={() => revoke('all')}>Alle Sitzungen widerrufen</button
  >
  {#each sessions as session (session.id)}
    <article class="my-3 rounded-xl border p-3">
      <p>
        {session.current ? 'Diese Sitzung' : 'Weitere Sitzung'} · {session.persistent
          ? 'Angemeldet bleiben'
          : 'Zeitlich begrenzt'}
      </p>
      <p>Angemeldet: {date(session.createdAt)}</p>
      <p>Gültig bis: {date(session.expiresAt)}</p>
      <button
        class="min-h-12 underline"
        disabled={busy || blocked}
        onclick={() => revoke(session.id)}>Sitzung widerrufen</button
      >
    </article>
  {:else}<p>Keine aktiven Sitzungen.</p>{/each}
{/if}
