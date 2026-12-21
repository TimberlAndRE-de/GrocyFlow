<script lang="ts">
  import { onMount } from 'svelte';
  import { SvelteURLSearchParams } from 'svelte/reactivity';
  import { householdDay } from '#lib/household-day.js';
  import { api } from '#lib/pending-command.js';
  import {
    activityActions,
    type ActivityEntry,
    type ActivityPage,
  } from '#lib/activity-types.js';
  let {
    role = 'user',
    timezone = 'Europe/Berlin',
  }: { role?: string; timezone?: string } = $props();
  let items = $state<ActivityEntry[]>([]),
    actors = $state<ActivityPage['actors']>([]),
    cursor = $state<string | null>(null);
  let actor = $state(''),
    action = $state(''),
    search = $state(''),
    from = $state(''),
    until = $state(''),
    scope = $state('business');
  let busy = $state(false),
    error = $state(''),
    loaded = $state(false);
  let alive = true,
    sequence = 0,
    applied = '';
  const fields: Record<string, string> = {
    name: 'Name',
    display_name: 'Anzeigename',
    state: 'Status',
    remaining: 'Chargenbestand',
    delta: 'Mengenänderung',
    unit: 'Einheit',
    location: 'Lagerort',
    productType: 'Produktart',
    category: 'Kategorie',
    minimum: 'Mindestbestand',
    package_amount: 'Packungsmenge',
    numerator: 'Bedarf (Zähler)',
    denominator: 'Bedarf (Nenner)',
    package_requests: 'Packungswünsche',
    text: 'Artikel',
    done: 'Gekauft',
    due_date: 'Haltbarkeitsdatum',
    date_kind: 'Datumsart',
    role: 'Rolle',
    active: 'Aktiv',
    must_change_password: 'Passwortwechsel erforderlich',
    archived_at: 'Archiviert',
    conditions: 'Regelbedingungen',
    term: 'Suchbegriff',
    exclude: 'Ausnahmen',
    confirmed: 'Bestätigt',
    enabled: 'Aktiviert',
    overrides: 'Eigene Produktangaben',
    metadata: 'Produktangaben',
    brands: 'Marke',
    generic: 'Beschreibung',
    ingredients: 'Zutaten',
    allergens: 'Allergene',
    position: 'Reihenfolge',
    icon: 'Symbol',
    aliases: 'Synonyme',
    off_tags: 'Zuordnung',
    excludes: 'Ausnahmen',
    excluded: 'Ausgeschlossen',
    value: 'Einstellungen',
    due: 'Haltbarkeit',
    leadDays: 'Vorlauf (Tage)',
    off: 'Daten- und Bildhinweise',
    backupSuccess: 'Erfolgreiche Backups',
    backupFailure: 'Backupfehler',
    minimumStock: 'Mindestbestand',
    toasts: 'Kurze Hinweise',
    shoppingView: 'Einkaufsansicht',
    app_group: 'Haushaltskategorie',
    origin: 'Quelle',
    quantity: 'Füllmenge',
    nutriscore: 'Nutri-Score',
    packaging: 'Verpackung',
    nutrition: 'Nährwerte',
    nutritionBasis: 'Bezugsmenge',
    nutritionPreparedBasis: 'Bezugsmenge zubereitet',
    'energy-kj_100g': 'Energie (kJ/100g)',
    'energy-kcal_100g': 'Energie (kcal/100g)',
    fat_100g: 'Fett (g/100g)',
    'saturated-fat_100g': 'Gesättigte Fettsäuren (g/100g)',
    carbohydrates_100g: 'Kohlenhydrate (g/100g)',
    sugars_100g: 'Zucker (g/100g)',
    fiber_100g: 'Ballaststoffe (g/100g)',
    proteins_100g: 'Eiweiß (g/100g)',
    salt_100g: 'Salz (g/100g)',
    sodium_100g: 'Natrium (g/100g)',
    nova: 'NOVA',
    ecoscore: 'Umweltbewertung',
  };
  function value(v: unknown): string {
    if (v === null || v === undefined) return 'Nicht erfasst';
    if (typeof v === 'boolean') return v ? 'Ja' : 'Nein';
    if (typeof v === 'object' && !Array.isArray(v) && 'state' in v) {
      const datum = v as { state: string; value?: unknown };
      return datum.state === 'value'
        ? value(datum.value)
        : datum.state === 'missing'
          ? 'Nicht erfasst'
          : datum.state === 'not_applicable'
            ? 'Nicht zutreffend'
            : 'Unbekannt';
    }
    if (Array.isArray(v)) return v.map(value).join(', ') || 'Keine';
    if (typeof v === 'object')
      return (
        Object.entries(v)
          .filter(([k]) => !k.endsWith('_id'))
          .map(([k, x]) => `${fields[k] ?? 'Angabe'}: ${value(x)}`)
          .join(' · ') || 'Keine Angaben'
      );
    const names: Record<string, string> = {
      active: 'Aktiv',
      draft: 'Entwurf',
      archived: 'Archiviert',
      admin: 'Administrator',
      user: 'Benutzer',
      best_before: 'MHD',
      use_by: 'Verbrauchsdatum',
      unknown: 'Unbekannt',
      all: 'Alle',
      relevant: 'Wichtige',
      bell: 'Nur Glocke',
      tiles: 'Kacheln',
      list: 'Liste',
    };
    return names[String(v)] ?? String(v);
  }
  const time = (v: string) =>
    new Intl.DateTimeFormat('de-DE', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(v));
  function day(v: string) {
    const options = {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    } as const;
    const fmt = new Intl.DateTimeFormat('de-DE', options),
      date = fmt.format(new Date(v)),
      today = householdDay(Date.now(), timezone),
      recorded = householdDay(Date.parse(v), timezone),
      yesterday = new Date(Date.parse(today + 'T12:00:00Z') - 86400000)
        .toISOString()
        .slice(0, 10);
    if (recorded === today) return 'Heute';
    if (recorded === yesterday) return 'Gestern';
    return date;
  }
  async function load(more = false) {
    if (busy) return;
    const ticket = ++sequence;
    busy = true;
    error = '';
    const params = new SvelteURLSearchParams(
      more ? applied : { scope, actor, action, q: search, from, until },
    );
    for (const [k, v] of [...params]) if (!v) params.delete(k);
    if (more && cursor) params.set('cursor', cursor);
    try {
      const result = (await api('history?' + params)) as ActivityPage;
      if (!alive || ticket !== sequence) return;
      items = more ? [...items, ...result.items] : result.items;
      actors = result.actors;
      cursor = result.cursor;
      loaded = true;
      params.delete('cursor');
      applied = params.toString();
    } catch (e) {
      if (alive && ticket === sequence)
        error =
          e instanceof Error
            ? e.message
            : 'Historie konnte nicht geladen werden.';
    } finally {
      if (alive && ticket === sequence) busy = false;
    }
  }
  async function details(entry: ActivityEntry) {
    if (busy) return;
    busy = true;
    error = '';
    const after = entry.changes.length > 3 ? entry.changes.at(-1)!.id : '0';
    try {
      const result = await api(
        'history?' +
          new SvelteURLSearchParams({
            scope:
              new SvelteURLSearchParams(applied).get('scope') ?? 'business',
            detail: entry.id,
            source: entry.source,
            after,
            limit: '50',
          }).toString(),
      );
      if (!alive) return;
      entry.changes =
        after === '0' ? result.changes : [...entry.changes, ...result.changes];
    } catch (e) {
      if (alive)
        error = e instanceof Error ? e.message : 'Details nicht verfügbar.';
    } finally {
      if (alive) busy = false;
    }
  }
  onMount(() => {
    const invalid = () => {
      alive = false;
      sequence++;
      items = [];
      actors = [];
      cursor = null;
    };
    window.addEventListener('grocyflow:identity-invalid', invalid);
    void load();
    return () => {
      invalid();
      window.removeEventListener('grocyflow:identity-invalid', invalid);
    };
  });
