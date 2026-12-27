<script lang="ts">
  import { onMount } from 'svelte';
  import { Dialog } from 'bits-ui';
  import FoodIcon from './FoodIcon.svelte';
  import {
    ArrowLeft,
    Filter,
    RefreshCw,
    ChevronDown,
    PackagePlus,
    PackageMinus,
    Pencil,
    ShoppingCart,
    ShieldCheck,
    Settings2,
  } from '@lucide/svelte';
  import {
    activityDetailRows,
    activityAvatar,
    activitySummary,
  } from '#lib/activity-presentation.js';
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
    onback,
  }: { role?: string; timezone?: string; onback: () => void } = $props();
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
  let filtersOpen = $state(false),
    activeFilters = $state<string[]>([]);
  let alive = true,
    sequence = 0,
    applied = '';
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
  async function load(more = false, refresh = false) {
    if (busy) return;
    const ticket = ++sequence;
    const closeFilters = filtersOpen;
    busy = true;
    error = '';
    const params = new SvelteURLSearchParams(
      more || refresh
        ? applied
        : { scope, actor, action, q: search, from, until },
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
      if (!more) {
        if (closeFilters) filtersOpen = false;
        const chosen = Object.fromEntries(params);
        activeFilters = [
          chosen.scope === 'admin' ? 'Verwaltung' : '',
          chosen.actor
            ? (actors.find((u) => u.id === chosen.actor)?.name ??
              (chosen.actor === 'legacy' ? 'Altbestand' : 'System / Operator'))
            : '',
          chosen.action ? activityActions[chosen.action] : '',
          chosen.q ? `Name beginnt mit: ${chosen.q}` : '',
          chosen.from ? `Ab ${chosen.from.split('-').reverse().join('.')}` : '',
          chosen.until
            ? `Bis ${chosen.until.split('-').reverse().join('.')}`
            : '',
        ].filter(Boolean);
      }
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

<Dialog.Root
  open={true}
  onOpenChange={(open) => {
    if (!open) onback();
  }}
>
  <Dialog.Portal>
    <Dialog.Overlay class="activity-overlay" />
    <Dialog.Content
      class="activity-view"
      lang="de-DE"
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        document
          .querySelector<HTMLButtonElement>(
            'button[aria-label="Einstellungen"]',
          )
          ?.focus();
      }}
    >
      <header class="activity-header">
        <button
          class="icon-button"
          aria-label="Zurück zur vorherigen Ansicht"
          onclick={onback}><ArrowLeft size={21} /></button
        >
        <Dialog.Title class="activity-title">Aktivitätshistorie</Dialog.Title>
        <button
          class="icon-button filter-toggle"
          aria-label="Filter"
          aria-expanded={filtersOpen}
          aria-controls="activity-filters"
          onclick={() => (filtersOpen = !filtersOpen)}
        >
          <Filter size={20} />{#if activeFilters.length}<span
              class="filter-dot"
              aria-label="Filter aktiv"
            ></span>{/if}
        </button>
        <button
          class="icon-button"
          aria-label="Historie aktualisieren"
          disabled={busy}
          onclick={() => load(false, true)}><RefreshCw size={19} /></button
        >
      </header>
      <Dialog.Description class="sr-only"
        >Gemeinsames Haushaltsjournal. Nur lesbar. Zeiten in {timezone}.</Dialog.Description
      >
      <div class="activity-content">
        {#if activeFilters.length}<p
            class="filter-summary"
            aria-label="Aktive Filter"
          >
            {activeFilters.join(' · ')}
          </p>{/if}
        {#if filtersOpen}
          <form
            id="activity-filters"
            class="activity-filters"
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
                aria-label="Produkt / Objekt"
                aria-describedby="activity-search-help"
                maxlength="100"
                placeholder="Name beginnt mit …"
                bind:value={search}
              /><span id="activity-search-help" class="muted text-xs"
                >Suche nach dem Anfang des Namens</span
              ></label
            >
            <label class="filter-date"
              >Von<input type="date" lang="de-DE" bind:value={from} /></label
            >
            <label class="filter-date"
              >Bis einschließlich<input
                type="date"
                lang="de-DE"
                bind:value={until}
              /></label
            >
            <div class="filter-actions">
              <button class="min-h-11 rounded-lg border px-3" disabled={busy}
                >Filter anwenden / Neu laden</button
              ><button
                type="button"
                class="min-h-11 underline"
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
        {/if}
        {#if error}<p role="alert" class="notice my-3">{error}</p>{/if}
        {#if loaded && !items.length}<p class="muted py-8">
            Keine Aktivitäten für diese Auswahl.
          </p>{/if}
        {#each items as entry, index (`${entry.source}:${entry.id}`)}
          {@const summary = activitySummary(entry)}
          {@const avatar = activityAvatar(entry)}
          {@const Icon =
            entry.action === 'inventory.consume'
              ? PackageMinus
              : /^(inventory\.)/.test(entry.action)
                ? PackagePlus
                : /^(shopping\.|system\.)/.test(entry.action)
                  ? ShoppingCart
                  : /^(admin\.|security\.)/.test(entry.action)
                    ? ShieldCheck
                    : entry.action === 'preferences.set'
                      ? Settings2
                      : Pencil}
          {#if index === 0 || day(entry.occurredAt) !== day(items[index - 1].occurredAt)}<h3
              class="activity-day"
            >
              {day(entry.occurredAt)}
            </h3>{/if}
          <article
            class="activity-row"
            data-activity-key={`${entry.source}:${entry.id}`}
          >
            <details>
              <summary class="activity-summary">
                <span
                  class={`activity-avatar avatar-${avatar.color}`}
                  aria-hidden="true">{avatar.initials}</span
                >
                <span class="activity-copy">
                  <span class="activity-meta"
                    >{entry.actorName} ·
                    <time datetime={entry.occurredAt}
                      >{time(entry.occurredAt)} Uhr</time
                    ></span
                  >
                  <span class="activity-object">{summary.title}</span>
                  <span class="activity-action"
                    ><Icon size={15} aria-hidden="true" />{activityActions[
                      entry.action
                    ] ?? 'Änderung im Haushalt'}</span
                  >
                  {#if summary.summary}<span class="activity-description"
                      >{summary.summary}</span
                    >{/if}
                </span>
                <span class="activity-edge">
                  {#if summary.quantity}<span
                      class:negative={summary.negative}
                      class="activity-quantity">{summary.quantity}</span
                    >{/if}
                  <ChevronDown
                    size={18}
                    class="activity-chevron"
                    aria-hidden="true"
                  />
                  <span class="sr-only">Details öffnen oder schließen</span>
                </span>
              </summary>
              <div class="activity-details">
                {#if entry.source === 'legacy'}<p class="muted mb-4">
                    Altbestand: ursprüngliche Vorher-Werte wurden nicht erfasst.
                    Produktbezeichnung zum Zeitpunkt der Historienübernahme.
                  </p>{/if}
                {#each entry.changes as change (change.id)}
                  <section class="activity-change">
                    <h4 class="font-semibold">
                      {change.objectType === 'stock_batches'
                        ? 'Charge'
                        : change.objectType === 'inventory_movements'
                          ? 'Bestandsbewegung'
                          : change.objectName}
                    </h4>
                    {#if !change.before && entry.source !== 'legacy'}<p
                        class="muted"
                      >
                        Neu angelegt
                      </p>{/if}
                    {#if !change.after}<p>Entfernt</p>{/if}
                    <dl class="activity-values">
                      {#each activityDetailRows(change) as row (row.key)}
                        <div>
                          <dt>{row.label}</dt>
                          <dd>
                            {#if row.key === 'icon'}
                              <span class="inline-flex items-center gap-2">
                                {#if (row.changed || !change.after) && typeof change.before?.icon === 'string'}<span
                                    role="img"
                                    aria-label="Vorheriges Produktsymbol"
                                    ><FoodIcon
                                      icon={change.before.icon}
                                      size={24}
                                    /></span
                                  >{/if}
                                {#if row.changed}<span aria-hidden="true"
                                    >→</span
                                  >{/if}
                                {#if typeof change.after?.icon === 'string'}<span
                                    role="img"
                                    aria-label="Neues Produktsymbol"
                                    ><FoodIcon
                                      icon={change.after.icon}
                                      size={24}
                                    /></span
                                  >{/if}
                              </span>
                            {:else}{row.value}{/if}
                          </dd>
                        </div>
                      {/each}
                    </dl>
                  </section>
                {/each}
                {#if entry.changeCount > entry.changes.length}<p
                    class="muted text-sm"
                  >
                    {entry.changes.length} von {entry.changeCount} Änderungen
                  </p>
                  <button
                    class="min-h-11 underline"
                    disabled={busy}
                    onclick={() => details(entry)}
                    >Weitere Änderungen anzeigen</button
                  >{/if}
              </div>
            </details>
          </article>
        {/each}
        {#if busy}<p role="status" class="muted py-4">
            Historie wird geladen …
          </p>{/if}
        {#if cursor}<button
            class="activity-more"
            disabled={busy}
            onclick={() => load(true)}>Weitere Aktivitäten laden</button
          >{/if}
      </div>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>

<style>
  :global(.activity-view) {
    --surface: #fff;
    --text: #172c25;
    --muted: #526b5e;
    --border: #dce5df;
    --accent: #239965;
  }
  :global(.dark .activity-view) {
    --surface: #1b2b23;
    --text: #e6f0eb;
    --muted: #afc8b9;
    --border: #3a5044;
  }
  :global(.activity-overlay) {
    position: fixed;
    inset: 0;
    z-index: 40;
    background: rgb(0 0 0 / 0.5);
    backdrop-filter: blur(3px);
  }
  :global(.activity-view) {
    position: fixed;
    z-index: 41;
    inset: 1.5rem 1rem;
    margin-inline: auto;
    width: min(52rem, calc(100% - 2rem));
    overflow-y: auto;
    overscroll-behavior: contain;
    border-radius: 1rem;
    background: var(--surface);
    color: var(--text);
    box-shadow: 0 12px 40px rgb(0 0 0 / 0.22);
  }
  .activity-header {
    position: sticky;
    top: 0;
    z-index: 2;
    display: flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.8rem 1rem;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
  }
  :global(.activity-title) {
    flex: 1;
    min-width: 0;
    font-size: 1.125rem;
    font-weight: 700;
  }
  .activity-content {
    padding: 0.1rem 1.5rem 1.5rem;
  }
  .activity-filters {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.9rem;
    padding-block: 1rem;
    border-bottom: 1px solid var(--border);
  }
  .activity-filters label {
    min-width: 0;
  }
  .activity-filters input,
  .activity-filters select {
    width: 100%;
    min-width: 0;
  }
  .filter-actions {
    grid-column: 1 / -1;
    display: flex;
    flex-wrap: wrap;
    gap: 0.8rem;
  }
  .filter-summary {
    margin-block: 0.8rem;
    font-size: 0.8rem;
    overflow-wrap: anywhere;
  }
  .filter-toggle {
    position: relative;
  }
  .filter-dot {
    position: absolute;
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 50%;
    top: 0.45rem;
    right: 0.45rem;
    background: var(--accent);
  }
  .activity-day {
    font-size: 0.85rem;
    color: var(--muted);
    margin-block: 1rem 0.1rem;
  }
  .activity-row {
    border-bottom: 1px solid var(--border);
  }
  .activity-summary {
    display: flex;
    align-items: flex-start;
    gap: 0.75rem;
    cursor: pointer;
    list-style: none;
    padding-block: 1rem;
    border-radius: 0.3rem;
  }
  .activity-summary::-webkit-details-marker {
    display: none;
  }
  .activity-summary:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 3px;
  }
  .activity-avatar {
    flex: 0 0 2.25rem;
    height: 2.25rem;
    display: grid;
    place-items: center;
    border-radius: 50%;
    font-size: 0.8rem;
    color: white;
    margin-top: 0.15rem;
  }
  .avatar-0 {
    background: #18764f;
  }
  .avatar-1 {
    background: #3269ad;
  }
  .avatar-2 {
    background: #7951ab;
  }
  .avatar-3 {
    background: #9c4b26;
  }
  .avatar-4 {
    background: #956719;
  }
  .avatar-5 {
    background: #556373;
  }
  .activity-copy {
    display: grid;
    gap: 0.2rem;
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .activity-meta {
    color: var(--muted);
    font-size: 0.8rem;
  }
  .activity-object {
    font-weight: 650;
    line-height: 1.45;
  }
  .activity-action {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    font-size: 0.85rem;
  }
  .activity-description {
    color: var(--muted);
    font-size: 0.8rem;
  }
  .activity-edge {
    display: grid;
    justify-items: end;
    gap: 0.8rem;
    max-width: 35%;
    text-align: right;
    overflow-wrap: anywhere;
  }
  .activity-quantity {
    color: #167347;
    font-weight: 650;
    font-size: 0.95rem;
  }
  .activity-quantity.negative {
    color: #b52e39;
  }
  :global(.dark) .activity-quantity {
    color: #61dfa0;
  }
  :global(.dark) .activity-quantity.negative {
    color: #ff8a91;
  }
  :global(.activity-chevron) {
    color: var(--muted);
    transition: transform 0.12s;
  }
  details[open] :global(.activity-chevron) {
    transform: rotate(180deg);
  }
  .activity-details {
    margin-left: 3rem;
    padding-bottom: 1rem;
    font-size: 0.875rem;
    overflow-wrap: anywhere;
  }
  .activity-change {
    padding-block: 0.65rem;
    border-top: 1px solid var(--border);
  }
  .activity-values > div {
    display: grid;
    grid-template-columns: minmax(7rem, 1fr) minmax(0, 2fr);
    gap: 0.25rem 1rem;
    padding-block: 0.3rem;
    align-items: baseline;
  }
  .activity-values dd {
    min-width: 0;
    text-align: right;
    overflow-wrap: anywhere;
    font-variant-numeric: tabular-nums;
  }
  .activity-values dt {
    color: var(--muted);
    font-size: 0.8rem;
  }
  .activity-more {
    min-height: 3rem;
    width: 100%;
    margin-top: 0.5rem;
    font-size: 0.85rem;
  }
  @media (max-width: 600px) {
    :global(.activity-view) {
      inset: 0;
      width: 100%;
      border-radius: 0;
      padding-top: env(safe-area-inset-top);
      padding-bottom: env(safe-area-inset-bottom);
    }
    .activity-header {
      padding: 0.55rem 0.5rem;
      gap: 0.1rem;
    }
    .activity-content {
      padding-inline: 1rem;
    }
    .activity-summary {
      gap: 0.65rem;
      padding-block: 0.85rem;
    }
    .activity-filters {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0.65rem 0.75rem;
      padding-block: 0.75rem;
    }
    .activity-filters label {
      grid-column: 1 / -1;
    }
    .activity-filters .filter-date {
      grid-column: auto;
    }
    .activity-filters input,
    .activity-filters select {
      margin-top: 0.25rem;
      padding: 0.5rem 0.6rem;
    }
    .filter-actions {
      position: sticky;
      bottom: 0;
      z-index: 1;
      background: var(--surface);
      padding-block: 0.5rem;
      gap: 0.5rem;
      border-top: 1px solid var(--border);
    }
    .filter-actions button {
      flex: 1 1 8rem;
    }
    .activity-edge {
      max-width: 30%;
    }
    .activity-details {
      margin-left: 0;
    }
  }
  @media (max-width: 359px) {
    .activity-filters .filter-date {
      grid-column: 1 / -1;
    }
    .activity-values > div {
      grid-template-columns: minmax(0, 1fr);
      gap: 0.1rem;
    }
    .activity-values dd {
      text-align: left;
    }
  }
</style>
