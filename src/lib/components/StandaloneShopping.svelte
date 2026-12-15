<script lang="ts">
  import { Check, Plus } from '@lucide/svelte';
  import { tick } from 'svelte';
  import FoodIcon from './FoodIcon.svelte';
  import { shoppingPresentation } from '#lib/shopping-presentation.js';
  import type { Category } from '#lib/experience-types.js';
  type Shopping = Awaited<
    ReturnType<
      typeof import('#lib/server/shopping/engine.js').ShoppingEngine.prototype.list
    >
  >;
  type Types = Awaited<
    ReturnType<
      typeof import('#lib/server/shopping/engine.js').ShoppingEngine.prototype.types
    >
  >;
  let {
    shopping,
    types,
    categories,
    desired,
    view,
    blocked,
    oncheck,
    onview,
    onadd,
    onfree,
    onfinish,
    finishing,
  }: {
    shopping: Shopping;
    types: Types;
    categories: Category[];
    desired: Record<string, boolean>;
    view: 'tiles' | 'list';
    blocked: boolean;
    oncheck: (id: string, done: boolean) => void;
    onview: (v: 'tiles' | 'list') => void;
    onadd: (id: string) => void;
    onfree: () => void;
    onfinish: () => void;
    finishing: boolean;
  } = $props();
  let search = $state('');
  async function toggle(id: string, done: boolean, target: HTMLElement) {
    const focused = document.activeElement === target;
    oncheck(id, done);
    await tick();
    if (focused)
      document
        .querySelector<HTMLElement>(`[data-shopping-entry="${id}"]`)
        ?.focus({ preventScroll: true });
  }
  const done = (item: Shopping['items'][number]) =>
    desired[item.id] ?? item.done;
  const cart = $derived(shopping.items.filter(done));
  const open = $derived(shopping.items.filter((i) => !done(i)));
  const matches = $derived(
    search.trim()
      ? types
          .filter((t) =>
            [t.name, ...(t.aliases ?? [])].some((n) =>
              n
                .toLocaleLowerCase('de')
                .includes(search.toLocaleLowerCase('de')),
            ),
          )
          .slice(0, 20)
      : [],
  );
  const groups = $derived(
    [
      ...categories.map((c) => ({
        id: c.id,
        name: c.name,
        items: open.filter((i) => i.type?.categoryId === c.id),
      })),
      {
        id: 'none',
        name: 'Sonstiges',
        items: open.filter(
          (i) => !categories.some((c) => c.id === i.type?.categoryId),
        ),
      },
    ].filter((g) => g.items.length),
  );
</script>

<div class="mb-4 flex flex-wrap items-center gap-2">
  <button
    class="min-h-12 rounded-lg border px-3"
    aria-pressed={view === 'tiles'}
    onclick={() => onview('tiles')}>Kachelansicht</button
  ><button
    class="min-h-12 rounded-lg border px-3"
    aria-pressed={view === 'list'}
    onclick={() => onview('list')}>Listenansicht</button
  ><button class="min-h-12 rounded-lg border px-3" onclick={onfree}
    >Freitext</button
  >
</div>
<label class="block"
  >Artikel hinzufügen<input
    aria-label="Artikel hinzufügen"
    bind:value={search}
    placeholder="Produktart oder Synonym suchen"
  /></label
