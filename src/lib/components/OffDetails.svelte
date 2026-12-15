<script lang="ts">
  import ProductImage from './ProductImage.svelte';
  import {
    providerText,
    nutritionTables,
    type Profile,
  } from '#lib/off-presentation.js';
  let {
    product,
  }: {
    product: {
      name: string;
      image: string | null;
      image_status?: string;
      image_source?: string | null;
      profile?: Profile;
      overrides?: Record<string, unknown>;
      barcodes?: Array<{ code: string; amount: string; unit: string }>;
    };
  } = $props();
  const tables = $derived(nutritionTables(product.profile));
  const score = $derived(
    providerText(product.profile, 'nutriscore').toLowerCase(),
  );
</script>

<div class="flex items-start gap-4">
  <ProductImage hash={product.image} name={product.name} large />
  <div class="min-w-0">
    <h3 class="break-words text-xl font-bold">{product.name}</h3>
    <p>{providerText(product.profile, 'brands', product.overrides?.brands)}</p>
    {#each product.barcodes ?? [] as barcode (barcode.code)}<p
        class="break-words"
      >
        {barcode.amount.replace('.', ',')}
        {barcode.unit} · EAN/Barcode {barcode.code}
      </p>{/each}
  </div>
</div>
<p class="muted mt-3">
  {product.image
    ? 'Produktbild lokal gespeichert'
    : product.image_status === 'missing'
      ? 'Kein Bild bei OFF verfügbar'
      : product.image_status === 'failed'
        ? 'Bildabruf fehlgeschlagen'
        : 'Bildstatus unbekannt oder noch nicht geprüft'}
</p>
{#if product.image_source}<a
    class="min-h-11 inline-flex items-center underline"
    href={product.image_source}
    target="_blank"
    rel="noreferrer">Ursprüngliche Bildquelle</a
  >{/if}
<section class="my-4">
  <h3 class="font-bold">Nutri-Score</h3>
  <div
    class="mt-2 flex gap-2"
    aria-label={`Nutri-Score: ${['a', 'b', 'c', 'd', 'e'].includes(score) ? score.toUpperCase() : 'keine Angabe'}`}
  >
    {#each ['a', 'b', 'c', 'd', 'e'] as letter, index (letter)}<span
        class="flex h-11 w-11 items-center justify-center rounded-lg border font-bold"
        style:background-color={[
          '#038141',
          '#85bb2f',
          '#fecb02',
          '#ee8100',
          '#e63e11',
        ][index]}
        style:color={index === 0 || index === 4 ? 'white' : 'black'}
        class:ring-4={score === letter}
        class:ring-current={score === letter}
        class:opacity-40={score !== letter}>{letter.toUpperCase()}</span
      >{/each}
  </div>
  {#if !['a', 'b', 'c', 'd', 'e'].includes(score)}<p class="muted">
      Keine Bewertung verfügbar
    </p>{/if}
</section>
{#each tables as table (table.title)}<section class="my-4">
    <h3 class="font-bold">Nährwerte · {table.title}</h3>
    <table class="mt-2 w-full text-sm">
      <caption class="text-left">{table.basis} · Providerangabe</caption><tbody
        >{#each table.rows as row (row.name + row.unit)}<tr class="border-b"
            ><th class="py-2 text-left font-normal" scope="row">{row.name}</th
            ><td class="py-2 text-right"
              >{row.value === null
                ? 'Keine Angabe'
                : `${row.value} ${row.unit}`}</td
            ></tr
          >{/each}</tbody
      >
    </table>
  </section>{:else}<p class="my-4 muted">
    Keine Nährwerte mit belegter Bezugsgröße verfügbar.
  </p>{/each}
{#each [['ingredients', 'Zutaten'], ['allergens', 'Allergene'], ['packaging', 'Verpackung'], ['generic', 'Bezeichnung']] as [key, title] (key)}<section
    class="my-4"
  >
    <h3 class="font-bold">{title}</h3>
    <p class="whitespace-pre-wrap break-words">
      {providerText(product.profile, key, product.overrides?.[key])}
    </p>
  </section>{/each}
{#if typeof product.profile?.source === 'string'}<p class="muted text-sm">
    Produktdaten: <a
      href={product.profile.source}
      class="underline"
      target="_blank"
      rel="noreferrer">Open Food Facts</a
    > · ODbL 1.0 / DbCL 1.0 · Produktbilder CC BY-SA 3.0. Fehlende Angaben werden
    nicht als 0 interpretiert.
  </p>{/if}
