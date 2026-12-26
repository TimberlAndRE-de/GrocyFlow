<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import {
    configureIdentity,
    watchIdentity,
    privateKey,
    type ClientIdentity,
  } from '#lib/identity-client.js';
  import { setPendingEpoch } from '#lib/pending-command.js';
  import { SvelteSet } from 'svelte/reactivity';
  import { fly } from 'svelte/transition';
  import { householdDay, untilNextDay } from '#lib/stock-view.js';
  import {
    SunMoon,
    Plus,
    Minus,
    RefreshCw,
    LogOut,
    MoreVertical,
  } from '@lucide/svelte';
  import { shortUnit } from '#lib/shopping-presentation.js';
  import ProductImage from './ProductImage.svelte';
  import OffDetails from './OffDetails.svelte';
  import StandaloneShopping from './StandaloneShopping.svelte';
  import ExperiencePanel from './ExperiencePanel.svelte';
  import FoodIcon from './FoodIcon.svelte';
  import { iconChoices } from '#lib/icon-choices.js';
  import type { ExperienceData } from '#lib/experience-types.js';
  import Button from './ui/button/button.svelte';
  import Modal from './Modal.svelte';
  import ContinuousScanner from './ContinuousScanner.svelte';
  import { ScanGate } from '#lib/scan-gate.js';
  const cameraGate = new ScanGate();
  import {
    Quantity as Q,
    convert,
    type Unit,
  } from '#lib/standalone/quantity.js';
  import {
    playScanTone,
    type ScanFeedbackKind,
  } from '#lib/scanner-feedback.js';
  import {
    beginGesture,
    moveGesture,
    endGesture,
    type Gesture,
  } from '#lib/swipe.js';
  import {
    api,
    send,
    recover,
    remember,
    pendingReferences,
    PendingCommand,
    type Reference,
    type ClientCommand,
  } from '#lib/pending-command.js';
  type Data = Awaited<
    ReturnType<typeof import('#lib/server/standalone.js').initialView>
  > & {
    householdName?: string;
    loadError: string;
    identity: ClientIdentity | null;
  };
  let { data }: { data: Data } = $props();
  untrack(() => {
    if (typeof window !== 'undefined') {
      configureIdentity(data.identity);
      setPendingEpoch(data.epoch);
    }
  });
  onMount(() => {
    let previous: string | null = null;
    try {
      previous = sessionStorage.getItem(privateKey('return-tab'));
    } catch {
      /* No restoration without browser storage. */
    }
    if (previous === 'stock' || previous === 'due' || previous === 'shopping')
      tab = previous;
    const invalid = () => {
      scanning = false;
      try {
        sessionStorage.setItem(privateKey('return-tab'), tab);
      } catch {
        /* Isolation must not depend on writable storage. */
      }
      products = [];
      batches = [];
      categories = [];
      experience = undefined as unknown as ExperienceData;
      shopping = { items: [], reviewTypes: [] };
      window.location.replace('/login');
    };
    window.addEventListener('grocyflow:identity-invalid', invalid);
    const stop = watchIdentity();
    return () => {
      stop();
      window.removeEventListener('grocyflow:identity-invalid', invalid);
    };
  });
  let products = $state(untrack(() => data.products)),
    batches = $state(untrack(() => data.batches)),
    categories = $state(untrack(() => data.categories)),
    shopping = $state(untrack(() => data.shopping)),
    types = $state(untrack(() => data.types));
  let stockDay = $state(untrack(() => data.planningDay));
  let experience = $state(
    untrack(() => data.experience as unknown as ExperienceData),
  );
  async function personalPreference(key: string, value: unknown) {
    if (!experience) return;
    try {
      await mutate('preferences.set', {
        version: experience.preferences.version,
        value: { ...experience.preferences.value, [key]: value },
      });
      experience = { ...experience, preferences: await api('preferences') };
    } catch {
      notice('Einstellung nicht gespeichert. Bitte erneut prüfen.', true);
    }
  }
  $effect(() => {
    const prefs = experience?.preferences.value;
    if (typeof window === 'undefined' || !prefs) return;
    const dark =
      prefs.theme === 'dark' ||
      (prefs.theme === 'system' &&
        matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.classList.toggle('dark', dark);
    if (prefs.sort) sort = prefs.sort;
  });
  let settingsOpen = $state(false);
  let tab = $state<'stock' | 'due' | 'shopping'>('stock'),
    search = $state(''),
    category = $state(''),
    sort = $state('name-asc'),
    reduced = $state(true),
    message = $state(''),
    failed = $state(false);
  let scanning = $state(false),
    mode = $state<'purchase' | 'consume'>('purchase'),
    busy = $state(false),
    count = $state(0),
    last = $state(''),
    refs = $state<Reference[]>([]),
    started = 0;
  let clarify = $state<Awaited<
    ReturnType<
      typeof import('#lib/server/catalog/catalog.js').Catalog.prototype.stage
    >
  > | null>(null);
  let name = $state(''),
    amount = $state(''),
    unit = $state(''),
    selectedType = $state('__choose'),
    newTypeName = $state(''),
    newTypeUnit = $state(''),
    newMinimum = $state('0'),
    factor = $state(''),
    typeSearch = $state(''),
    newCategory = $state(''),
    newIcon = $state('fallback');
  let clarificationElement: HTMLFormElement;
  let scannerSection: HTMLElement;
  $effect(() => {
    const clarifying = !!clarify;
    if (scanning)
      requestAnimationFrame(() => {
        if (clarifying) clarificationElement?.querySelector('input')?.focus();
        else {
          (scannerSection?.querySelector('h2') as HTMLElement | null)?.focus({
            preventScroll: true,
          });
          const dialog = scannerSection?.closest('[role="dialog"]');
          if (dialog) dialog.scrollTop = 0;
        }
      });
  });
  let scanOpener: HTMLElement | null = null;
  let scanScroll = 0;
  function restoreScanFocus() {
    requestAnimationFrame(() => {
      scanOpener?.focus({ preventScroll: true });
      window.scrollTo(0, scanScroll);
    });
  }
  function categoryLabel(tag: string) {
    if (tag.startsWith('group:'))
      return (
        experience?.master.categories.find((c) => c.id === tag.slice(6))
          ?.name ?? 'Sonstiges'
      );
    return (
      categories.find((c) => c.tag === tag)?.labels?.default ??
      tag.split(':').slice(1).join(':').replaceAll('-', ' ')
    );
  }
  function minimumValue(input: string) {
    try {
      return Q.decimal(decimal(input || '0'))
        .nonnegative()
        .toDecimal();
    } catch {
      throw Error('Mindestbestand: Bitte eine Menge ab 0 eingeben.');
    }
  }
  function selectMinimum(id: string) {
    chosen = id;
    const t = types.find((t) => t.id === id);
    if (edit) edit.typeVersion = t?.version;
    value = t ? Q.fromJSON(t.minimum).toDecimal().replace('.', ',') : '';
  }
  function editMinimum(p: (typeof products)[number]) {
    if (!p.type_id) {
      openEdit('type', p);
      return;
    }
    openEdit('minimum', p);
    selectMinimum(p.type_id);
  }
  let clarificationSending = $state(false);
  let offProduct = $state<(typeof products)[number] | null>(null);
  const consumingBatches = new SvelteSet<string>();
  let feedback = $state<{ kind: ScanFeedbackKind; text: string } | null>(null);
  let feedbackTimer: ReturnType<typeof setTimeout>;
  const feedbackSent = new SvelteSet<string>();
  function scanFeedback(kind: ScanFeedbackKind, text: string, key?: string) {
    if (key && feedbackSent.has(`${key}:${kind}`)) return;
    if (key) feedbackSent.add(`${key}:${kind}`);
    feedback = { kind, text };
    clearTimeout(feedbackTimer);
    feedbackTimer = setTimeout(() => (feedback = null), 750);
    if (experience?.preferences.value.sound !== false)
      playScanTone(audio, kind);
    try {
      if (
        kind === 'success' &&
        experience?.preferences.value.vibration !== false
      )
        navigator.vibrate?.(35);
    } catch {
      /* Optional. */
    }
  }
  function automaticFactor(fromId: string, toId: string) {
    const adapt = (id: string): Unit => {
      const u = data.units.find((u) => u.id === id);
      if (!u) throw Error('Einheit fehlt');
      return {
        id: u.id,
        dimension: u.dimension as Unit['dimension'],
        canonicalScale: u.scale_n
          ? new Q(BigInt(u.scale_n), BigInt(u.scale_d))
          : undefined,
      };
    };
    try {
      return convert(new Q(1n), adapt(fromId), adapt(toId), '', []);
    } catch {
      return null;
    }
  }
  const targetUnit = $derived(
    selectedType === '__new'
      ? newTypeUnit
      : (types.find((t) => t.id === selectedType)?.unit.id ?? ''),
  );
  const needsFactor = $derived(
    !!unit && !!targetUnit && !automaticFactor(unit, targetUnit),
  );
  const incompatible = (from: string, to: string) => {
    const a = data.units.find((u) => u.id === from)?.dimension,
      b = data.units.find((u) => u.id === to)?.dimension;
    return !!a && !!b && a !== b && a !== 'count' && b !== 'count';
  };
  let clarificationResolve:
    ((value: Record<string, unknown> | null) => void) | undefined;
  let edit = $state<{
    kind: 'batch' | 'type' | 'minimum' | 'demand' | 'free' | 'profile' | 'rule';
    id?: string;
    product?: (typeof products)[number];
    batch?: (typeof batches)[number];
    typeVersion?: string;
  } | null>(null);
  let value = $state(''),
    second = $state(''),
    dateKind = $state('best_before'),
    chosen = $state(''),
    editing = $state(false);
  let desired = $state<Record<string, boolean>>({});
  let checkboxRunning = $state(false);
  let shoppingSeq = 0;
  const imageAttempts = new SvelteSet<string>(),
    beeped = new SvelteSet<string>();
  const scanIntents = new SvelteSet<string>();
  let audio: AudioContext | undefined;
  const display = (v: { numerator: string; denominator: string } | null) => {
    if (!v) return 'Prüfung nötig';
    const q = Q.fromJSON(v);
    try {
      return q.toDecimal().replace('.', ',');
    } catch {
      return `${q.numerator}/${q.denominator}`;
    }
  };
  const decimal = (s: string) =>
    Q.decimal(s.trim().replace(',', '.')).toDecimal();
  const ratio = (s: string) =>
    s.includes('/')
      ? Q.fromJSON({
          numerator: s.split('/')[0],
          denominator: s.split('/')[1],
        }).toJSON()
      : Q.decimal(s.replace(',', '.')).toJSON();
  const labelUnit = (id: string) =>
    data.units.find((u) => u.id === id)?.name ?? '';

  const productCategories = $derived(
    new Map(
      products.map((p) => {
        const assigned = types.find((t) => t.id === p.type_id)?.categoryId;
        return [
          p.id,
          assigned
            ? ['group:' + assigned]
            : categories
                .filter(
                  (c) => c.product_id === p.id && !c.tag.startsWith('group:'),
                )
                .map((c) => c.tag),
        ] as const;
      }),
    ),
  );
  const categoryTags = $derived(
    [...new Set([...productCategories.values()].flat())].sort((a, b) =>
      categoryLabel(a).localeCompare(categoryLabel(b), 'de'),
    ),
  );
  const matching = $derived(
    products.filter(
      (p) =>
        Q.decimal(String(p.amount), false).numerator > 0n &&
        `${p.name} ${types.find((t) => t.id === p.type_id)?.name ?? p.type_name ?? ''}`
          .toLocaleLowerCase('de')
          .includes(search.toLocaleLowerCase('de')) &&
        (!category || productCategories.get(p.id)?.includes(category)),
    ),
  );
  const firstDate = (id: string) =>
    batches
      .filter((b) => b.product_id === id && b.due_date)
      .map((b) => b.due_date as string)
      .sort()[0] ?? null;
  const sorted = $derived(
    [...matching].sort((a, b) => {
      if (sort.startsWith('name'))
        return (
          (sort === 'name-desc' ? -1 : 1) * a.name.localeCompare(b.name, 'de')
        );
      const x = firstDate(a.id),
        y = firstDate(b.id);
      return x === null
        ? y === null
          ? a.name.localeCompare(b.name, 'de')
          : 1
        : y === null
          ? -1
          : (sort === 'date-desc' ? -1 : 1) * x.localeCompare(y);
    }),
  );
  let householdToday = $state(
    untrack(() => householdDay(Date.now(), data.timezone)),
  );
  const today = () => householdToday;
  const days = (date: string) =>
    Math.round(
      (Date.parse(date + 'T00:00:00Z') - Date.parse(today() + 'T00:00:00Z')) /
        86400000,
    );
  const dueGroups = $derived(
    ['Überfällig', 'Heute', 'Nächste 7 Tage', 'Tag 8–30', 'Später'].map(
      (title, i) => ({
        title,
        items: batches
          .filter(
            (b) =>
              b.due_date &&
              b.due_date !== '2999-12-31' &&
              matching.some((p) => p.id === b.product_id) &&
              (i === 0
                ? days(b.due_date) < 0
                : i === 1
                  ? days(b.due_date) === 0
                  : i === 2
                    ? days(b.due_date) > 0 && days(b.due_date) <= 7
                    : i === 3
                      ? days(b.due_date) > 7 && days(b.due_date) <= 30
                      : days(b.due_date) > 30),
          )
          .sort((a, b) => a.due_date!.localeCompare(b.due_date!)),
      }),
    ),
  );
  function notice(text: string, error = false) {
    message = text;
    failed = error;
  }
  function tone(success: boolean) {
    scanFeedback(
      success ? 'success' : 'error',
      success
        ? 'Buchung bestätigt.'
        : 'Keine Buchung bestätigt. Angaben bitte prüfen.',
    );
  }
  function confirm(id: string, description: string) {
    if (beeped.has(id)) return;
    beeped.add(id);
    try {
      const keys = JSON.parse(
        sessionStorage.getItem(privateKey('feedback-v1:' + data.epoch)) ?? '[]',
      );
      if (keys.includes(id)) return;
      sessionStorage.setItem(
        privateKey('feedback-v1:' + data.epoch),
        JSON.stringify([...keys, id].slice(-128)),
      );
    } catch {
      /* Current-session set still prevents replay feedback. */
    }
    count++;
    last = description;
    scanFeedback('success', `${description}: Buchung bestätigt.`, id);
    notice(`${description} gebucht`);
    performance.measure('grocyflow:scan-confirmed-beep', {
      start: started,
      end: performance.now(),
    });
  }
  function envelope(
    action: string,
    payload: unknown,
    commandId: string = crypto.randomUUID(),
  ): ClientCommand {
    return { protocol: 1, commandId, epoch: data.epoch, action, payload };
  }
  async function refreshShopping() {
    const seq = ++shoppingSeq;
    const [list, groups] = await Promise.all([api('shopping'), api('types')]);
    if (seq === shoppingSeq) {
      shopping = list;
      types = groups;
    }
  }
  async function refreshProduct(id: string) {
    const result = await api(`stock?ids=${encodeURIComponent(id)}`);
    const next = result.products[0];
    if (next) {
      const old = products.find((p) => p.id === id);
      if (
        (!stockDay || result.planningDay >= stockDay) &&
        (!old || BigInt(next.version) >= BigInt(old.version))
      ) {
        stockDay = result.planningDay;
        products = [...products.filter((p) => p.id !== id), next];
        batches = [
          ...batches.filter((b) => b.product_id !== id),
          ...result.batches,
        ];
        categories = [
          ...categories.filter((c) => c.product_id !== id),
          ...result.categories,
        ];
      }
      if (!next.image && !imageAttempts.has(id) && next.image_source) {
        imageAttempts.add(id);
        void send(
          envelope('catalog.image', { productId: id, version: next.version }),
        )
          .then(() => refreshProduct(id))
          .catch(() => refreshProduct(id).catch(() => {}));
      }
    }
  }
  async function refreshCalendar() {
    const [result] = await Promise.all([api('stock'), refreshShopping()]);
    if (stockDay && result.planningDay < stockDay) return;
    stockDay = result.planningDay;
    const accepted = result.products.filter((p: Data['products'][number]) => {
      const old = products.find((x) => x.id === p.id);
      return !old || BigInt(p.version) >= BigInt(old.version);
    });
    const ids = new Set(accepted.map((p: Data['products'][number]) => p.id));
    products = [...products.filter((p) => !ids.has(p.id)), ...accepted];
    batches = [
      ...batches.filter((b) => !ids.has(b.product_id)),
      ...result.batches.filter((b: Data['batches'][number]) =>
        ids.has(b.product_id),
      ),
    ];
    categories = [
      ...categories.filter((c) => !ids.has(c.product_id)),
      ...result.categories.filter((c: Data['categories'][number]) =>
        ids.has(c.product_id),
      ),
    ];
  }
  async function changed(receipt: {
    productId?: string;
    result?: Record<string, unknown>;
  }) {
    await Promise.all([
      refreshShopping(),
      receipt.productId
        ? refreshProduct(receipt.productId)
        : typeof receipt.result?.productId === 'string'
          ? refreshProduct(receipt.result.productId)
          : Promise.resolve(),
    ]);
  }
  async function mutate(action: string, payload: unknown) {
    if (refs.length) throw new PendingCommand();
    const receipt = await send(
      envelope(
        action === 'preferences.set' ? 'profile.preferences' : action,
        payload,
      ),
    ).catch((error) => {
      if (error instanceof PendingCommand) refs = pendingReferences();
      throw error;
    });
    await (
      action.startsWith('master.')
        ? refreshShopping()
        : /^(preferences\.|notifications\.)/.test(action)
          ? Promise.resolve()
          : changed(receipt)
    ).catch(() => notice('Gespeichert – Ansicht bitte aktualisieren.'));
    return receipt;
  }
  function openScan(next: typeof mode, opener: HTMLElement) {
    try {
      sessionStorage.setItem('grocyflow-storage-probe', '1');
      sessionStorage.removeItem('grocyflow-storage-probe');
    } catch {
      notice(
        'Sitzungsspeicher ist nicht verfügbar. Bitte im Browser freigeben.',
        true,
      );
      return;
    }
    scanOpener = opener;
    scanScroll = window.scrollY;
    mode = next;
    failed = false;
    message = '';
    clearTimeout(feedbackTimer);
    feedback = null;
    count = 0;
    last = '';
    scanning = true;
    try {
      audio ??= new AudioContext();
      void audio.resume().catch(() => {});
    } catch {
      /* Visual feedback remains usable. */
    }
  }
  async function clarifiedPurchase(
    proposal: NonNullable<typeof clarify>,
    code: string,
    initial: Reference,
  ) {
    let reference = initial;
    for (;;) {
      clarify = proposal;
      const draft = await new Promise<Record<string, unknown> | null>(
        (resolve) => {
          clarificationResolve = resolve;
        },
      );
      clarificationResolve = undefined;
      if (!draft) {
        clarify = null;
        remember(reference, true);
        return;
      }
      clarificationSending = true;
      try {
        const description = String(draft.name);
        const receipt = await send(
          envelope(
            'inventory.purchase',
            {
              barcode: code,
              draft,
              enrichmentToken: proposal.token,
              locationId: data.mini,
              due: { date: null, kind: 'unknown' },
              scan: true,
            },
            reference.commandId,
          ),
        );
        clarify = null;
        confirm(reference.commandId, description);
        void changed(receipt).catch(() =>
          notice('Gebucht. Ansicht bitte aktualisieren.'),
        );
        return;
      } catch (e) {
        if (e instanceof PendingCommand) {
          clarify = null;
          throw e;
        }
        tone(false);
        notice(
          e instanceof Error ? e.message : 'Angaben bitte korrigieren.',
          true,
        );
        await refreshShopping().catch(() => {});
        // A confirmed rejection has no committed effect. Wait for a new explicit
        // owner submission; never replace the key of an ambiguous command.
        reference = { ...initial, commandId: crypto.randomUUID() };
        remember(reference);
        scanIntents.add(reference.commandId);
      } finally {
        clarificationSending = false;
      }
    }
  }
  async function scan(code: string) {
    if (busy || refs.length || clarify || edit || offProduct) return;
    busy = true;
    failed = false;
    started = performance.now();
    const intent = crypto.randomUUID(),
      action = mode === 'purchase' ? 'inventory.purchase' : 'inventory.consume',
      reference: Reference = {
        protocol: 1,
        commandId: intent,
        epoch: data.epoch,
        action,
      };
    let sent = false;
    scanFeedback(
      'detected',
      'Barcode erkannt – Buchung wird geprüft, noch nicht bestätigt.',
    );
    let description: string;
    try {
      remember(reference);
      scanIntents.add(intent);
      const lookupStart = performance.now();
      const result = await api(`lookup?barcode=${encodeURIComponent(code)}`);
      performance.measure('grocyflow:barcode-lookup', {
        start: lookupStart,
        end: performance.now(),
      });
      let payload: Record<string, unknown>;
      if (result.known) {
        description = result.known.name;
        payload =
          mode === 'purchase'
            ? {
                barcode: code,
                barcodeVersion: result.known.barcodeVersion,
                locationId: data.mini,
                due: { date: null, kind: 'unknown' },
                scan: true,
              }
            : {
                target: {
                  kind: 'barcode',
                  barcode: code,
                  barcodeVersion: result.known.barcodeVersion,
                },
                locationId: data.mini,
                scan: true,
              };
      } else {
        scanFeedback(
          'unknown',
          'Unbekanntes Produkt – noch nichts gebucht.',
          intent,
        );
        if (mode === 'consume') {
          remember(reference, true);
          notice('Unbekannter Barcode – kein Verbrauch gebucht.', true);
          return;
        }
        const p = result.proposal;
        description = p.name || 'Neues Produkt';
        if (p.automatic) {
          payload = {
            barcode: code,
            draft: {
              name: p.name,
              stockUnitId: p.unitId,
              packageUnitId: p.unitId,
              packageAmount: p.packageAmount,
              locationId: data.mini,
              ownerConfirmed: true,
              type: {
                id: p.suggestions[0].typeId,
                version: p.suggestions[0].version,
              },
            },
            enrichmentToken: p.token,
            locationId: data.mini,
            due: { date: null, kind: 'unknown' },
            scan: true,
          };
        } else {
          clarify = p;
          name = p.name;
          amount = p.packageAmount;
          unit = p.unitId;
          typeSearch = '';
          newCategory = '';
          newIcon = 'fallback';
          newMinimum = '0';
          selectedType = p.selectedTypeId || '__choose';
          newTypeName = '';
          newTypeUnit = p.unitId;
          factor = '';
          sent = true;
          await clarifiedPurchase(p, code, reference);
          return;
        }
      }
      sent = true;
      const receipt = await send(envelope(action, payload, intent));
      confirm(intent, description);
      void changed(receipt).catch(() =>
        notice('Gebucht – Ansicht bitte aktualisieren.'),
      );
    } catch (e) {
      if (e instanceof PendingCommand) {
        refs = pendingReferences();
        scanFeedback(
          'error',
          'Buchungsstatus offen. Bitte abgleichen; nichts erneut buchen.',
          intent,
        );
        notice('Status offen. Scanner pausiert bis zum Abgleich.', true);
      } else {
        if (!sent) remember(reference, true);
        tone(false);
        notice(
          e instanceof Error ? e.message : 'Keine Buchung vorgenommen.',
          true,
        );
      }
    } finally {
      busy = false;
    }
  }
  function clarifySubmit() {
    if (clarificationSending) return;
    try {
      if (!name.trim() || !unit || selectedType === '__choose')
        throw new Error(
          'Produktname, Packungsinhalt, Einheit und Produktart bitte prüfen.',
        );
      let amountValue: string;
      try {
        amountValue = decimal(amount);
      } catch {
        throw new Error(
          'Packungsinhalt: Bitte eine gültige positive Menge eingeben.',
        );
      }
      if (Q.decimal(amountValue).numerator <= 0n)
        throw new Error('Inhalt muss positiv sein.');
      const draft: Record<string, unknown> = {
        name: name.trim(),
        stockUnitId: unit,
        packageUnitId: unit,
        packageAmount: amountValue,
        locationId: data.mini,
        ownerConfirmed: true,
      };
      if (selectedType) {
        const target =
          selectedType === '__new'
            ? {
                create: {
                  name: newTypeName,
                  unitId: newTypeUnit,
                  minimum: minimumValue(newMinimum),
                  categoryId: newCategory || null,
                  icon: newIcon,
                },
              }
            : {
                id: selectedType,
                version: types.find((t) => t.id === selectedType)!.version,
              };
        const targetUnit =
          selectedType === '__new'
            ? newTypeUnit
            : types.find((t) => t.id === selectedType)!.unit.id;
        if (incompatible(unit, targetUnit))
          throw new Error(
            'Produktart: Gramm und Milliliter sind nicht allgemein umrechenbar. Bitte eine Produktart mit passender Einheit wählen.',
          );
        if (!automaticFactor(unit, targetUnit) && !factor.trim())
          throw new Error(
            'Umrechnung: Bitte die Menge in der Einheit der Produktart für eine Bestandseinheit angeben.',
          );
        if (needsFactor && factor) {
          let exactFactor;
          try {
            exactFactor = ratio(factor);
            if (Q.fromJSON(exactFactor).numerator <= 0n) throw Error();
          } catch {
            throw new Error(
              'Umrechnung: Bitte eine positive Menge oder einen Bruch wie 1/2 eingeben.',
            );
          }
          Object.assign(target, {
            conversion: {
              fromUnitId: unit,
              toUnitId: targetUnit,
              factor: exactFactor,
            },
          });
        }
        draft.type = target;
      }
      clarificationResolve?.(draft);
    } catch (e) {
      notice((e as Error).message, true);
    }
  }
  async function resolvePending(reference: Reference, cancel = false) {
    try {
      const result = await recover(reference, cancel);
      if (result.status === 'confirmed') {
        if (scanIntents.has(reference.commandId))
          confirm(reference.commandId, 'Vorgang abgeglichen');
        else notice('Vorgang bestätigt und abgeglichen.');
        await changed(result.receipt);
      } else if (result.status === 'cancelled') {
        notice('Vorgang verworfen; verspätete Anfragen sind gesperrt.');
      } else if (result.status === 'stale_epoch') {
        if (cancel) {
          refs = pendingReferences();
          location.reload();
          return;
        }
        notice(
          'Wiederhergestellter Stand: alten Vorgang mit dem Betreiber prüfen und ausdrücklich verwerfen. Nicht erneut buchen.',
          true,
        );
      } else notice('Status weiterhin offen. Bitte später abgleichen.', true);
      refs = pendingReferences();
    } catch {
      notice('Abgleich derzeit nicht möglich.', true);
    }
  }
  async function check(id: string, done: boolean) {
    desired = { ...desired, [id]: done };
    if (checkboxRunning) return;
    checkboxRunning = true;
    try {
      while (Object.keys(desired).length && !refs.length) {
        const [entryId, wanted] = Object.entries(desired)[0],
          row = shopping.items.find((e) => e.id === entryId);
        if (!row) {
          delete desired[entryId];
          desired = { ...desired };
          continue;
        }
        const start = performance.now();
        try {
          await send(
            envelope('shopping.check', {
              entryId,
              version: row.version,
              done: wanted,
            }),
          );
          await refreshShopping();
          if (desired[entryId] === wanted) delete desired[entryId];
          desired = { ...desired };
          performance.measure('grocyflow:checkbox', {
            start,
            end: performance.now(),
          });
        } catch (e) {
          if (e instanceof PendingCommand) refs = pendingReferences();
          desired = {};
          await refreshShopping().catch(() => {});
          notice(
            e instanceof Error
              ? e.message
              : 'Einkaufsliste bitte aktualisieren.',
            true,
          );
          break;
        }
      }
    } finally {
      checkboxRunning = false;
    }
  }
  async function finish() {
    try {
      await mutate('shopping.finish', {
        entries: shopping.items
          .filter((i) => i.done)
          .map((i) => ({ entryId: i.id, version: i.version })),
      });
      notice('Einkauf abgeschlossen. Offener Bedarf bleibt erhalten.');
    } catch (e) {
      if (e instanceof PendingCommand) refs = pendingReferences();
      else await refreshShopping().catch(() => {});
      notice((e as Error).message, true);
    }
  }
  function openEdit(
    kind: NonNullable<typeof edit>['kind'],
    product?: (typeof products)[number],
    batch?: (typeof batches)[number],
  ) {
    failed = false;
    message = '';
    edit = { kind, product, batch };
    value =
      kind === 'batch'
        ? (batch?.due_date ?? '')
        : kind === 'profile'
          ? (product?.name ?? '')
          : '';
    second = '';
    newMinimum = '0';
    chosen = product?.type_id ?? '';
    dateKind =
      batch?.date_kind === 'unknown'
        ? 'best_before'
        : (batch?.date_kind ?? 'best_before');
  }
  async function saveEdit() {
    if (editing || !edit) return;
    editing = true;
    try {
      const p = edit.product;
      if (edit.kind === 'batch')
        await mutate('batch.date', {
          productId: p!.id,
          batchId: edit.batch!.id,
          version: edit.batch!.version,
          date: value || null,
          kind: value ? dateKind : 'unknown',
        });
      if (edit.kind === 'profile')
        await mutate('catalog.profile', {
          productId: p!.id,
          version: p!.version,
          overrides: { name: value, ...(second ? { brands: second } : {}) },
        });
      if (edit.kind === 'minimum') {
        const t = types.find((t) => t.id === chosen);
        if (!t) throw Error('Bitte eine Produktart zuordnen.');
        await mutate('type.minimum', {
          typeId: t.id,
          version: edit.typeVersion,
          minimum: minimumValue(value),
        });
      }
      if (edit.kind === 'type') {
        if (
          p &&
          chosen &&
          incompatible(p.unit_id, types.find((t) => t.id === chosen)!.unit.id)
        )
          throw new Error(
            'Produktart: Bitte eine passende Masseneinheit oder Volumeneinheit wählen.',
          );
        if (p)
          await mutate('type.assign', {
            productId: p.id,
            productVersion: p.version,
            typeId: chosen || null,
            ...(chosen
              ? { typeVersion: types.find((t) => t.id === chosen)!.version }
              : {}),
            ownerConfirmed: true,
            ...(second &&
            chosen &&
            !automaticFactor(
              p.unit_id,
              types.find((t) => t.id === chosen)!.unit.id,
            )
              ? {
                  conversion: {
                    fromUnitId: p.unit_id,
                    toUnitId: types.find((t) => t.id === chosen)!.unit.id,
                    factor: ratio(second),
                  },
                }
              : {}),
          });
        else if (chosen)
          await mutate('type.minimum', {
            typeId: chosen,
            version: edit.typeVersion,
            minimum: minimumValue(value),
          });
        else
          await mutate('type.create', {
            name: value,
            unitId: second,
            minimum: minimumValue(newMinimum),
          });
      }
      if (edit.kind === 'free') await mutate('shopping.text', { text: value });
      if (edit.kind === 'demand') {
        const current = shopping.items.find((i) => i.type?.id === chosen);
        await mutate('shopping.demand', {
          typeId: chosen,
          typeVersion: types.find((t) => t.id === chosen)!.version,
          entryVersion: current?.version ?? null,
          amount: ratio(value || '0'),
          packages: second || '0',
        });
      }
      if (edit.kind === 'rule')
        await mutate('catalog.rule', {
          typeId: chosen,
          categoryId: null,
          term: value,
          exclude: second
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          confirmed: true,
        });
      edit = null;
      notice('Gespeichert.');
    } catch (e) {
      if (e instanceof PendingCommand) refs = pendingReferences();
      else await refreshShopping().catch(() => {});
      notice((e as Error).message, true);
    } finally {
      editing = false;
    }
  }
  async function consumeBatch(
    p: (typeof products)[number],
    b: (typeof batches)[number],
  ) {
    if (consumingBatches.has(b.id) || refs.length) return;
    consumingBatches.add(b.id);
    try {
      await mutate('inventory.consume', {
        target: {
          kind: 'batch',
          productId: p.id,
          batchId: b.id,
          version: b.version,
        },
      });
      notice('Verbraucht.');
    } catch (e) {
      if (e instanceof PendingCommand) refs = pendingReferences();
      notice((e as Error).message, true);
      if (!(e instanceof PendingCommand))
        await refreshProduct(p.id).catch(() => {});
    } finally {
      consumingBatches.delete(b.id);
    }
  }
  async function shoppingView(view: 'tiles' | 'list') {
    try {
      await mutate('preferences.set', {
        version: experience.preferences.version,
        value: { ...experience.preferences.value, shoppingView: view },
      });
      experience = { ...experience, preferences: await api('preferences') };
    } catch (e) {
      notice((e as Error).message, true);
    }
  }
  async function addDemand(id: string) {
    const t = types.find((t) => t.id === id);
    if (!t) return;
    const row = shopping.items.find((i) => i.type?.id === id);
    try {
      await mutate('shopping.demand', {
        typeId: id,
        typeVersion: t.version,
        entryVersion: row?.version ?? null,
        amount: row?.manual ?? new Q(0n).toJSON(),
        packages: (BigInt(row?.packages ?? '0') + 1n).toString(),
      });
    } catch (e) {
      if (e instanceof PendingCommand) refs = pendingReferences();
      notice((e as Error).message, true);
    }
  }
  function notificationTarget(target: Record<string, string>) {
    if (target.view === 'shopping' || target.typeId) tab = 'shopping';
    else if (target.productId || target.barcode) {
      const product = products.find((p) =>
        target.productId
          ? p.id === target.productId
          : p.barcodes?.some(
              (barcode: { code: string }) => barcode.code === target.barcode,
            ),
      );
      tab = target.batchId ? 'due' : 'stock';
      search = product?.name ?? '';
      if (!product)
        notice(
          'Das zugehörige Produkt ist noch nicht angelegt oder nicht mehr vorhanden.',
        );
      else if (target.batchId && !batches.some((b) => b.id === target.batchId))
        notice(
          'Diese Charge ist nicht mehr im Bestand. Der Verlauf bleibt erhalten.',
        );
    }
  }
  async function refreshOff(p: (typeof products)[number]) {
    try {
      const proposal = await api('refresh', { productId: p.id });
      if (proposal.warning) throw Error(proposal.warning);
      imageAttempts.delete(p.id);
      await mutate('catalog.profile', {
        productId: p.id,
        version: p.version,
        token: proposal.token,
        overrides: {},
      });
      notice(
        'OFF-Daten aktualisiert. Bestätigter Packungsinhalt bleibt erhalten.',
      );
    } catch (e) {
      if (e instanceof PendingCommand) refs = pendingReferences();
      notice(
        'Aktualisierung nicht verfügbar. Bitte abgleichen oder später versuchen.',
        true,
      );
    }
  }
  let gesture: Gesture | null = null;
  function touchStart(event: TouchEvent) {
    const t = event.touches[0];
    gesture = beginGesture(
      t.clientX,
      t.clientY,
      innerWidth,
      performance.now(),
      scanning || settingsOpen || !!edit || !!clarify || !!offProduct,
      event.target instanceof Element &&
        !!event.target.closest('button,input,select,a,summary'),
    );
  }
  function touchEnd(event: TouchEvent) {
    const t = event.changedTouches[0],
      direction = endGesture(
        gesture,
        t.clientX,
        t.clientY,
        performance.now(),
        scanning || settingsOpen || !!edit || !!clarify || !!offProduct,
      );
    if (direction) {
      const tabs = ['stock', 'due', 'shopping'] as const,
        index = tabs.indexOf(tab);
      tab =
        tabs[Math.max(0, Math.min(2, index + (direction === 'left' ? 1 : -1)))];
    }
    gesture = null;
  }
  function closeMenus() {
    document
      .querySelectorAll<HTMLDetailsElement>('details[data-product-menu][open]')
      .forEach((menu) => (menu.open = false));
  }
  onMount(() => {
    const click = (e: MouseEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      const open = document.querySelector<HTMLDetailsElement>(
        'details[data-product-menu][open]',
      );
      if (!open) return;
      if (target && open.contains(target)) {
        if (target.closest('button,a')) queueMicrotask(closeMenus);
        return;
      }
      closeMenus();
      if (!target?.closest('details[data-product-menu] > summary')) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const menu = document.querySelector<HTMLDetailsElement>(
          'details[data-product-menu][open]',
        );
        if (menu) {
          closeMenus();
          menu.querySelector('summary')?.focus();
          e.preventDefault();
          e.stopImmediatePropagation();
        }
      }
    };
    document.addEventListener('click', click, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('click', click, true);
      document.removeEventListener('keydown', escape, true);
    };
  });
  onMount(() => {
    refs = pendingReferences();
    try {
      const saved = experience?.preferences.value.sort;
      if (
        saved &&
        ['name-asc', 'name-desc', 'date-asc', 'date-desc'].includes(saved)
      )
        sort = saved;
    } catch {
      /* Optional preference. */
    }
    const media = matchMedia('(prefers-reduced-motion: reduce)'),
      motion = () => {
        reduced = media.matches;
      };
    motion();
    media.addEventListener('change', motion);
    let timer: ReturnType<typeof setTimeout>;
    let calendarDirty = false,
      calendarRunning = false,
      disposed = false;
    const rollover = async (event?: Event) => {
      clearTimeout(timer);
      let refreshFailed = false;
      const previous = householdToday;
      householdToday = householdDay(Date.now(), data.timezone);
      if (
        previous !== householdToday ||
        (stockDay && stockDay !== householdToday) ||
        event?.type === 'visibilitychange' ||
        (event?.type === 'pageshow' && (event as PageTransitionEvent).persisted)
      )
        calendarDirty = true;
      if (
        document.visibilityState === 'visible' &&
        calendarDirty &&
        !calendarRunning &&
        !busy &&
        !refs.length &&
        !checkboxRunning &&
        !consumingBatches.size
      ) {
        calendarRunning = true;
        try {
          await refreshCalendar();
          calendarDirty = false;
        } catch {
          refreshFailed = true;
          notice(
            'Tagesabhängige Ansicht konnte nicht aktualisiert werden. Bitte aktualisieren.',
            true,
          );
        } finally {
          calendarRunning = false;
        }
      }
      clearTimeout(timer);
      if (householdToday !== householdDay(Date.now(), data.timezone))
        calendarDirty = true;
      if (!disposed && document.visibilityState === 'visible')
        timer = setTimeout(
          () => void rollover(),
          calendarDirty
            ? refreshFailed
              ? 60000
              : 1000
            : untilNextDay(Date.now(), data.timezone),
        );
    };
    rollover();
    document.addEventListener('visibilitychange', rollover);
    window.addEventListener('pageshow', rollover);
    const unload = (e: BeforeUnloadEvent) => {
      if (busy || refs.length || consumingBatches.size) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', unload);
    return () => {
      window.removeEventListener('beforeunload', unload);
      clearTimeout(feedbackTimer);
      clearTimeout(timer);
      disposed = true;
      media.removeEventListener('change', motion);
      document.removeEventListener('visibilitychange', rollover);
      window.removeEventListener('pageshow', rollover);
    };
  });
</script>

<svelte:head><title>GrocyFlow · Standalone</title></svelte:head>
<main
  inert={scanning || !!edit || !!offProduct}
  class="mx-auto max-w-3xl p-4 pb-48"
  style="padding-bottom:calc(12rem + env(safe-area-inset-bottom))"
  ontouchstart={touchStart}
  ontouchmove={(e) => {
    if (gesture)
      moveGesture(gesture, e.touches[0].clientX, e.touches[0].clientY);
  }}
  ontouchend={touchEnd}
>
  <header class="mb-5 flex flex-wrap items-center justify-between gap-3">
    <h1 class="text-2xl font-bold">GrocyFlow</h1>
    {#if data.householdName}<p class="break-all" dir="auto">
        {data.householdName}
      </p>{/if}
    <div class="flex gap-2">
      {#if experience}<ExperiencePanel
          manualData={{ products, locations: data.locations, mini: data.mini }}
          role={data.identity?.role ?? 'user'}
          csrf={data.identity?.csrf ?? ''}
          timezone={data.timezone}
          displayName={data.identity?.displayName ??
            data.identity?.username ??
            ''}
          bind:data={experience}
          run={mutate}
          blocked={scanning || busy || !!refs.length || !!edit || !!offProduct}
          onactivity={(v) => (settingsOpen = v)}
          onnavigate={notificationTarget}
          onrule={() => openEdit('rule')}
        />{/if}
      <button
        class="icon-button"
        aria-label="Farbschema wechseln"
        onclick={() => {
          void personalPreference(
            'theme',
            document.documentElement.classList.contains('dark')
              ? 'light'
              : 'dark',
          );
        }}><SunMoon /></button
      ><button
        class="icon-button"
        aria-label="Ansicht aktualisieren"
        onclick={() => {
          void Promise.all([
            api('stock').then((s) => {
              products = s.products;
              batches = s.batches;
              categories = s.categories;
            }),
            refreshShopping(),
          ]).catch(() => notice('Aktualisierung fehlgeschlagen.', true));
        }}><RefreshCw /></button
      >
      <form
        method="POST"
        action="/logout"
        data-session-context={data.identity?.context}
      >
        <input type="hidden" name="csrf" value={data.identity?.csrf ?? ''} />
        <button class="icon-button" aria-label="Abmelden"><LogOut /></button>
      </form>
    </div>
  </header>
  {#if data.loadError}<p class="notice" role="alert">{data.loadError}</p>{/if}
  {#if message && !scanning}<p
      class:!text-red-700={failed}
      class="notice mb-3"
      role="status"
    >
      {message}
    </p>{/if}
  {#each refs as reference (reference.commandId)}<section
      class="surface mb-3 p-3"
    >
      <p>Offener Vorgang – Scanner pausiert</p>
      <Button onclick={() => resolvePending(reference)}>Abgleichen</Button
      ><button
        class="ml-3 min-h-12"
        onclick={() => resolvePending(reference, true)}
        >Vorgang sicher verwerfen</button
      >
    </section>{/each}
  <div
    class="fixed z-20 flex flex-col gap-3"
    class:!hidden={scanning}
    style="right:max(1rem,env(safe-area-inset-right));bottom:max(1rem,env(safe-area-inset-bottom))"
    aria-label="Bestand per Barcode ändern"
    role="group"
  >
    <button
      class="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-700 text-white shadow-lg disabled:opacity-50"
      aria-label="Einlagern"
      disabled={!!refs.length || !data.epoch}
      onclick={(event) => openScan('purchase', event.currentTarget)}
      ><Plus size={28} /></button
    ><button
      class="flex h-14 w-14 items-center justify-center rounded-full bg-red-700 text-white shadow-lg disabled:opacity-50"
      aria-label="Verbrauchen"
      disabled={!!refs.length || !data.epoch}
      onclick={(event) => openScan('consume', event.currentTarget)}
      ><Minus size={28} /></button
    >
  </div>
  <div>
    <div
      role="tablist"
      aria-label="Ansichten"
      class="mb-4 grid grid-cols-3 gap-1"
    >
      {#each [['stock', 'Bestand'], ['due', 'Fälligkeit'], ['shopping', 'Einkauf']] as [key, title] (key)}<button
          role="tab"
          aria-selected={tab === key}
          class="min-h-12 rounded-lg border text-sm font-semibold sm:text-base"
          class:bg-emerald-700={tab === key}
          class:text-white={tab === key}
          onclick={() => (tab = key as typeof tab)}
          onkeydown={(e) => {
            if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
              e.preventDefault();
              const tabs = ['stock', 'due', 'shopping'] as const;
              tab =
                tabs[
                  (tabs.indexOf(tab) + (e.key === 'ArrowRight' ? 1 : 2)) % 3
                ];
              (
                e.currentTarget.parentElement?.children[
                  tabs.indexOf(tab)
                ] as HTMLElement
              )?.focus();
            }
          }}>{title}</button
        >{/each}
    </div>
    {#if tab !== 'shopping'}
      <div class="mb-4 grid gap-2 sm:grid-cols-3">
        <label
          >Suche<input
            bind:value={search}
            placeholder="Produkt oder Produktart"
          /></label
        ><label
          >Kategorie<select bind:value={category}
            ><option value="">Alle Kategorien</option
            >{#each categoryTags as tag (tag)}<option value={tag}
                >{categoryLabel(tag)}</option
              >{/each}</select
          ></label
        ><label
          >Sortierung<select
            bind:value={sort}
            onchange={() => void personalPreference('sort', sort)}
            ><option value="name-asc">Name A–Z</option><option value="name-desc"
              >Name Z–A</option
            ><option value="date-asc">Frühestes Datum</option><option
              value="date-desc">Spätestes Datum</option
            ></select
          ></label
        >
      </div>{/if}
    {#key tab}<div
        role="tabpanel"
        aria-label={tab === 'stock'
          ? 'Bestand'
          : tab === 'due'
            ? 'Fälligkeit'
            : 'Einkauf'}
        in:fly={{ x: reduced ? 0 : 12, duration: reduced ? 0 : 150 }}
      >
        {#if tab === 'stock'}
          {#each sorted as p (p.id)}<article class="surface mb-3 p-4">
              <div class="flex gap-3">
                <ProductImage hash={p.image} name={p.name} />
                <div class="min-w-0 flex-1">
                  <h2 class="break-words font-bold">{p.name}</h2>
                  {#if Q.decimal(String(p.expired), false).numerator > 0n}<p
                      class="muted text-sm"
                    >
                      Physischer Gesamtbestand: {String(p.amount).replace(
                        '.',
                        ',',
                      )}
                      {p.unit}
                    </p>
                    <p class="text-sm">
                      Verfügbarer Bestand: {String(p.available).replace(
                        '.',
                        ',',
                      )}
                      {p.unit}
                    </p>
                    <p class="font-semibold text-amber-800 dark:text-amber-300">
                      ⚠ {String(p.expired).replace('.', ',')}
                      {p.unit} abgelaufen · nur für Einkaufsplanung ausgeschlossen
                    </p>{:else}<p>
                      {String(p.amount).replace('.', ',')}
                      {p.unit}
                    </p>{/if}
                  {#if p.type_name}<p class="muted">
                      Produktart: {types.find((t) => t.id === p.type_id)
                        ?.name ?? p.type_name}
                    </p>{/if}
                  {#if p.type_id}{@const t = types.find(
                      (t) => t.id === p.type_id,
                    )}{#if t}<p class="muted text-sm">
                        Mindestbestand: {display(t.minimum)}
                        {shortUnit(t.unit.name)} · Verfügbarer Bestand der Art: {display(
                          t.available,
                        )}
                        {shortUnit(t.unit.name)}
                      </p>
                      {#if t.expired && Q.fromJSON(t.expired).numerator > 0n}<p
                          class="muted text-sm"
                        >
                          Physischer Bestand der Art: {display(
                            t.physical ?? null,
                          )}
                          {shortUnit(t.unit.name)} ·
                          <span
                            class="font-semibold text-amber-800 dark:text-amber-300"
                            >{display(t.expired)}
                            {shortUnit(t.unit.name)} abgelaufen</span
                          >
                        </p>{/if}{/if}{/if}
                  <p class="muted">
                    {firstDate(p.id)
                      ? `Frühestes Datum: ${firstDate(p.id)}`
                      : 'Ohne Datum'}
                  </p>
                </div>
                <details class="relative shrink-0" data-product-menu>
                  <summary
                    class="icon-button list-none"
                    aria-label={`Produktaktionen für ${p.name}`}
                    ><MoreVertical /></summary
                  >
                  <div
                    class="surface absolute right-0 z-20 mt-2 flex w-52 max-w-[calc(100vw-8rem)] flex-col rounded-xl border p-2 shadow-xl"
                  >
                    <button
                      class="min-h-12 rounded-lg px-3 text-left"
                      onclick={() => openEdit('type', p)}
                      >Produktart zuordnen</button
                    >
                    <button
                      class="min-h-12 rounded-lg px-3 text-left"
                      onclick={() => editMinimum(p)}
                      >Mindestbestand bearbeiten</button
                    >
                    <button
                      class="min-h-12 rounded-lg px-3 text-left"
                      onclick={() => openEdit('profile', p)}
                      >Produkt bearbeiten</button
                    >
                    <button
                      class="min-h-12 rounded-lg px-3 text-left"
                      disabled={!!refs.length}
                      onclick={() => refreshOff(p)}
                      >OFF-Daten aktualisieren</button
                    >
                    <button
                      class="min-h-12 rounded-lg px-3 text-left"
                      onclick={() => (offProduct = p)}
                      >OFF-Daten einsehen</button
                    >
                  </div>
                </details>
              </div>
              <details class="mt-3">
                <summary class="min-h-11">Chargen und Produkt</summary
                >{#each batches.filter((b) => b.product_id === p.id) as b (b.id)}<div
                    class="my-2 rounded-lg border p-3"
                  >
                    <p>
                      {String(b.remaining).replace('.', ',')}
                      {p.unit} · {b.location}
                    </p>
                    <p>
                      {b.due_date ?? 'Ohne Datum'} · {b.date_kind === 'use_by'
                        ? 'Verbrauchsdatum'
                        : b.date_kind === 'best_before'
                          ? 'Mindesthaltbarkeit'
                          : 'Datum unbekannt'}
                    </p>
                    <div
                      class="mt-2 flex items-center gap-3"
                      data-testid="batch-actions"
                    >
                      <button
                        class="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-emerald-700 font-semibold text-white"
                        aria-label={`MHD bearbeiten, Charge ${b.id}`}
                        onclick={() => openEdit('batch', p, b)}>MHD</button
                      ><button
                        class="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-red-700 text-white disabled:opacity-50"
                        aria-label={`Charge ${b.id} vollständig verbrauchen`}
                        disabled={!!refs.length || consumingBatches.has(b.id)}
                        onclick={() => consumeBatch(p, b)}><Minus /></button
                      >
                    </div>
                  </div>{/each}
              </details>
            </article>{/each}
        {:else if tab === 'due'}
          {#each dueGroups as group (group.title)}<section class="mb-5">
              <h2 class="mb-2 text-lg font-bold">{group.title}</h2>
              {#each group.items as b (b.id)}{@const p = products.find(
                  (p) => p.id === b.product_id,
                )!}
                <article class="surface mb-2 flex gap-3 p-3">
                  <ProductImage hash={p.image} name={p.name} />
                  <div>
                    <h3 class="font-bold">{p.name}</h3>
                    <p>
                      {String(b.remaining).replace('.', ',')}
                      {p.unit} · {b.location}
                    </p>
                    <p>
                      {b.due_date} · {b.date_kind === 'use_by'
                        ? 'Verbrauchsdatum'
                        : 'Mindesthaltbarkeit'} · {days(b.due_date!)} Tage
                    </p>
                    <button
                      class="min-h-11 underline"
                      onclick={() => openEdit('batch', p, b)}
                      >Datum bearbeiten</button
                    >
                  </div>
                </article>{:else}<p class="muted">Keine Chargen</p>{/each}
            </section>{/each}
        {:else if experience}<StandaloneShopping
            {shopping}
            {types}
            categories={experience.master.categories}
            {desired}
            view={experience.preferences.value.shoppingView}
            blocked={!!refs.length}
            oncheck={check}
            onview={shoppingView}
            onadd={addDemand}
            onfree={() => openEdit('free')}
            onfinish={finish}
            finishing={checkboxRunning}
          />{/if}
      </div>{/key}
  </div>
</main>
{#snippet clarificationForm()}<form
    bind:this={clarificationElement}
    onsubmit={(e) => {
      e.preventDefault();
      clarifySubmit();
    }}
    class="space-y-3"
  >
    <p>{clarify?.reason}</p>
    {#if failed}<p role="alert">{message}</p>{/if}
    {#if clarify?.warning}<p>{clarify.warning}</p>{/if}<label
      >Produktname<input bind:value={name} required /></label
    ><label
      >Gesamtinhalt je Packung<input
        bind:value={amount}
        inputmode="decimal"
        required
      /></label
    ><label
      >Einheit<select aria-label="Einheit" bind:value={unit} required
        ><option value="">Bitte wählen</option
        >{#each data.units as u (u.id)}<option value={u.id}>{u.name}</option
          >{/each}</select
      ></label
    ><label
      >Produktart suchen<input
        bind:value={typeSearch}
        placeholder="Name oder Synonym"
      /></label
    >
    <label
      >Produktart<select aria-label="Produktart" bind:value={selectedType}
        ><option value="__choose">Bitte ausdrücklich wählen</option><option
          value="">Unzugeordnet lassen</option
        >{#each types
          .filter((t) => t.id === selectedType || [t.name, ...(t.aliases ?? [])].some( (n) => n
                    .toLocaleLowerCase('de')
                    .includes(typeSearch.toLocaleLowerCase('de')) ))
          .sort((a, b) => Number(b.id === selectedType) - Number(a.id === selectedType))
          .slice(0, 40) as t (t.id)}<option value={t.id}
            >{t.name} · {t.unit.name}</option
          >{/each}<option value="__new">Neue Produktart</option></select
      ></label
    >{#if selectedType && !selectedType.startsWith('__')}<p class="muted">
        Kategorie: {experience?.master.categories.find(
          (c) =>
            c.id ===
            experience.master.types.find((t) => t.id === selectedType)
              ?.category_id,
        )?.name ?? 'Sonstiges'} (aus Produktart)
      </p>{/if}{#each clarify?.suggestions ?? [] as s (s.typeId)}<p
        class="muted"
      >
        Vorschlag {s.name}: {s.reason}
      </p>{/each}{#if selectedType === '__new'}<label
        >Name der neuen Produktart<input
          bind:value={newTypeName}
          required
        /></label
      ><label
        >Einheit der Produktart<select
          aria-label="Einheit der Produktart"
          bind:value={newTypeUnit}
          required
          ><option value="">Bitte wählen</option
          >{#each data.units as u (u.id)}<option value={u.id}>{u.name}</option
            >{/each}</select
        ></label
      >
      <label
        >Mindestbestand ({labelUnit(newTypeUnit)}), optional<input
          bind:value={newMinimum}
          inputmode="decimal"
          placeholder="0"
        /></label
      ><label
        >Kategorie der neuen Produktart<select bind:value={newCategory}
          ><option value="">Sonstiges</option
          >{#each experience?.master.categories ?? [] as c (c.id)}<option
              value={c.id}>{c.name}</option
            >{/each}</select
        ></label
      ><label
        >Symbol der neuen Produktart<select bind:value={newIcon}
          ><option value="fallback">Allgemeines Symbol</option
          >{#each iconChoices(experience?.master.types ?? []) as choice (choice.value)}<option
              value={choice.value}>{choice.label}</option
            >{/each}</select
        ></label
      ><FoodIcon
        icon={newIcon}
        size={32}
      />{/if}{#if needsFactor && !incompatible(unit, targetUnit)}<label
        >Umrechnung: Eine {labelUnit(unit)} entspricht wie viel {labelUnit(
          targetUnit,
        )}?<input
          bind:value={factor}
          required
          placeholder="Exakte Menge, z. B. 500 oder 1/2"
        /></label
      >{:else if unit && targetUnit && incompatible(unit, targetUnit)}<p
        role="alert"
      >
        Gramm und Milliliter sind nicht allgemein umrechenbar. Bitte eine
        Produktart mit passender Einheit wählen.
      </p>
    {:else if unit && targetUnit}<p class="muted">
        Automatische Umrechnung: 1 {labelUnit(unit)} = {display(
          automaticFactor(unit, targetUnit)!.toJSON(),
        )}
        {labelUnit(targetUnit)}.
      </p>{/if}<Button type="submit" disabled={clarificationSending}
      >Bestätigen und eine Packung einlagern</Button
    ><button
      type="button"
      class="min-h-12 px-4"
      disabled={clarificationSending}
      onclick={() => clarificationResolve?.(null)}>Abbrechen</button
    >
  </form>{/snippet}
<Modal
  bind:open={scanning}
  title={clarify
    ? 'Produkt klären'
    : mode === 'purchase'
      ? 'Einlagern'
      : 'Verbrauchen'}
  busy={busy || !!clarify}
  restoreFocus={restoreScanFocus}
  ><section bind:this={scannerSection} class="space-y-3">
    <div class="flex items-center justify-between">
      <h2 class="font-semibold" tabindex="-1">
        {mode === 'purchase' ? 'Einlagern' : 'Verbrauchen'} · {count} bestätigte Scans
      </h2>
      <button
        class="min-h-12 rounded-xl border-2 border-emerald-700 bg-emerald-700 px-5 font-semibold text-white"
        disabled={busy || !!clarify}
        onclick={() => (scanning = false)}>Scanner schließen</button
      >
    </div>
    <p aria-live="polite">Zuletzt: {last || '–'}</p>
    <div hidden={!!clarify}>
      <ContinuousScanner
        gate={cameraGate}
        accepting={!busy && !refs.length && !clarify && !edit && !offProduct}
        onscan={scan}
        {feedback}
      />
    </div>
    {#if failed && !clarify}<p role="alert">{message}</p>{/if}
    {#each refs as reference (reference.commandId)}<p>Offener Vorgang</p>
      <Button onclick={() => resolvePending(reference)}>Abgleichen</Button
      >{/each}
    {#if clarify}{@render clarificationForm()}{/if}
  </section></Modal
>

<Modal
  bind:open={
    () => !!edit,
    (v) => {
      if (!v) edit = null;
    }
  }
  title={edit?.kind === 'batch'
    ? 'Chargendatum bearbeiten'
    : edit?.kind === 'profile'
      ? 'Produkt bearbeiten'
      : edit?.kind === 'minimum'
        ? 'Mindestbestand bearbeiten'
        : edit?.kind === 'rule'
          ? 'Zuordnungsregel bestätigen'
          : 'Einkauf und Produktarten'}
  busy={editing}
  ><form
    class="space-y-3"
    onsubmit={(e) => {
      e.preventDefault();
      void saveEdit();
    }}
  >
    {#if failed}<p role="alert">{message}</p>{/if}
    {#if edit?.kind === 'batch'}<label
        >Datum, leer = ohne Datum<input type="date" bind:value /></label
      ><label
        >Datumsart<select bind:value={dateKind}
          ><option value="best_before">Mindesthaltbarkeit</option><option
            value="use_by">Verbrauchsdatum</option
          ></select
        ></label
      >
    {:else if edit?.kind === 'free'}<label
        >Eintrag<input bind:value required /></label
      >
    {:else if edit?.kind === 'profile'}<label
        >Produktname<input bind:value required /></label
      ><label>Marke, optional<input bind:value={second} /></label>
    {:else}<label
        >Produktart<select
          bind:value={chosen}
          onchange={(event) => {
            if (
              edit?.kind === 'minimum' ||
              (edit?.kind === 'type' && !edit.product)
            )
              selectMinimum(event.currentTarget.value);
          }}
          ><option value=""
            >{edit?.kind === 'type'
              ? edit.product
                ? 'Unzugeordnet'
                : 'Neue Produktart'
              : 'Bitte wählen'}</option
          >{#each types as t (t.id)}<option value={t.id}
              >{t.name} · {t.unit.name}</option
            >{/each}</select
        ></label
      >
      {#if edit?.kind === 'type' && edit.product && chosen && !automaticFactor(edit.product.unit_id, types.find((t) => t.id === chosen)!.unit.id) && !incompatible(edit.product.unit_id, types.find((t) => t.id === chosen)!.unit.id)}<label
          >Explizite Umrechnung, falls nötig<input
            bind:value={second}
            placeholder="z. B. 1/500"
          /></label
        >
      {:else if edit?.kind === 'type' && edit.product}{#if chosen && incompatible(edit.product.unit_id, types.find((t) => t.id === chosen)!.unit.id)}<p
            role="alert"
          >
            Gramm und Milliliter sind nicht allgemein umrechenbar. Bitte eine
            Produktart mit passender Einheit wählen.
          </p>{/if}
      {:else if edit?.kind === 'type' || edit?.kind === 'minimum'}<label
          >{chosen
            ? 'Mindestbestand in ' +
              labelUnit(types.find((t) => t.id === chosen)?.unit.id ?? '')
            : 'Name'}<input bind:value required /></label
        >{#if !chosen}<label
            >Einheit<select bind:value={second} required
              ><option value="">Bitte wählen</option
              >{#each data.units as u (u.id)}<option value={u.id}
                  >{u.name}</option
                >{/each}</select
            ></label
          ><label
            >Mindestbestand ({labelUnit(second)}), optional<input
              bind:value={newMinimum}
              inputmode="decimal"
              placeholder="0"
            /></label
          >{/if}
      {:else if edit?.kind === 'rule'}<label
          >Enger Variantenbegriff<input
            bind:value
            placeholder="spaghetti"
            required
          /></label
        ><label
          >Ausgeschlossene Varianten<input
            bind:value={second}
            placeholder="penne, fusilli"
          /></label
        >
        <p>
          Diese Regel wird ausdrücklich bestätigt. Sie setzt niemals einen
          Mindestbestand.
        </p>
      {:else}<label
          >Zusätzliche Menge, auch als Bruch<input
            bind:value
            placeholder="0 oder 1/3"
          /></label
        ><label
          >Zusätzliche Packungswünsche ohne Mengenangabe<input
            bind:value={second}
            inputmode="numeric"
            placeholder="0"
          /></label
        >{/if}
    {/if}<Button type="submit" disabled={editing || !!refs.length}
      >Speichern</Button
    ><button type="button" class="min-h-12 px-4" onclick={() => (edit = null)}
      >Abbrechen</button
    >
  </form></Modal
>

<Modal
  bind:open={
    () => !!offProduct,
    (v) => {
      if (!v) offProduct = null;
    }
  }
  title="OFF-Daten einsehen"
  >{#if offProduct}<OffDetails product={offProduct} />{/if}</Modal
>
