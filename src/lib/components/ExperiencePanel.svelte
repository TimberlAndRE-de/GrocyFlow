<script lang="ts">
  import { Bell, Settings } from '@lucide/svelte';
  import { backupFailureText } from '#lib/backup-window.js';
  import { onMount, tick, untrack } from 'svelte';
  import { page } from '$app/state';
  import { pushState, replaceState, beforeNavigate } from '$app/navigation';
  import SettingsShell from './SettingsShell.svelte';
  import Modal from './Modal.svelte';
  import ActivityPanel from './ActivityPanel.svelte';
  import AccountPanel from './AccountPanel.svelte';
  import MailPanel from './SmtpSettings.svelte';
  import NotificationSettings from './NotificationSettings.svelte';
  import FoodIcon from './FoodIcon.svelte';
  import { iconChoices } from '#lib/icon-choices.js';
  import ManualStock from './ManualStock.svelte';
  import { api } from '#lib/pending-command.js';
  import type {
    ExperienceData,
    MasterType,
    Category,
  } from '#lib/experience-types.js';
  type BackupInfo = {
    lastSuccessAt?: string | null;
    lastAttemptAt?: string | null;
    failure?: string | null;
    phase?: string;
    attemptStarted?: boolean;
  };
  let {
    data = $bindable(),
    run,
    manualData,
    blocked,
    onactivity,
    onnavigate,
    onrule,
    backup,
    role = 'user',
    displayName = '',
    csrf = '',
    timezone = 'Europe/Berlin',
  }: {
    data: ExperienceData;
    manualData: import('svelte').ComponentProps<typeof ManualStock>['data'];
    run: (action: string, payload: unknown) => Promise<unknown>;
    blocked: boolean;
    onactivity: (open: boolean) => void;
    onnavigate: (target: Record<string, string>) => void;
    onrule: () => void;
    backup?: BackupInfo;
    role?: string;
    displayName?: string;
    csrf?: string;
    timezone?: string;
  } = $props();
  let panel = $state<'settings' | 'notifications' | 'history' | null>(null),
    section = $state('');
  let draftDirty = $state(false),
    childBusy = $state(false);
  let returnSettingsFocus = true;
  type SettingsLocation = {
    token: string;
    depth: number;
    section: string;
    history: boolean;
  };
  let location: SettingsLocation | null = null;
  let afterClose: (() => void) | null = null;
  let alive = true;
  const settingsToken = crypto.randomUUID();
  function allowedSection(key: string) {
    if (['users', 'backup', 'smtp'].includes(key) && role !== 'admin')
      return '';
    return [
      '',
      'profile',
      'personal',
      'notifications',
      'sessions',
      'activity',
      'shopping',
      'users',
      'manual',
      'types',
      'categories',
      'rules',
      'smtp',
      'backup',
      'about',
    ].includes(key)
      ? key
      : '';
  }
  function discard() {
    if (settingsBusy) return false;
    if (draftDirty && !window.confirm('Ungespeicherte Änderungen verwerfen?'))
      return false;
    draftDirty = false;
    return true;
  }
  async function focusPage() {
    await tick();
    if (!alive) return;
    document.querySelector('.settings-layout')?.scrollTo({ top: 0 });
    document.querySelector('.settings-content')?.scrollTo({ top: 0 });
    document.querySelector<HTMLElement>('.settings-title')?.focus();
  }
  function writeLocation(next: SettingsLocation, replace = false) {
    location = next;
    const state = { ...page.state, grocyflowSettings: next };
    if (replace) replaceState('', state);
    else pushState('', state);
  }
  function selectSection(key: string) {
    if (!alive) return;
    if (!discard()) return;
    key = allowedSection(key);
    returnSettingsFocus = key !== 'activity';
    section = key === 'activity' ? '' : key;
    panel = key === 'activity' ? 'history' : 'settings';
    editingType = false;
    editingCategory = false;
    error = '';
    const depth = key === 'activity' ? (location?.depth ?? 1) : 2;
    writeLocation(
      { token: settingsToken, depth, section, history: key === 'activity' },
      key === 'activity' || location?.depth === 2,
    );
    void focusPage();
  }
  function closeSettings() {
    if (!discard()) return;
    if (location) window.history.go(-location.depth);
    else panel = null;
  }
  function backSettings() {
    if (!discard()) return;
    if (location) window.history.back();
    else panel = null;
  }
  $effect(() => {
    const next = (page.state as { grocyflowSettings?: SettingsLocation })
      .grocyflowSettings;
    untrack(() => {
      if (!alive) return;
      if (!location) {
        if (next?.token === settingsToken) {
          location = next;
          panel = next.history ? 'history' : 'settings';
          section = allowedSection(next.section);
          void focusPage();
        }
        return;
      }
      if (
        next?.token === settingsToken &&
        next.section === location.section &&
        next.history === location.history &&
        next.depth === location.depth
      )
        return;
      if (!discard()) {
        window.history.go(
          location.depth - (next?.token === settingsToken ? next.depth : 0),
        );
        return;
      }
      location = next?.token === settingsToken ? next : null;
      panel = location ? (location.history ? 'history' : 'settings') : null;
      if (location && !location.history) returnSettingsFocus = true;
      section = allowedSection(location?.section ?? '');
      editingType = false;
      editingCategory = false;
      if (!location && afterClose) {
        const action = afterClose;
        afterClose = null;
        void tick().then(() => {
          if (alive) {
            document
              .querySelector<HTMLButtonElement>(
                'button[aria-label="Einstellungen"]',
              )
              ?.focus();
            action();
          }
        });
      }
      void focusPage();
    });
  });
  beforeNavigate(({ cancel }) => {
    if (panel && !discard()) cancel();
  });
  let search = $state(''),
    used = $state(true),
    saving = $state(false),
    error = $state('');
  let editing = $state<MasterType | null>(null),
    typeName = $state(''),
    unit = $state(''),
    minimum = $state('0'),
    category = $state(''),
    icon = $state('fallback'),
    aliases = $state('');
  let editingType = $state(false),
    categoryEdit = $state<Category | null>(null),
    categoryName = $state(''),
    position = $state(0),
    editingCategory = $state(false);
  let units = $state<Array<{ id: string; name: string }>>([]);
  let backupStatus = $state<BackupInfo | undefined>();
  let toast = $state('');
  let toastTimer: ReturnType<typeof setTimeout>;
  let polling = false;
  const settingsBusy = $derived(saving || childBusy);
  const unread = $derived(data.notifications.filter((n) => !n.seen_at).length);
  const visible = $derived(
    data.master.types.filter(
      (t) =>
        (!used || Number(t.product_count) > 0) &&
        [t.name, ...t.aliases].some((n) =>
          n.toLocaleLowerCase('de').includes(search.toLocaleLowerCase('de')),
        ),
    ),
  );
  $effect(() => onactivity(!!panel));
  async function refresh() {
    if (polling) return;
    polling = true;
    try {
      const [notifications, preferences] = await Promise.all([
        api('notifications'),
        api('preferences'),
      ]);
      const latest = notifications[0];
      if (!alive) return;
      if (
        latest &&
        latest.active &&
        !data.notifications.some((n) => n.id === latest.id) &&
        preferences.value.toasts !== 'bell' &&
        !blocked &&
        !panel &&
        (preferences.value.toasts === 'all' ||
          latest.severity === 'warning' ||
          latest.severity === 'error')
      ) {
        toast = latest.title;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => (toast = ''), 6000);
      }
      data = { ...data, notifications, preferences };
    } catch {
      /* Existing history remains readable; no stock or booking state changes. */
    } finally {
      polling = false;
    }
  }
  onMount(() => {
    const invalid = () => {
      alive = false;
      returnSettingsFocus = false;
      afterClose = null;
      panel = null;
      draftDirty = false;
      childBusy = false;
      error = '';
    };
    const unload = (e: BeforeUnloadEvent) => {
      if (draftDirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('grocyflow:identity-invalid', invalid);
    window.addEventListener('beforeunload', unload);
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, 30000);
    return () => {
      clearInterval(timer);
      clearTimeout(toastTimer);
      window.removeEventListener('grocyflow:identity-invalid', invalid);
      window.removeEventListener('beforeunload', unload);
    };
  });
  async function open(next: typeof panel, initialSection = '') {
    if (next === 'settings') {
      returnSettingsFocus = true;
      section = '';
      draftDirty = false;
      writeLocation({
        token: settingsToken,
        depth: 1,
        section: '',
        history: false,
      });
      if (initialSection) selectSection(initialSection);
    }
    panel = next;
    error = '';
    editingType = false;
    editingCategory = false;
    void refresh();
    if (next === 'settings')
      try {
        const [master, available, diagnostics] = await Promise.all([
          api('master'),
          api('units'),
          role === 'admin'
            ? api('diagnostics')
            : Promise.resolve({ backup: undefined }),
        ]);
        if (!alive) return;
        data = { ...data, master };
        units = available;
        backupStatus = diagnostics.backup;
      } catch {
        error = 'Einstellungen konnten nicht aktualisiert werden.';
      }
  }
  async function save(action: string, payload: unknown) {
    if (saving || blocked) return;
    saving = true;
    error = '';
    try {
      await run(action, payload);
      const [master, preferences, notifications] = await Promise.all([
        api('master'),
        api('preferences'),
        api('notifications'),
      ]);
      if (!alive) return;
      data = { ...data, master, preferences, notifications };
      draftDirty = false;
      editingType = false;
      editingCategory = false;
    } catch (e) {
      error =
        (e as Error).message ||
        'Speichern fehlgeschlagen. Bitte aktualisieren.';
    } finally {
      saving = false;
    }
  }
  function editType(t: MasterType | null) {
    editing = t;
    editingType = true;
    typeName = t?.name ?? '';
    unit = t?.unit_id ?? units[0]?.id ?? '';
    minimum = t?.minimum ?? '0';
    category = t?.category_id ?? '';
    icon = t?.icon ?? 'fallback';
    aliases = t?.aliases.join(', ') ?? '';
  }
  function saveType(archive = false) {
    void save('master.type', {
      ...(editing ? { id: editing.id, version: editing.version } : {}),
      name: typeName,
      unitId: unit,
      minimum: minimum.replace(',', '.'),
      categoryId: category || null,
      icon,
      aliases: aliases
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      archive,
    });
  }
  function editCategory(c: Category | null) {
    categoryEdit = c;
    editingCategory = true;
    categoryName = c?.name ?? '';
    position = c?.position ?? data.master.categories.length;
  }
  function saveCategory(archive = false) {
    void save('master.category', {
      ...(categoryEdit
        ? { id: categoryEdit.id, version: categoryEdit.version }
        : {}),
      name: categoryName,
      position,
      archive,
    });
  }
  function preference(key: string, value: unknown) {
    void save('preferences.set', {
      version: data.preferences.version,
      value: { ...data.preferences.value, [key]: value },
    });
  }
  async function saveNotificationPreferences(
    value: Record<string, unknown>,
    version: string,
  ) {
    await run('preferences.set', { version, value });
    const preferences = await api('preferences');
    if (alive) data = { ...data, preferences };
  }
  function navigate(target: Record<string, string>) {
    if (target.view === 'backup') {
      void open('settings', 'backup');
    } else {
      panel = null;
      onnavigate(target);
    }
  }
</script>

<button
  class="icon-button relative"
  aria-label={`Benachrichtigungen${unread ? `, ${unread} ungelesen` : ''}`}
  onclick={() => open('notifications')}
  ><Bell />{#if unread}<span
      class="absolute -right-1 -top-1 rounded-full bg-red-700 px-1.5 text-xs text-white"
      >{unread > 99 ? '99+' : unread}</span
    >{/if}</button
>
<button
  class="icon-button"
  aria-label="Einstellungen"
  onclick={() => open('settings')}><Settings /></button
>
{#if toast && !blocked}<div
    role="status"
    class="surface fixed inset-x-4 bottom-24 z-20 mx-auto max-w-lg border p-3"
  >
    <button
      class="text-left"
      onclick={() => {
        toast = '';
        void open('notifications');
      }}>{toast}</button
    ><button
      class="float-right px-3"
      aria-label="Hinweis schließen"
      onclick={() => (toast = '')}>×</button
    >
  </div>{/if}
<Modal
  bind:open={
    () => panel === 'notifications',
    (v) => {
      if (!v) panel = null;
    }
  }
  title={panel === 'notifications' ? 'Benachrichtigungen' : 'Einstellungen'}
  busy={saving}
>
  {#if error}<p role="alert" class="notice">{error}</p>{/if}
  {#if panel === 'notifications'}
    <button
      class="min-h-12 underline"
      onclick={() => {
        void open('settings', 'notifications');
      }}>Benachrichtigungseinstellungen</button
    >
    <button
      class="min-h-12 underline"
      disabled={saving || blocked || !unread}
      onclick={() => save('notifications.read', { all: true })}
      >Alle als gelesen markieren</button
    >
    <p class="muted text-sm">
      Gemeinsamer Verlauf für den Haushalt · maximal 90 Tage / 500 Einträge
    </p>
    {#each data.notifications as n (n.id)}<article
        class="my-2 rounded-xl border p-3"
        class:border-amber-500={!n.seen_at}
      >
        <button
          class="min-h-12 w-full text-left font-semibold"
          onclick={() => {
            void save('notifications.read', { ids: [n.id] });
            navigate(n.target);
          }}>{n.title}</button
        >
        <p class="muted text-sm">
          {new Date(n.created_at).toLocaleString('de-DE')} · {n.active
            ? 'Aktuell'
            : 'Erledigt'}{n.occurrences > 1
            ? ` · ${n.occurrences} Meldungen`
            : ''}
        </p>
        {#if !n.seen_at}<button
            class="min-h-11 underline"
            disabled={saving || blocked}
            onclick={() => save('notifications.read', { ids: [n.id] })}
            >Als gelesen markieren</button
          >{/if}
      </article>{:else}<p class="my-5 muted">
        Noch keine Benachrichtigungen
      </p>{/each}
  {/if}
</Modal>
{#if panel === 'settings'}
  <SettingsShell
    {section}
    {role}
    {displayName}
    version={data.about.version}
    {csrf}
    busy={settingsBusy}
    onselect={selectSection}
    onback={backSettings}
    onclose={closeSettings}
    onlogout={(e) => {
      if (!discard()) e.preventDefault();
    }}
    ondraft={() => (draftDirty = true)}
    restoreFocus={() => {
      if (returnSettingsFocus)
        document
          .querySelector<HTMLButtonElement>(
            'button[aria-label="Einstellungen"]',
          )
          ?.focus();
    }}
  >
    {#if error}<p role="alert" class="notice">{error}</p>{/if}
    {#if ['profile', 'sessions', 'users'].includes(section)}
      {#key section}<AccountPanel
          mode={section}
          {blocked}
          onprofile={(name) => (displayName = name)}
          onclean={() => (draftDirty = false)}
          onbusy={(v) => (childBusy = v)}
        />{/key}
    {:else if section === 'smtp'}
      {#key section}<MailPanel
          onnotifications={() => selectSection('notifications')}
          onclean={() => (draftDirty = false)}
          onbusy={(v) => (childBusy = v)}
          {blocked}
        />{/key}
    {:else if section === 'notifications'}
      <NotificationSettings
        {role}
        {blocked}
        savePreferences={saveNotificationPreferences}
        onprofile={() => selectSection('profile')}
        onclean={() => (draftDirty = false)}
        onbusy={(v) => (childBusy = v)}
      />
    {:else if section === 'personal'}
      <label
        >Farbschema<select
          value={data.preferences.value.theme}
          disabled={saving || blocked}
          onchange={(e) => preference('theme', e.currentTarget.value)}
          ><option value="system">Wie das Gerät</option><option value="light"
            >Hell</option
          ><option value="dark">Dunkel</option></select
        ></label
      >
      {#each [['sound', 'Scanner-Ton'], ['vibration', 'Scanner-Vibration']] as [key, title] (key)}
        <label class="flex min-h-12 items-center gap-3"
          ><input
            class="!w-5"
            type="checkbox"
            checked={!!data.preferences.value[key as 'sound' | 'vibration']}
            disabled={saving || blocked}
            onchange={(e) => preference(key, e.currentTarget.checked)}
          />{title}</label
        >
      {/each}
      <label
        >Sortierung<select
          value={data.preferences.value.sort}
          disabled={saving || blocked}
          onchange={(e) => preference('sort', e.currentTarget.value)}
          ><option value="name-asc">Name A–Z</option><option value="name-desc"
            >Name Z–A</option
          ><option value="date-asc">Frühestes Datum</option><option
            value="date-desc">Spätestes Datum</option
          ></select
        ></label
      >
      <p class="muted my-3">
        Diese Einstellungen gelten für dein Konto auf allen Geräten.
        Kameraauswahl und Kameraberechtigungen bleiben auf diesem Gerät.
      </p>
    {:else if section === 'manual'}
      <ManualStock
        data={manualData}
        {units}
        types={data.master.types}
        {run}
        {blocked}
        onbusy={(v) => (childBusy = v)}
        onclean={() => (draftDirty = false)}
        refresh={async () => {
          const master = await api('master');
          if (alive) data = { ...data, master };
        }}
      />
    {:else if section === 'types'}
      {#if data.master.conflicts.length}<details class="notice my-3">
          <summary class="min-h-11"
            >{data.master.conflicts.length} bestehende Katalognamen zur Prüfung</summary
          >
          <p>
            Vorhandene Arten wurden erhalten und weder vereinigt noch
            überschrieben. Kategorie, Symbol und Synonyme können ausdrücklich
            bearbeitet werden.
          </p>
          {#each data.master.conflicts as conflict (conflict.key)}<p
              class="my-2"
            >
              {conflict.ids
                .map((id) => {
                  const t = data.master.types.find((t) => t.id === id);
                  return t
                    ? `${t.name} · ${t.unit} (ID ${id})`
                    : `Archivierte Art ${id}`;
                })
                .join(' / ')}
            </p>{/each}
        </details>{/if}
      {#if editingType}<form
          class="space-y-3"
          onsubmit={(e) => {
            e.preventDefault();
            saveType();
          }}
        >
          <label
            >Name<input required maxlength="200" bind:value={typeName} /></label
          ><label
            >Einheit<select
              aria-label="Einheit"
              bind:value={unit}
              disabled={!!editing && Number(editing.product_count) > 0}
              >{#each units as u (u.id)}<option value={u.id}>{u.name}</option
                >{/each}</select
            ></label
          ><label
            >Mindestbestand<input
              required
              inputmode="decimal"
              bind:value={minimum}
            /></label
          ><label
            >Kategorie<select aria-label="Kategorie" bind:value={category}
              ><option value="">Sonstiges</option
              >{#each data.master.categories as c (c.id)}<option value={c.id}
                  >{c.name}</option
                >{/each}</select
            ></label
          ><label
            >Symbol<select aria-label="Symbol" bind:value={icon}
              ><option value="fallback">Allgemeines Symbol</option
              >{#each iconChoices(data.master.types) as choice (choice.value)}<option
                  value={choice.value}>{choice.label}</option
                >{/each}</select
            ></label
          ><FoodIcon {icon} /><label
            >Synonyme (Komma-getrennt)<input bind:value={aliases} /></label
          >
          <p class="muted text-sm">
            Einheiten belegter Produktarten bleiben geschützt. Eine Archivierung
            mit Produkten oder Einkaufsbedarf wird abgewiesen.
          </p>
          <button
            class="min-h-12 rounded-lg border px-4"
            disabled={saving || blocked}>Speichern</button
          ><button
            type="button"
            class="min-h-12 px-4"
            onclick={() => {
              editingType = false;
              draftDirty = false;
            }}>Abbrechen</button
          >{#if editing}<button
              type="button"
              class="min-h-12 underline"
              disabled={saving || blocked}
              onclick={() => saveType(true)}>Archivieren</button
            >{/if}
        </form>
      {:else}<label>Produktarten durchsuchen<input bind:value={search} /></label
        ><label class="flex min-h-12 items-center gap-2"
          ><input class="!w-5" type="checkbox" bind:checked={used} />Nur
          verwendete Produktarten</label
        ><button class="min-h-12 underline" onclick={() => editType(null)}
          >Neue Produktart</button
        >{#each [...data.master.categories, { id: '', name: 'Sonstiges', position: 10000, version: '0' }] as c (c.id)}{@const list =
            visible.filter(
              (t) => (t.category_id ?? '') === c.id,
            )}{#if list.length}<h4 class="mt-4 font-bold">{c.name}</h4>
            {#each list as t (t.id)}<button
                class="flex min-h-12 w-full items-center gap-3 border-b py-2 text-left"
                onclick={() => editType(t)}
                ><FoodIcon icon={t.icon} size={26} /><span class="flex-1"
                  >{t.name}<span class="muted block text-sm"
                    >{t.product_count} Produkte · Mindestbestand {t.minimum.replace(
                      '.',
                      ',',
                    )}
                    {t.unit}</span
                  ></span
                ><span>Bearbeiten</span></button
              >{/each}{/if}{/each}{#if !visible.length}<p class="muted my-4">
            Keine passenden Produktarten. Für den gesamten Katalog „Nur
            verwendete“ ausschalten.
          </p>{/if}{/if}
    {:else if section === 'categories'}
      <h3 class="font-bold">Kategorien und Reihenfolge</h3>
      {#if editingCategory}<form
          onsubmit={(e) => {
            e.preventDefault();
            saveCategory();
          }}
        >
          <label>Name<input required bind:value={categoryName} /></label><label
            >Reihenfolge<input
              type="number"
              min="0"
              max="10000"
              required
              bind:value={position}
            /></label
          ><button class="min-h-12 underline" disabled={saving || blocked}
            >Speichern</button
          ><button
            type="button"
            class="min-h-12 px-3"
            onclick={() => {
              editingCategory = false;
              draftDirty = false;
            }}>Abbrechen</button
          >{#if categoryEdit}<button
              type="button"
              class="min-h-12 underline"
              disabled={saving || blocked}
              onclick={() => saveCategory(true)}>Archivieren</button
            >{/if}
        </form>{:else}<button
          class="min-h-12 underline"
          onclick={() => editCategory(null)}>Neue Kategorie</button
        >{#each data.master.categories as c (c.id)}<button
            class="block min-h-12 w-full border-b text-left"
            onclick={() => editCategory(c)}>{c.position} · {c.name}</button
          >{/each}{/if}
    {:else if section === 'rules'}<h3 class="font-bold">
        Bestätigte Zuordnungsregeln
      </h3>
      <p class="muted">
        Nur ausdrücklich bestätigte Regeln können eine automatische Zuordnung
        auslösen.
      </p>
      <button
        class="min-h-12 underline"
        onclick={() => {
          if (!discard()) return;
          returnSettingsFocus = false;
          if (location) {
            afterClose = onrule;
            window.history.go(-location.depth);
          } else {
            panel = null;
            onrule();
          }
        }}>Neue bestätigte Regel</button
      >{#each data.master.rules as r (r.id)}<label
          class="my-2 flex min-h-12 items-center gap-3 border-b"
          ><input
            class="!w-5"
            type="checkbox"
            checked={r.enabled}
            disabled={saving || blocked}
            onchange={(e) =>
              save('master.rule', {
                id: r.id,
                version: r.version,
                enabled: e.currentTarget.checked,
              })}
          /><span
            >{r.conditions.term} → {data.master.types.find(
              (t) => t.id === r.type_id,
            )?.name ?? 'Archivierte Produktart'}<span
              class="muted block text-sm"
              >Ausgenommen: {r.conditions.exclude.join(', ') || 'Keine'}</span
            ></span
          ></label
        >{:else}<p class="muted">Keine bestätigten Regeln</p>{/each}
    {:else if section === 'shopping'}<label
        >Einkaufsansicht<select
          value={data.preferences.value.shoppingView}
          disabled={saving || blocked}
          onchange={(e) => preference('shoppingView', e.currentTarget.value)}
          ><option value="tiles">Kacheln</option><option value="list"
            >Liste</option
          ></select
        ></label
      >
      <p class="muted">
        Die Kategorienreihenfolge gilt auch für den Einkauf. Beide Ansichten
        verwenden dieselbe gemeinsame Liste.
      </p>
    {:else if section === 'backup'}
      <p>
        Die Sicherung wird serverseitig durchgeführt. Wiederherstellung und
        Freigabe erfolgen ausschließlich durch den Operator.
      </p>
      <p>
        Letztes erfolgreiches Backup: {(backupStatus ?? backup)?.lastSuccessAt
          ? new Date((backupStatus ?? backup)!.lastSuccessAt!).toLocaleString(
              'de-DE',
            )
          : 'Siehe Operator-Status'}
      </p>
      {#if (backupStatus ?? backup)?.lastAttemptAt}<p>
          Letzter Versuch: {new Date(
            (backupStatus ?? backup)!.lastAttemptAt!,
          ).toLocaleString('de-DE')} · {(backupStatus ?? backup)?.phase ===
          'rejected'
            ? 'Start abgelehnt'
            : (backupStatus ?? backup)?.phase === 'running'
              ? 'Läuft'
              : (backupStatus ?? backup)?.phase === 'success'
                ? 'Abgeschlossen'
                : (backupStatus ?? backup)?.attemptStarted
                  ? 'Begonnene Sicherung fehlgeschlagen'
                  : 'Fehlgeschlagener Versuch'}
        </p>{/if}
      {#if (backupStatus ?? backup)?.failure}<p role="alert">
          {backupFailureText((backupStatus ?? backup)?.failure)}
        </p>{/if}<a
        class="block min-h-12 underline"
        href={data.about.recovery}
        target="_blank"
        rel="noreferrer">Backup- und Restore-Anleitung</a
      >
    {:else if section === 'about'}<h3 class="text-xl font-bold">
        {data.about.name}
        {data.about.version}
      </h3>
      <dl class="my-3 space-y-3">
        <div>
          <dt>Build-Commit</dt>
          <dd class="break-all font-mono text-sm">{data.about.commit}</dd>
        </div>
        <div>
          <dt>Datenbankschemaversion</dt>
          <dd>{data.about.schemaVersion}</dd>
        </div>
      </dl>
      <a
        class="block min-h-12 underline"
        href={data.about.repository}
        target="_blank"
        rel="noreferrer">GitHub-Repository</a
      ><a
        class="block min-h-12 underline"
        href={data.about.releaseNotes}
        target="_blank"
        rel="noreferrer">Release Notes der installierten Version</a
      ><a
        class="block min-h-12 underline"
        href={data.about.recovery}
        target="_blank"
        rel="noreferrer">Backup und Wiederherstellung</a
      >
      <h4 class="mt-3 font-bold">Lizenzen und Danksagungen</h4>
      <p>
        Food Icon Pack (Free Classic), © Michael Bollin, unveränderte lokale
        SVGs unter CC BY 4.0. Vielen Dank!
      </p>
      <a
        class="block min-h-11 underline"
        href="https://foodiconpack.com/license"
        target="_blank"
        rel="noreferrer">Food Icon Pack · Lizenz und Urheber</a
      >
      <p>
        Open Food Facts: Daten ODbL 1.0, Inhalte DbCL 1.0, Produktfotos CC
        BY-SA. Lucide: ISC. Svelte, SvelteKit, Tailwind und weitere Komponenten:
        siehe Lizenznachweise.
      </p>
      <a
        class="block min-h-11 underline"
        href={`${data.about.repository}/blob/${data.about.commit === 'unavailable' ? 'main' : data.about.commit}/THIRD_PARTY_NOTICES.md`}
        target="_blank"
        rel="noreferrer">Alle Lizenznachweise</a
      >{/if}
  </SettingsShell>
{/if}

{#if panel === 'history'}<ActivityPanel
    {role}
    {timezone}
    onback={closeSettings}
  />{/if}
