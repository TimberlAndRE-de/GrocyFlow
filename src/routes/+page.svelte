<script lang="ts">
  import {
    browserOperation,
    browserRequestTiming,
    browserFailed,
    type BrowserOperation,
  } from '#lib/browser-timing.js';
  import { onMount } from 'svelte';
  import { fly } from 'svelte/transition';
  import DueView from '#lib/components/DueView.svelte';
  import {
    sortStock,
    sortPreference,
    earliestByProduct,
    dueBatches,
    householdDay,
    untilNextDay,
    type SortMode,
  } from '#lib/stock-view.js';
  import { beginGesture, moveGesture, endGesture } from '#lib/swipe.js';
  import { refreshAll } from '$app/navigation';
  import {
    Leaf,
    SunMoon,
    LogOut,
    Search,
    Plus,
    Minus,
    Package,
    RefreshCw,
    ChevronDown,
  } from '@lucide/svelte';
  import Button from '#lib/components/ui/button/button.svelte';
  import Modal from '#lib/components/Modal.svelte';
  import Scanner from '#lib/components/Scanner.svelte';
  import { realExpiry } from '#lib/domain.js';
  import type { Details, Suggestion } from '#lib/types.js';
  let { data } = $props();
  let search = $state('');
  let message = $state('');
  let failed = $state(false);
  let busy = $state(false);
  let mode = $state<'add' | 'consume'>('add');
  let scanner = $state(false);
  let addOpen = $state(false);
  let createOpen = $state(false);
  let code = $state('');
  let product = $state<Details | null>(null);
  let amount = $state(1);
  let unit = $state('');
  let location = $state('');
  let date = $state('');
  let suggestion = $state<Suggestion>({});
  let name = $state('');
  let purchaseUnit = $state('');
  let factor = $state(1);
  let sorting = $state<SortMode>('name-asc');
  let tab = $state<'stock' | 'due'>('stock');
  let reduced = $state(true);
  let today = $state('');
  const currentDay = $derived(today || data.today);
  let expanded = $state<string[]>([]);
  let pendingRollover = $state(false);
  $effect(() => {
    if (pendingRollover && !blocked) {
      pendingRollover = false;
      void refresh();
    }
  });
  let gesture: ReturnType<typeof beginGesture> = null;
  const blocked = $derived(busy || scanner || addOpen || createOpen);
  const dates = $derived(earliestByProduct(data.batches));
  const rows = $derived(
    dueBatches(data.stock, data.batches, currentDay, search),
  );
  onMount(() => {
    try {
      sorting = sortPreference(localStorage.getItem('grocyflow-sort'));
    } catch {
      /* Storage may be disabled. */
    }
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const motion = () => {
      reduced = media.matches;
    };
    motion();
    media.addEventListener('change', motion);
    let timer: ReturnType<typeof setTimeout>;
    const rollover = () => {
      clearTimeout(timer);
      if (document.visibilityState !== 'visible') return;
      const next = householdDay(Date.now(), data.timezone);
      const changed = next !== (today || data.today);
      today = next;
      if (changed) {
        if (blocked) pendingRollover = true;
        else void refresh();
      }
      if (document.visibilityState === 'visible')
        timer = setTimeout(rollover, untilNextDay(Date.now(), data.timezone));
    };
    rollover();
    document.addEventListener('visibilitychange', rollover);
    window.addEventListener('pageshow', rollover);
    return () => {
      clearTimeout(timer);
      media.removeEventListener('change', motion);
      document.removeEventListener('visibilitychange', rollover);
      window.removeEventListener('pageshow', rollover);
    };
  });
  function selectSort(value: string) {
    sorting = sortPreference(value);
    try {
      localStorage.setItem('grocyflow-sort', sorting);
    } catch {
      /* Optional preference. */
    }
  }
  function selectTab(next: 'stock' | 'due') {
    if (!blocked && !document.querySelector('[role=dialog]')) tab = next;
  }
  function tabKey(event: KeyboardEvent) {
    const next =
      event.key === 'ArrowRight' || event.key === 'End'
        ? 'due'
        : event.key === 'ArrowLeft' || event.key === 'Home'
          ? 'stock'
          : null;
    if (next) {
      event.preventDefault();
      selectTab(next);
      document.getElementById('tab-' + next)?.focus();
    }
  }
  function pointerStart(event: PointerEvent) {
    if (event.pointerType !== 'touch') return;
    if (!event.isPrimary) {
      gesture = null;
      return;
    }
    gesture = beginGesture(
      event.clientX,
      event.clientY,
      window.innerWidth,
      performance.now(),
      blocked,
      !!(event.target as Element).closest(
        'button,a,input,select,textarea,summary,[role="dialog"],video',
      ),
    );
  }
  function pointerMove(event: PointerEvent) {
    if (gesture) moveGesture(gesture, event.clientX, event.clientY);
  }
  function pointerEnd(event: PointerEvent) {
    const direction = gesture
      ? endGesture(
          gesture,
          event.clientX,
          event.clientY,
          performance.now(),
          blocked,
        )
      : null;
    gesture = null;
    if (direction === 'left' && tab === 'stock') selectTab('due');
    if (direction === 'right' && tab === 'due') selectTab('stock');
  }

  let imageErrors = $state<Record<string, boolean>>({});
  let operation = '';
  let creating = false;
  const filtered = $derived(
    sortStock(
      data.stock,
      data.batches,
      data.batchError ? 'name-asc' : sorting,
      search,
    ),
  );
  function unitName(id: string) {
    const u = data.units.find((u) => String(u.id) === String(id));
    return u?.name_plural || u?.name || 'Einheiten';
  }
  function locationName(id: string) {
    return (
      data.locations.find((l) => String(l.id) === String(id))?.name ||
      'Unbekannter Lagerort'
    );
  }
  function displayDate(value: string | null | undefined) {
    const d = realExpiry(value);
    return d
      ? new Intl.DateTimeFormat('de-DE').format(new Date(`${d}T12:00:00`))
      : 'Ohne MHD';
  }
  async function api(path: string, input?: Record<string, unknown>) {
    const start = performance.now();
    let response: Response | undefined;
    let success = false;
    try {
      const result = await apiRead(path, input, (r) => {
        response = r;
      });
      success = true;
      return result;
    } finally {
      const operation: BrowserOperation | 'request' = path.startsWith('lookup')
        ? 'barcode.lookup'
        : path === 'add'
          ? 'stock.add'
          : path === 'consume'
            ? 'stock.consume'
            : path === 'create'
              ? 'product.create'
              : 'request';
      browserRequestTiming(
        operation,
        start,
        response?.status,
        response?.headers.get('X-Correlation-ID') || null,
        data.logLevel === 'debug',
        success ? 'success' : 'failure',
      );
    }
  }
  async function apiRead(
    path: string,
    input: Record<string, unknown> | undefined,
    onResponse: (r: Response) => void,
  ) {
    let response: Response;
    try {
      response = await fetch(
        `/api/${path}`,
        input
          ? {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(input),
            }
          : {},
      );
    } catch {
      throw new Error(
        input
          ? 'Buchungsergebnis unklar. Bestand prüfen und nicht erneut buchen.'
          : 'Keine Verbindung zum Server.',
      );
    }
    onResponse(response);
    if (response.status === 401) {
      locationAssign();
      throw new Error('Sitzung abgelaufen.');
    }
    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error(
        input
          ? 'Buchungsergebnis unklar. Bestand prüfen und nicht erneut buchen.'
          : 'Ungültige Serverantwort.',
      );
    }
    if (!response.ok)
      throw new Error(result.message || 'Anfrage fehlgeschlagen.');
    return result;
  }
  function locationAssign() {
    window.location.assign('/login');
  }
  function notice(text: string, error = false) {
    message = text;
    failed = error;
  }
  async function refresh() {
    await browserOperation('stock.refresh', data.logLevel === 'debug', () =>
      refreshAll(),
    );
  }
  async function start(next: 'add' | 'consume') {
    if (busy) return;
    mode = next;
    notice('');
    scanner = true;
  }
  async function scanned(value: string) {
    return browserOperation(
      mode === 'consume' ? 'stock.consume' : 'barcode.lookup',
      data.logLevel === 'debug',
      () => scannedRead(value),
    );
  }
  async function scannedRead(value: string) {
    if (busy) return;
    scanner = false;
    busy = true;
    code = value;
    try {
      operation = (await api('operation')).operation;
      if (mode === 'consume') {
        const result = await api('consume', { barcode: code, operation });
        notice(result.message);
        await refresh();
      } else {
        const result = await api(`lookup?barcode=${encodeURIComponent(code)}`);
        if (result.known) {
          product = result.details;
          amount = Number(result.barcode.amount);
          unit = String(result.barcode.qu_id);
          location = String(result.details.product.location_id);
          date = '';
          addOpen = true;
        } else {
          suggestion = result.suggestion;
          name = suggestion.name || '';
          location = String(
            suggestion.location_id || data.locations[0]?.id || '',
          );
          unit = String(suggestion.qu_id_stock || data.units[0]?.id || '');
          purchaseUnit = String(suggestion.qu_id_purchase || unit);
          factor = Number(suggestion.__qu_factor_purchase_to_stock || 1);
          createOpen = true;
          if (result.warning) notice(result.warning);
        }
      }
    } catch (e) {
      browserFailed();
      notice((e as Error).message, true);
      if (mode === 'consume') await refresh();
    } finally {
      busy = false;
    }
  }
  async function book() {
    return browserOperation('stock.add', data.logLevel === 'debug', () =>
      bookRead(),
    );
  }
  async function bookRead() {
    if (busy || !product) return;
    busy = true;
    addOpen = false;
    try {
      const result = await api('add', {
        operation,
        productId: product.product.id,
        amount,
        unit,
        location,
        expiry: date,
      });
      notice(result.message);
    } catch (e) {
      browserFailed();
      notice((e as Error).message, true);
    } finally {
      await refresh();
      busy = false;
    }
  }
  async function create() {
    return browserOperation('product.create', data.logLevel === 'debug', () =>
      createRead(),
    );
  }
  async function createRead() {
    if (busy || creating) return;
    busy = true;
    creating = true;
    try {
      const result = await api('create', {
        operation,
        barcode: code,
        name,
        unit,
        purchaseUnit,
        factor,
        location,
        imageUrl: suggestion.__image_url,
      });
      createOpen = false;
      notice(result.warning || result.message);
      // Re-read the actual persisted barcode and conversion before offering a separate stock write.
      const known = await api(`lookup?barcode=${encodeURIComponent(code)}`);
      if (!known.known)
        throw new Error(
          `Produkt ${result.productId} angelegt; bitte Barcode in Grocy prüfen.`,
        );
      product = known.details;
      amount = Number(known.barcode.amount);
      unit = String(known.barcode.qu_id);
      date = '';
      operation = (await api('operation')).operation;
      addOpen = true;
    } catch (e) {
      browserFailed();
      createOpen = false;
      notice((e as Error).message, true);
    } finally {
      busy = false;
      creating = false;
    }
  }
  function toggleTheme() {
    const dark = document.documentElement.classList.toggle('dark');
    localStorage.setItem('grocyflow-theme', dark ? 'dark' : 'light');
  }