</script>

<h3 class="font-bold">Aktivitätshistorie</h3>
<p class="muted my-2 text-sm">
  Gemeinsames Haushaltsjournal · nur lesbar · Zeiten in {timezone}
</p>
<form
  class="my-3 grid gap-3 sm:grid-cols-2"
  onsubmit={(e) => {
    e.preventDefault();
    void load();
  }}
>
  {#if role === 'admin'}<label
      >Bereich<select bind:value={scope}
        ><option value="business">Haushaltsaktivitäten</option><option
          value="admin">Administrative Ereignisse (30 Tage)</option
        ></select
      ></label
    >{/if}
  <label
    >Benutzer<select bind:value={actor}
      ><option value="">Alle Benutzer</option><option value="legacy"
        >Nicht erfasst (Altbestand)</option
      ><option value="system">System / Operator</option
      >{#each actors as user (user.id)}<option value={user.id}
          >{user.name}</option
        >{/each}</select
    ></label
  >
  <label
    >Aktion<select bind:value={action}
      ><option value="">Alle Aktionen</option
      >{#each Object.entries(activityActions).filter( ([key]) => (scope === 'admin' ? /^(admin|security)\./.test(key) : !/^(admin|security)\./.test(key)) ) as [key, title] (key)}<option
          value={key}>{title}</option
        >{/each}</select
    ></label
  >
  <label
    >Produkt / Objekt<input
      type="search"
      maxlength="100"
      placeholder="Name beginnt mit …"
      bind:value={search}
    /></label
  >
  <label>Von<input type="date" bind:value={from} /></label><label
    >Bis einschließlich<input type="date" bind:value={until} /></label
  >
  <div class="flex flex-wrap gap-3 sm:col-span-2">
    <button class="min-h-12 rounded-lg border px-3" disabled={busy}
      >Filter anwenden / Neu laden</button
    ><button
      type="button"
      class="min-h-12 underline"
      disabled={busy}
      onclick={() => {
        actor = '';
        action = '';
        search = '';
        from = '';
        until = '';
        scope = 'business';
        void load();
      }}>Filter zurücksetzen</button
    >
  </div>
</form>
{#if error}<p role="alert" class="notice my-3">{error}</p>{/if}
{#if loaded && !items.length}<p class="my-5 muted">
    Keine Aktivitäten für diese Auswahl.
  </p>{/if}
{#each items as entry, index (`${entry.source}:${entry.id}`)}
  {#if index === 0 || day(entry.occurredAt) !== day(items[index - 1].occurredAt)}<h4
      class="my-4 font-bold"
    >
      {day(entry.occurredAt)}
    </h4>{/if}
  <article class="my-3 rounded-xl border p-3">
    <p class="muted text-sm">
      {entry.actorName} ·
      <time datetime={entry.occurredAt}>{time(entry.occurredAt)}</time>
    </p>
    <h5 class="font-semibold">
      {activityActions[entry.action] ?? 'Fachliche Änderung'}
    </h5>
    {#if entry.source === 'legacy'}<p class="muted text-sm">
        Altbestand: ursprüngliche Vorher-Werte wurden nicht erfasst.
        Produktbezeichnung zum Zeitpunkt der Historienübernahme.
      </p>{/if}
    {#each entry.changes as change (change.id)}
      <details class="my-2 rounded-lg border p-2">
        <summary class="min-h-11 cursor-pointer font-medium"
          >{change.objectName}{#if change.after?.delta}
            · {String(change.after.delta).startsWith('-')
              ? 'Verbrauch'
              : 'Zugang'}
            {String(change.after.delta)}
            {String(change.after.unit ?? '')}{/if}</summary
        >
        {#if !change.before}<p class="muted">
            {entry.source === 'legacy'
              ? 'Vorher: nicht erfasst'
              : 'Neu angelegt'}
          </p>{/if}
        {#if !change.after}<p>Entfernt</p>{/if}
        <dl class="space-y-2 break-words">
          {#each [...new Set( [...Object.keys(change.before ?? {}), ...Object.keys(change.after ?? {})] )] as key (key)}<div
            >
              <dt class="font-semibold">{fields[key] ?? 'Fachwert'}</dt>
              <dd>
                {value(change.before?.[key])} → {value(change.after?.[key])}
              </dd>
            </div>{/each}
        </dl>
      </details>
    {/each}
    {#if entry.changeCount > entry.changes.length}<p class="muted text-sm">
        {entry.changes.length} von {entry.changeCount} Änderungen
      </p>
      <button
        class="min-h-12 underline"
        disabled={busy}
        onclick={() => details(entry)}>Weitere Änderungen anzeigen</button
      >{/if}
  </article>
{/each}
{#if busy}<p role="status">Historie wird geladen …</p>{/if}
{#if cursor}<button
    class="min-h-12 rounded-lg border px-4"
    disabled={busy}
    onclick={() => load(true)}>Weitere Aktivitäten laden</button
  >{/if}
