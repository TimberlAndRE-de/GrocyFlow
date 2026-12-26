<script lang="ts">
  import type { MasterType } from '#lib/experience-types.js';
  type View = Awaited<
    ReturnType<typeof import('#lib/server/standalone.js').initialView>
  >;
  let {
    data,
    units,
    types,
    run,
    blocked,
    onbusy,
    onclean,
    refresh,
  }: {
    data: Pick<View, 'locations' | 'products' | 'mini'>;
    units: { id: string; name: string }[];
    types: MasterType[];
    run: (action: string, payload: unknown) => Promise<unknown>;
    blocked: boolean;
    onbusy: (v: boolean) => void;
    onclean: () => void;
    refresh: () => Promise<void>;
  } = $props();
  let selected = $state(''),
    mode = $state('purchase'),
    name = $state(''),
    type = $state(''),
    newType = $state(''),
    unit = $state(''),
    amount = $state(''),
    location = $state(''),
    date = $state(''),
    kind = $state('best_before'),
    code = $state(''),
    busy = $state(false),
    message = $state(''),
    failure = $state('');
  const product = $derived(data.products.find((p) => p.id === selected)),
    binding = $derived(!!product && mode === 'bind'),
    buy = $derived(!product || mode === 'purchase');
  function reset() {
    name = type = newType = unit = amount = location = date = code = '';
    kind = 'best_before';
    mode = 'purchase';
  }
  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (busy || blocked) return;
    busy = true;
    onbusy(true);
    message = failure = '';
    try {
      const value = amount.trim().replace(',', '.');
      const t = types.find((t) => t.id === type);
      const due = date ? { date, kind } : { date: null, kind: 'unknown' };
      if (selected && !product) throw Error('Produkt nicht mehr verfügbar.');
      if (product && binding)
        await run('catalog.profile', {
          productId: product.id,
          version: product.version,
          bindBarcode: { code: code.trim(), unitId: unit, amount: value },
        });
      else if (product && !buy)
        await run('inventory.consume', {
          target: {
            kind: 'product',
            productId: product.id,
            amount: value,
            unitId: product.unit_id,
          },
        });
      else
        await run('inventory.purchase', {
          manual: {
            amount: value,
            ...(product
              ? { productId: product.id, version: product.version }
              : {}),
          },
          locationId: location || product?.location_id || data.mini,
          due,
          ...(!product
            ? {
                draft: {
                  ownerConfirmed: true,
                  name: name.trim(),
                  stockUnitId: unit,
                  ...(t
                    ? { type: { id: t.id, version: t.version } }
                    : type === 'new'
                      ? {
                          type: {
                            create: { name: newType.trim(), unitId: unit },
                          },
                        }
                      : {}),
                },
              }
            : {}),
        });
      message = binding
        ? 'Barcode zugeordnet. Bestand unverändert.'
        : buy
          ? 'Produkt eingelagert.'
          : 'Verbrauch gebucht.';
      reset();
      selected = '';
      onclean();
      try {
        await refresh();
      } catch {
        message += ' Produktarten bitte neu laden.';
      }
    } catch (e) {
      failure = e instanceof Error ? e.message : 'Buchung nicht bestätigt.';
    } finally {
      busy = false;
      onbusy(false);
    }
  }
</script>

<form
  onsubmit={submit}
  oninput={() => {
    message = failure = '';
  }}
>
  {#if message}<p role="status" class="notice">{message}</p>{/if}
  {#if failure}<p role="alert" class="notice">{failure}</p>{/if}
  <fieldset disabled={busy || blocked} class="min-w-0">
    <label
      >Produkt auswählen<select bind:value={selected} onchange={reset}
        ><option value="">Neues Produkt</option>
        {#each data.products.filter((p) => !p.barcodes?.length) as p (p.id)}<option
            value={p.id}
            >{p.name} · {String(p.amount).replace('.', ',')}
            {p.unit} · #{p.id}</option
          >{/each}</select
      ></label
    >
    {#if product}
      <label
        >Aktion<select bind:value={mode}
          ><option value="purchase">Produkt nachfüllen</option><option
            value="consume">Verbrauchen</option
          ><option value="bind">Barcode zuordnen</option></select
        ></label
      >
    {:else}
      <label
        >Produktname<input required maxlength="200" bind:value={name} /></label
      >
      <label
        >Produktart<select bind:value={type}
          ><option value="">Nicht zugeordnet</option><option value="new"
            >Neue Produktart</option
          >{#each types as t (t.id)}<option value={t.id}
              >{t.name} ({t.unit})</option
            >{/each}</select
        ></label
      >
      {#if type === 'new'}<label
          >Name der Produktart<input
            required
            maxlength="200"
            bind:value={newType}
          /></label
        >{/if}
    {/if}
    {#if binding}<label
        >Barcode<input required inputmode="numeric" bind:value={code} /></label
      >
      <p class="settings-help">
        GTIN mit 8, 12, 13 oder 14 Stellen. Der Bestand bleibt unverändert.
      </p>{/if}
    {#if !product || binding}<label
        >{binding ? 'Packungseinheit' : 'Bestandseinheit'}<select
          required
          bind:value={unit}
          ><option value="">Bitte auswählen</option
          >{#each units as u (u.id)}<option value={u.id}>{u.name}</option
            >{/each}</select
        ></label
      >{/if}
    <label
      >{binding
        ? 'Packungsmenge'
        : product
          ? 'Menge in ' + product.unit
          : 'Anfangsmenge'}<input
        required
        inputmode="decimal"
        bind:value={amount}
      /></label
    >
    {#if buy}
      <label
        >Lagerort<select
          value={location || product?.location_id || data.mini}
          onchange={(e) => (location = e.currentTarget.value)}
          >{#each data.locations as l (l.id)}<option value={l.id}
              >{l.name}</option
            >{/each}</select
        ></label
      >
      <label>Datum (optional)<input type="date" bind:value={date} /></label>
      {#if date}<label
          >Datumsart<select bind:value={kind}
            ><option value="best_before">Mindesthaltbarkeit</option><option
              value="use_by">Verbrauchsdatum</option
            ></select
          ></label
        >{/if}
    {/if}
    <button class="settings-primary" type="submit"
      >{!product
        ? 'Produkt anlegen und einlagern'
        : binding
          ? 'Barcode zuordnen'
          : buy
            ? 'Produkt nachfüllen'
            : 'Verbrauchen'}</button
    >
  </fieldset>
</form>

<style>
  input,
  select {
    width: 100%;
    min-height: 44px;
  }
  button {
    width: 100%;
  }
</style>