</script>

<header class="border-b border-emerald-900/10 px-4 sm:px-8">
  <div class="mx-auto flex h-20 max-w-3xl items-center justify-between">
    <a href="/" class="flex items-center gap-2 text-xl font-bold tracking-tight"
      ><Leaf class="text-emerald-600" size={28} />GrocyFlow</a
    >
    <div class="flex gap-1">
      <button
        onclick={toggleTheme}
        class="icon-button"
        aria-label="Farbschema wechseln"><SunMoon size={21} /></button
      >
      <form method="POST" action="/logout">
        <button class="icon-button" aria-label="Abmelden"
          ><LogOut size={21} /></button
        >
      </form>
    </div>
  </div>
</header>
<main class="mx-auto max-w-3xl px-4 pt-8 pb-44 sm:px-8" aria-busy={busy}>
  <div class="mb-6 flex items-end justify-between">
    <div>
      <p class="muted mb-1 text-sm font-medium">DEIN ZUHAUSE. DEIN VORRAT.</p>
      <h1 class="text-3xl font-bold tracking-tight">Alles im Blick.</h1>
    </div>
    <button
      onclick={refresh}
      disabled={busy}
      class="icon-button"
      aria-label="Bestand aktualisieren"><RefreshCw size={21} /></button
    >
  </div>
  <div
    role="tablist"
    aria-label="Bestandsansichten"
    class="view-tabs mb-5 grid grid-cols-2 gap-2"
  >
    {#each [{ id: 'stock', label: 'Bestand' }, { id: 'due', label: 'Fälligkeit' }] as view (view.id)}
      <button
        role="tab"
        id={'tab-' + view.id}
        aria-controls={'panel-' + view.id}
        aria-selected={tab === view.id}
        tabindex={tab === view.id ? 0 : -1}
        disabled={blocked}
        onclick={() => selectTab(view.id as 'stock' | 'due')}
        onkeydown={tabKey}>{view.label}</button
      >
    {/each}
  </div>
  <label class="relative mb-6 block"
    ><span class="sr-only">Produkte suchen</span><Search
      class="pointer-events-none absolute top-4 left-4 muted"
      size={20}
    /><input
      class="surface pl-12"
      type="search"
      bind:value={search}
      placeholder="Vorrat durchsuchen …"
    /></label
  >
  <div aria-live="polite" aria-atomic="true">
    {#if message}<p
        class:error={failed}
        class="notice mb-5"
        role={failed ? 'alert' : 'status'}
      >
        {message}
      </p>{/if}{#if busy}<p class="muted mb-4">
        Vorgang wird verarbeitet …
      </p>{/if}
  </div>
  <div
    class="swipe-panel"
    role="region"
    aria-label="Vorrat"
    onpointerdown={pointerStart}
    onpointermove={pointerMove}
    onpointerup={pointerEnd}
    onpointercancel={() => {
      gesture = null;
    }}
  >
    {#if data.loadError}<p class="notice error" role="alert">
        {data.loadError}
      </p>{:else}
      {#if data.batchError}<p class="notice error mb-4" role="alert">
          {data.batchError}
        </p>{/if}
      {#key tab}<div
          role="tabpanel"
          id={'panel-' + tab}
          aria-labelledby={'tab-' + tab}
          tabindex="0"
          in:fly={{ x: tab === 'due' ? 12 : -12, duration: reduced ? 0 : 160 }}
        >
          {#if tab === 'due'}
            {#if !data.batchError}<DueView
                {rows}
                units={data.units}
                locations={data.locations}
              />{/if}
          {:else}
            <label class="mb-4 block"
              >Sortierung<select
                value={sorting}
                onchange={(e) => selectSort(e.currentTarget.value)}
              >
                <option value="name-asc">Name A–Z</option><option
                  value="name-desc">Name Z–A</option
                ><option value="date-asc" disabled={!!data.batchError}
                  >Frühestes Datum zuerst</option
                ><option value="date-desc" disabled={!!data.batchError}
                  >Spätestes Datum zuerst</option
                >
              </select></label
            >
            <p class="muted mb-3 text-sm">
              {filtered.length}
              {filtered.length === 1 ? 'Produkt' : 'Produkte'} · Alle Lagerorte
            </p>
            <div class="grid gap-3">
              {#each filtered as item (item.product_id)}
                {@const productId = String(item.product_id)}
                {@const best = data.batchError
                  ? realExpiry(item.best_before_date)
                  : dates.get(productId)}
                <details
                  class="surface overflow-hidden"
                  open={expanded.includes(productId)}
                  ontoggle={(event) => {
                    if (
                      event.currentTarget.open &&
                      !expanded.includes(productId)
                    )
                      expanded = [...expanded, productId];
                    else if (!event.currentTarget.open)
                      expanded = expanded.filter((id) => id !== productId);
                  }}
                >
                  <summary
                    class="flex min-h-24 list-none items-center gap-3 p-4"
                  >
                    <div
                      class="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-emerald-700/5"
                    >
                      {#if item.product.picture_file_name && !imageErrors[productId]}<img
                          src={`/api/pictures/${productId}`}
                          alt={item.product.name}
                          loading="lazy"
                          class="h-full w-full object-contain"
                          onerror={() => {
                            imageErrors[productId] = true;
                          }}
                        />{:else}<Package
                          size={28}
                          class="text-emerald-600"
                        />{/if}
                    </div>
                    <div class="min-w-0 flex-1">
                      <h2 class="font-semibold break-words">
                        {item.product.name}
                      </h2>
                      <p class="muted mt-1 text-sm">{displayDate(best)}</p>
                    </div>
                    <span class="text-right font-semibold"
                      >{Number(item.amount).toLocaleString('de-DE')}<span
                        class="muted block text-sm font-normal"
                        >{unitName(item.product.qu_id_stock)}</span
                      ></span
                    ><ChevronDown size={17} class="muted shrink-0" />
                  </summary>
                  <div class="border-t border-emerald-900/10 px-4 py-3">
                    <h3 class="mb-2 text-sm font-semibold">
                      Chargen & Lagerorte
                    </h3>
                    {#if data.batchError}<p class="notice error">
                        {data.batchError}
                      </p>{:else}<ul>
                        {#each data.batches.filter((b) => String(b.product_id) === productId) as batch (batch.id)}<li
                            class="flex justify-between gap-3 py-2 text-sm"
                          >
                            <span
                              >{locationName(batch.location_id)}<span
                                class="muted block"
                                >{displayDate(batch.best_before_date)}</span
                              ></span
                            ><span
                              >{Number(batch.amount).toLocaleString('de-DE')}
                              {unitName(item.product.qu_id_stock)}</span
                            >
                          </li>{/each}
                      </ul>{/if}
                  </div>
                </details>
              {:else}<div class="surface px-6 py-12 text-center">
                  <Package class="mx-auto mb-4 text-emerald-600" size={38} />
                  <h2 class="font-semibold">
                    {search
                      ? 'Kein Produkt gefunden.'
                      : 'Dein Vorrat ist noch leer.'}
                  </h2>
                  <p class="muted mt-2">
                    {search
                      ? 'Versuche einen anderen Suchbegriff.'
                      : 'Mit dem grünen Plus lagerst du Produkte ein.'}
                  </p>
                </div>{/each}
            </div>{/if}
        </div>{/key}{/if}
  </div>
</main>
<div
  class="fixed right-4 left-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-20 flex gap-2 sm:left-auto sm:flex-col sm:right-[max(2rem,calc((100vw-48rem)/2))]"
>
  <Button
    variant="destructive"
    class="min-h-14 flex-1 rounded-2xl px-3 text-sm shadow-lg sm:text-base"
    disabled={busy}
    onclick={() => start('consume')}><Minus size={24} />Verbrauchen</Button
  >
  <Button
    class="min-h-14 flex-1 rounded-2xl px-3 text-sm shadow-lg sm:text-base"
    disabled={busy}
    onclick={() => start('add')}><Plus size={24} />Einlagern</Button
  >
</div>
<Modal
  bind:open={scanner}
  title={mode === 'add' ? 'Produkt einlagern' : 'Direkt verbrauchen'}
>
  {#if mode === 'consume'}<p class="notice mb-4">
      Ein Scan bucht sofort eine Barcode-Menge. Grocy wählt zuerst die ältesten
      Chargen.
    </p>{/if}
  {#if scanner}<Scanner onscan={scanned} />{/if}
</Modal>
<Modal bind:open={addOpen} title="Einlagerung bestätigen" {busy}>
  <p class="mb-5 font-semibold">{product?.product.name}</p>
  <form
    onsubmit={(e) => {
      e.preventDefault();
      book();
    }}
    class="grid gap-4"
  >
    <div class="grid grid-cols-2 gap-3">
      <label
        >Menge<input
          type="number"
          min="0.000001"
          max="1000000000"
          step="any"
          bind:value={amount}
          required
        /></label
      ><label
        >Einheit<select bind:value={unit} required
          >{#each data.units as u (u.id)}<option value={String(u.id)}
              >{u.name}</option
            >{/each}</select
        ></label
      >
    </div>
    <label
      >Mindesthaltbarkeit <span class="muted">(optional)</span><input
        bind:value={date}
        placeholder="TTMMJJ oder JJJJ-MM-TT"
        inputmode="numeric"
        maxlength="10"
      /></label
    >
    <p class="muted -mt-2 text-sm">Leer lassen für „Ohne MHD“.</p>
    <label
      >Lagerort<select bind:value={location} required
        >{#each data.locations as l (l.id)}<option value={String(l.id)}
            >{l.name}</option
          >{/each}</select
      ></label
    >
    <Button type="submit" disabled={busy}>Einlagerung buchen</Button>
  </form>
</Modal>
<Modal bind:open={createOpen} title="Neues Produkt" {busy}>
  <p class="muted mb-5 text-sm">
    Barcode {code} ist noch unbekannt. Vorschläge von Grocy / Open Food Facts bitte
    prüfen.
  </p>
  <form
    onsubmit={(e) => {
      e.preventDefault();
      create();
    }}
    class="grid gap-4"
  >
    <label
      >Produktname<input bind:value={name} maxlength="200" required /></label
    >
    <label
      >Bestandseinheit<select bind:value={unit} required
        >{#each data.units as u (u.id)}<option value={String(u.id)}
            >{u.name}</option
          >{/each}</select
      ></label
    >
    <label
      >Barcode- / Einkaufseinheit<select bind:value={purchaseUnit} required
        >{#each data.units as u (u.id)}<option value={String(u.id)}
            >{u.name}</option
          >{/each}</select
      ></label
    >
    {#if unit !== purchaseUnit}<label
        >{unitName(unit)} je Barcode-Einheit<input
          type="number"
          min="0.000001"
          step="any"
          bind:value={factor}
          required
        /></label
      >{/if}
    <label
      >Standard-Lagerort<select bind:value={location} required
        >{#each data.locations as l (l.id)}<option value={String(l.id)}
            >{l.name}</option
          >{/each}</select
      ></label
    >
    {#if suggestion.__image_url}<p class="muted text-sm">
        Produktbild von Open Food Facts wird in Grocy gespeichert.
      </p>{/if}
    <p class="muted text-sm">
      Zuerst werden Produkt und Barcode angelegt. Den Bestand buchst du im
      nächsten Schritt.
    </p>
    <Button
      type="submit"
      disabled={busy || !data.units.length || !data.locations.length}
      >Produkt anlegen</Button
    >
  </form>
</Modal>
