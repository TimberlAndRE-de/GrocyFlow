<script lang="ts">
  import { Package, CalendarDays, MapPin } from '@lucide/svelte';
  import { dueGroups, relativeDays } from '#lib/stock-view.js';
  import type { DueBatch } from '#lib/stock-view.js';
  import type { Location, Unit } from '#lib/types.js';
  let {
    rows,
    units,
    locations,
  }: { rows: DueBatch[]; units: Unit[]; locations: Location[] } = $props();
  let errors = $state<Record<string, boolean>>({});
  const counts = $derived(
    dueGroups.map((group) => ({
      ...group,
      count: rows.filter((r) => r.group === group.id).length,
    })),
  );
  function displayDate(date: string) {
    return new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC' }).format(
      new Date(`${date}T00:00:00Z`),
    );
  }
</script>

<div
  class="due-counts mb-5 grid grid-cols-3 gap-2"
  aria-label="Fällige Chargen"
>
  {#each counts.slice(0, 3) as group (group.id)}<div class="surface p-3">
      <span class="muted block text-sm">{group.label}</span><strong
        class="text-xl">{group.count}</strong
      ><span class="muted block text-sm">Chargen</span>
    </div>{/each}
</div>
<p class="muted mb-5 text-sm">
  Mindesthaltbarkeit ist kein Verbrauchsdatum. Ein überschrittenes MHD bedeutet
  nicht automatisch, dass ein Produkt ungenießbar ist.
</p>
{#each counts as group (group.id)}
  <section class="mb-6" aria-labelledby={`group-${group.id}`}>
    <h2
      id={`group-${group.id}`}
      class="mb-3 flex items-center gap-2 font-semibold"
    >
      <CalendarDays size={18} />{group.label}<span class="muted text-sm"
        >({group.count} Chargen)</span
      >
    </h2>
    <div class="grid gap-3">
      {#each rows.filter((r) => r.group === group.id) as row (`${row.batch.product_id}-${row.batch.id}`)}
        {@const unit = units.find(
          (u) => String(u.id) === String(row.product.qu_id_stock),
        )}
        <article
          class="surface due-card flex gap-3 p-4"
          data-date-type={row.type}
        >
          <div
            class="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-emerald-700/5"
          >
            {#if row.product.picture_file_name && !errors[row.product.id]}<img
                src={`/api/pictures/${row.product.id}`}
                alt={row.product.name}
                loading="lazy"
                class="h-full w-full object-contain"
                onerror={() => {
                  errors[row.product.id] = true;
                }}
              />{:else}<Package size={26} class="text-emerald-600" />{/if}
          </div>
          <div class="min-w-0 flex-1">
            <h3 class="font-semibold break-words">{row.product.name}</h3>
            <p class="mt-1 font-medium">
              {Number(row.batch.amount).toLocaleString('de-DE', {
                maximumFractionDigits: 10,
              })}
              {unit?.name_plural || unit?.name || 'Einheiten'}
            </p>
            <p class="muted mt-2 flex items-center gap-1 text-sm">
              <MapPin size={14} />{locations.find(
                (l) => String(l.id) === String(row.batch.location_id),
              )?.name || 'Unbekannter Lagerort'}
            </p>
            <p class="muted mt-1 text-sm">
              {row.type} ·
              <time datetime={row.date}>{displayDate(row.date)}</time>
            </p>
            <p
              class:overdue={row.days < 0}
              class:use-by={row.type === 'Verbrauchsdatum'}
              class="due-relative mt-2 text-sm font-semibold"
            >
              {relativeDays(row.days)}
            </p>
          </div>
        </article>
      {:else}<p class="muted text-sm">
          Keine Chargen in diesem Zeitraum.
        </p>{/each}
    </div>
  </section>
{/each}
