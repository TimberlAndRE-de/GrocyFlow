<script lang="ts">
  import { tick } from 'svelte';
  import { ShoppingCart, Plus, Check } from '@lucide/svelte';
  import Button from './ui/button/button.svelte';
  import Modal from './Modal.svelte';
  import type { ShoppingItem } from '#lib/server/shopping.js';
  import type { TypedProduct } from '#lib/v03.js';
  import type { Unit } from '#lib/types.js';
  let {
    items,
    pending = {},
    types,
    units,
    revision,
    busy,
    blocked = false,
    search,
    onchange,
    onbuy,
    ontypes,
    dialogOpen = $bindable(false),
  }: {
    items: ShoppingItem[];
    pending?: Record<string, boolean>;
    types: TypedProduct[];
    units: Unit[];
    revision: string;
    busy: boolean;
    blocked?: boolean;
    search: string;
    onchange: (input: Record<string, unknown>) => Promise<boolean | void>;
    onbuy: (id: string) => void;
    ontypes: () => void;
    dialogOpen?: boolean;
  } = $props();
  let kind = $state<'type' | 'free'>('type');
  let selected = $state('');
  let quantity = $state('');
  let text = $state('');
  const visible = $derived(
    items.filter((i) =>
      i.name.toLocaleLowerCase('de').includes(search.toLocaleLowerCase('de')),
    ),
  );
  const checked = $derived(items.filter((i) => i.managed && i.done));
  function unitName(id: string) {
    return (
      units.find((u) => String(u.id) === id)?.name_plural ||
      units.find((u) => String(u.id) === id)?.name ||
      ''
    );
  }
  async function submit() {
    const payload =
      kind === 'free'
        ? { action: 'free', text }
        : { action: 'manual', parentId: selected, amount: quantity };
    const saved = await onchange(payload);
    if (saved === false) return;
    dialogOpen = false;
    quantity = '';
    text = '';
  }
</script>

<div class="mb-5 flex flex-wrap gap-2">
  <Button
    onclick={() => {
      selected = String(types[0]?.id || '');
      dialogOpen = true;
    }}
    disabled={blocked || busy}><Plus size={18} />Hinzufügen</Button
  ><button
    class="icon-button px-3 text-sm"
    disabled={blocked || busy}
    onclick={ontypes}>Produkttypen</button
  >
</div>
{#each [false, true] as done (done)}
  <section
    class="mb-6"
    aria-label={done ? 'Im Einkaufswagen' : 'Noch einkaufen'}
  >
    <h2 class="mb-3 flex items-center gap-2 font-semibold">
      <ShoppingCart size={18} />{done ? 'Im Einkaufswagen' : 'Noch einkaufen'}
    </h2>
    <div class="grid gap-3">
      {#each visible.filter((i) => i.done === done) as item (item.id)}
        <article class="surface flex items-start gap-3 p-4">
          <input
            type="checkbox"
            class="h-11 w-11 shrink-0 accent-emerald-600"
            aria-label={`${item.name} ${done ? 'zurücklegen' : 'in den Einkaufswagen'}`}
            checked={item.done}
            disabled={blocked ||
              (busy && !Object.keys(pending).length) ||
              !item.managed}
            aria-busy={Object.hasOwn(pending, item.id)}
            data-shopping-id={item.id}
            onchange={(e) => {
              const focus = document.activeElement === e.currentTarget;
              void onchange({
                action: 'check',
                id: item.id,
                revision: item.revision,
                listRevision: revision,
                done: e.currentTarget.checked,
              });
              if (focus)
                void tick().then(() =>
                  document
                    .querySelector<HTMLInputElement>(
                      '[data-shopping-id="' + CSS.escape(item.id) + '"]',
                    )
                    ?.focus(),
                );
            }}
          />
          <div class="min-w-0 flex-1">
            <h3 class="font-semibold break-words">{item.name}</h3>
            {#if Object.hasOwn(pending, item.id)}<p
                class="muted text-sm"
                role="status"
              >
                Wird gespeichert…
              </p>{/if}
            {#if item.kind === 'demand'}<p class="mt-1 font-medium">
                {item.amount > 0
                  ? `${item.amount.toLocaleString('de-DE')} ${unitName(item.unit)}`
                  : 'Eine weitere Packung'}
              </p>
              {#if item.auto > 0}<p class="muted mt-1 text-sm">
                  Mindestbestand: {item.auto.toLocaleString('de-DE')}
                  {unitName(item.unit)}
                </p>{/if}{#if item.manual > 0}<p class="muted mt-1 text-sm">
                  Zusätzlich: {item.manual.toLocaleString('de-DE')}
                  {unitName(item.unit)}
                </p>{/if}{#if item.unknown}<p class="muted mt-1 text-sm">
                  {item.packages} zusätzliche {item.packages === 1
                    ? 'Packung'
                    : 'Packungen'} nach dem bezifferten Bedarf.
                </p>{/if}
            {:else if !item.managed}<p class="muted mt-1 text-sm">
                {item.legacyAmount}
                {unitName(item.unit)} · Vorhandener Grocy-Eintrag · unverändert erhalten.
                Keine automatische Zuordnung.
              </p>{/if}
          </div>
          {#if item.kind === 'demand'}<button
              class="icon-button shrink-0"
              aria-label={`${item.name} einlagern`}
              disabled={blocked || busy}
              onclick={() => onbuy(item.productId!)}><Plus size={20} /></button
            >{/if}
        </article>
      {:else}<p class="muted text-sm">
          {done
            ? 'Noch nichts im Einkaufswagen.'
            : 'Hier ist gerade nichts zu erledigen.'}
        </p>{/each}
    </div>
  </section>
{/each}
{#if checked.length}<Button
    disabled={blocked || busy}
    onclick={() =>
      onchange({
        action: 'finish',
        listRevision: revision,
        selection: checked.map((i) => ({ id: i.id, revision: i.revision })),
      })}><Check size={18} />Einkauf abschließen</Button
  >
  <p class="muted mt-3 text-sm">
    Freitext wird entfernt. Offener Produktbedarf bleibt erhalten. Der Bestand
    wird nicht gebucht.
  </p>{/if}
<Modal bind:open={dialogOpen} title="Zur Einkaufsliste" {busy}>
  <form
    class="grid gap-4"
    onsubmit={(e) => {
      e.preventDefault();
      submit();
    }}
  >
    <label
      >Eintrag<select bind:value={kind}
        ><option value="type">Produkttyp</option><option value="free"
          >Freitext</option
        ></select
      ></label
    >
    {#if kind === 'type'}<label
        >Produkttyp<select bind:value={selected} required
          ><option value="" disabled>Bitte wählen</option
          >{#each types as type (type.id)}<option value={String(type.id)}
              >{type.name}</option
            >{/each}</select
        ></label
      ><label
        >Zusätzliche Menge <span class="muted">(optional)</span><input
          bind:value={quantity}
          inputmode="decimal"
          type="number"
          min="0.000001"
          step="any"
          placeholder="Leer für eine zusätzliche Packung"
        /></label
      >
      <p class="muted text-sm">
        {unitName(
          String(
            types.find((t) => String(t.id) === selected)?.qu_id_stock || '',
          ),
        )}. Der automatische Mindestbedarf bleibt separat.
      </p>
    {:else}<label
        >Was fehlt?<input bind:value={text} maxlength="200" required /></label
      >{/if}
    <Button type="submit" disabled={blocked || busy}>Hinzufügen</Button>
  </form>
</Modal>