>
{#if search}<div class="surface my-3 max-h-72 overflow-y-auto p-2">
    {#each matches as t (t.id)}<button
        class="flex min-h-12 w-full items-center gap-3 rounded-lg border-b p-2 text-left"
        disabled={blocked}
        onclick={() => {
          onadd(t.id);
          search = '';
        }}
        ><FoodIcon icon={t.icon} size={28} /><span class="min-w-0 flex-1"
          >{t.name}<span class="muted block text-sm"
            >{categories.find((c) => c.id === t.categoryId)?.name ??
              'Sonstiges'}</span
          ></span
        ><Plus size={20} /></button
      >{:else}<p>
        Keine passende Produktart. Eigene Produktart unter Einstellungen anlegen
        oder Freitext verwenden.
      </p>{/each}
  </div>{/if}
<p class="muted my-3" aria-live="polite">
  {cart.length} von {shopping.items.length} Artikeln im Einkaufswagen
</p>
{#each shopping.reviewTypes as t (t.id)}<p role="alert" class="notice">
    {t.name}: Mengenumrechnung prüfen.
  </p>{/each}
{#snippet itemView(item: Shopping['items'][number])}{@const info =
    shoppingPresentation(item)}
  {#if view === 'tiles'}<button
      class="surface relative flex min-h-36 min-w-0 flex-col items-center justify-start gap-2 rounded-xl border p-3 text-center disabled:opacity-60"
      class:opacity-60={done(item)}
      aria-pressed={done(item)}
      aria-busy={Object.hasOwn(desired, item.id)}
      data-shopping-entry={item.id}
      aria-label={`${item.text ?? item.type?.name}, ${info.quantity}${done(item) ? ', im Einkaufswagen' : ''}`}
      disabled={blocked}
      onclick={(e) => toggle(item.id, !done(item), e.currentTarget)}
      ><FoodIcon icon={item.type?.icon} size={40} />{#if done(item)}<Check
          size={22}
          class="absolute right-2 top-2"
          aria-hidden="true"
        />{/if}<strong
        class="w-full break-words text-sm"
        class:line-through={done(item)}>{item.text ?? item.type?.name}</strong
      ><span class="text-sm font-semibold">{info.quantity}</span><span
        class="muted text-xs">{info.origin}</span
      >{#if Object.hasOwn(desired, item.id)}<span class="muted text-xs"
          >Wird gespeichert…</span
        >{/if}</button
    >
  {:else}<article class="surface mb-2 p-3" class:opacity-60={done(item)}>
      <label class="flex min-h-12 items-center gap-3"
        ><input
          type="checkbox"
          class="!m-0 !w-6 shrink-0"
          checked={done(item)}
          aria-busy={Object.hasOwn(desired, item.id)}
          data-shopping-entry={item.id}
          disabled={blocked}
          onchange={(e) =>
            toggle(item.id, e.currentTarget.checked, e.currentTarget)}
        /><FoodIcon icon={item.type?.icon} size={30} /><span
          class="min-w-0 flex-1"
          ><strong class="block break-words" class:line-through={done(item)}
            >{item.text ?? item.type?.name}</strong
          ><span class="muted block text-sm">{info.origin}</span></span
        ><strong class="max-w-[45%] text-right" class:line-through={done(item)}
          >{info.quantity}</strong
        ></label
      >{#if info.breakdown.length}<details class="ml-9 text-sm">
          <summary class="min-h-11">Aufschlüsselung</summary
          >{#each info.breakdown as line (line)}<p>{line}</p>{/each}
        </details>{/if}
    </article>{/if}
{/snippet}
{#each groups as group (group.id)}<section class="my-4">
    <h2 class="mb-2 font-bold">{group.name}</h2>
    <div
      class={view === 'tiles'
        ? 'grid grid-cols-2 gap-2 min-[380px]:grid-cols-3 sm:grid-cols-4 lg:grid-cols-5'
        : ''}
    >
      {#each group.items as item (item.id)}{@render itemView(item)}{/each}
    </div>
  </section>{/each}
{#if !open.length}<p class="my-4 muted">Keine offenen Einkaufsartikel</p>{/if}
<section class="my-5">
  <h2 class="mb-2 text-lg font-bold">Im Einkaufswagen</h2>
  <div
    class={view === 'tiles'
      ? 'grid grid-cols-2 gap-2 min-[380px]:grid-cols-3 sm:grid-cols-4 lg:grid-cols-5'
      : ''}
  >
    {#each cart as item (item.id)}{@render itemView(item)}{:else}<p
        class="muted"
      >
        Noch keine Artikel eingekauft
      </p>{/each}
  </div>
</section>
<button
  class="min-h-12 rounded-xl bg-emerald-700 px-5 py-3 font-semibold text-white disabled:opacity-50"
  disabled={finishing || blocked || !shopping.items.some((i) => i.done)}
  onclick={onfinish}>Einkauf abschließen</button
>
