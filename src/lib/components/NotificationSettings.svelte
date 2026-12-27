<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { CheckCircle2, CircleAlert, UserRound } from '@lucide/svelte';
  import { api } from '#lib/pending-command.js';
  import type { Preferences } from '#lib/experience-types.js';
  type Profile = {
    revision: string;
    enabled: boolean;
    events: Record<string, boolean>;
    frequency: string;
    time: string;
    timezone: string;
    weekday: number;
    address: string | null;
    confirmed: boolean;
    leadDays: number;
  };
  let {
    role,
    blocked,
    savePreferences,
    onprofile,
    onclean,
    onbusy,
  }: {
    role: string;
    blocked: boolean;
    savePreferences: (
      value: Record<string, unknown>,
      version: string,
    ) => Promise<void>;
    onprofile: () => void;
    onclean: () => void;
    onbusy: (v: boolean) => void;
  } = $props();
  let profile = $state<Profile | null>(null),
    app = $state<Record<string, unknown>>({});
  let appVersion = '',
    savedApp = $state(''),
    savedEmail = $state('');
  let busy = $state(false),
    error = $state(''),
    status = $state('');
  let alive = true;
  const kinds = [
    ['due', 'MHD / Verbrauchsdatum'],
    ['minimum', 'Mindestbestand unterschritten'],
    ['exhausted', 'Produkt aufgebraucht'],
    ['shoppingCompleted', 'Einkauf abgeschlossen'],
    ['stockChanged', 'Bestandsänderungen'],
    ['off', 'Produkthinweise'],
    ['backupSuccess', 'Backup erfolgreich'],
    ['backupFailure', 'Backup fehlgeschlagen'],
  ];
  const emailValue = () =>
    profile
      ? {
          enabled: profile.enabled,
          events: profile.events,
          frequency: profile.frequency,
          time: profile.time,
          timezone: profile.timezone,
          weekday: profile.weekday,
        }
      : null;
  const appDirty = $derived(JSON.stringify(app) !== savedApp);
  const emailDirty = $derived(JSON.stringify(emailValue()) !== savedEmail);
  const dirty = $derived(!!profile && (appDirty || emailDirty));
  $effect(() => {
    onbusy(busy);
    if (!dirty) onclean();
  });
  async function load() {
    const [snapshot, result]: [Preferences, Profile] = await Promise.all([
      api('preferences'),
      api('mail-profile'),
    ]);
    if (!alive) return;
    if (snapshot.value.leadDays !== result.leadDays)
      throw new Error(
        'Der Stand wurde zwischenzeitlich geändert. Bitte neu laden.',
      );
    profile = result;
    app = snapshot.value;
    appVersion = snapshot.version;
    savedApp = JSON.stringify(app);
    savedEmail = JSON.stringify(emailValue());
    onclean();
  }
  async function save() {
    if (!profile || busy || blocked) return;
    busy = true;
    error = '';
    status = '';
    const email = emailValue();
    const updateEmail = emailDirty;
    const expectedRevision = (
      BigInt(profile.revision) +
      (appDirty && Number(app.leadDays) !== profile.leadDays ? 1n : 0n)
    ).toString();
    try {
      if (appDirty) await savePreferences(app, appVersion);
      if (!alive) return;
      // Only our date-lead write may advance the loaded revision by one.
      // Never fetch-and-overwrite a newer selection from another device.
      if (updateEmail)
        await api('mail-profile', { revision: expectedRevision, ...email });
      await tick();
      await load();
      if (alive) status = 'Gespeichert. E-Mail-Freigabe bitte unten prüfen.';
    } catch (e) {
      if (alive)
        error =
          (e instanceof Error ? e.message + ' ' : '') +
          'Speichern nicht vollständig bestätigt. Stand neu laden und prüfen.';
    } finally {
      if (alive) busy = false;
    }
  }
  async function reload() {
    if (busy || blocked) return;
    if (dirty && !window.confirm('Ungespeicherte Änderungen verwerfen?'))
      return;
    busy = true;
    try {
      await load();
      if (alive) {
        error = '';
        status = 'Aktueller Stand geladen.';
      }
    } catch {
      if (alive) error = 'Stand nicht verfügbar.';
    } finally {
      if (alive) busy = false;
    }
  }
  async function confirm() {
    if (!profile || dirty || busy || blocked) return;
    busy = true;
    error = '';
    status = '';
    try {
      await api('mail-confirm', {
        revision: profile.revision,
        address: profile.address,
        confirm: true,
      });
      await load();
      if (alive) status = 'Adresse und E-Mail-Auswahl freigegeben.';
    } catch (e) {
      if (alive)
        error = e instanceof Error ? e.message : 'Freigabe nicht bestätigt.';
    } finally {
      if (alive) busy = false;
    }
  }
  async function disable() {
    if (!profile || busy || blocked) return;
    if (
      dirty &&
      !window.confirm(
        'Ungespeicherte Änderungen verwerfen und E-Mails deaktivieren?',
      )
    )
      return;
    busy = true;
    error = '';
    status = '';
    try {
      // Opt-out uses the persisted selection, never silently saves a draft.
      const persisted = JSON.parse(savedEmail);
      await api('mail-profile', {
        revision: profile.revision,
        ...persisted,
        enabled: false,
      });
      await load();
      if (alive) status = 'E-Mails deaktiviert.';
    } catch (e) {
      if (alive)
        error =
          e instanceof Error ? e.message : 'Deaktivierung nicht bestätigt.';
    } finally {
      if (alive) busy = false;
    }
  }
  onMount(() => {
    const invalid = () => {
      alive = false;
      profile = null;
      app = {};
      error = '';
      status = '';
    };
    window.addEventListener('grocyflow:identity-invalid', invalid);
    void load().catch(() => {
      if (alive) error = 'Benachrichtigungen konnten nicht geladen werden.';
    });
    return () => {
      invalid();
      onbusy(false);
      window.removeEventListener('grocyflow:identity-invalid', invalid);
    };
  });
</script>

{#if error}<p class="notice my-3" role="alert">{error}</p>
  <button class="settings-secondary" disabled={busy || blocked} onclick={reload}
    >Stand neu laden</button
  >{/if}
{#if status}<p class="notice my-3" role="status">{status}</p>{/if}
{#if profile}
  <fieldset
    disabled={busy || blocked}
    data-settings-draft
    class="min-w-0"
    oninput={() => (status = '')}
  >
    <section class="settings-section">
      <h3>E-Mail-Empfänger</h3>
      <p class="recipient">
        {profile.address ?? 'Noch keine E-Mail-Adresse hinterlegt'}
      </p>
      <button
        class="min-h-11 inline-flex items-center gap-2 underline"
        onclick={onprofile}><UserRound size={17} /> Im Profil ändern</button
      >
      <div class="consent-status" aria-label="Persönlicher Freigabestatus">
        {#if profile.confirmed && !dirty}<CheckCircle2 size={20} /><span
            >Adresse und Auswahl freigegeben.</span
          >{:else}<CircleAlert size={20} /><span
            >{dirty
              ? 'Änderungen noch nicht gespeichert.'
              : 'E-Mail-Freigabe erforderlich.'}</span
          >{/if}
      </div>
      {#if !profile.enabled}<p class="muted settings-help">
          E-Mails sind ausgeschaltet. Die Adressfreigabe allein schaltet sie
          nicht ein.
        </p>{/if}
      <p class="muted settings-help">
        Deine Freigabe bestätigt die Auswahl, nicht den Besitz des Postfachs.
        Der E-Mail-Versand muss zusätzlich für deinen Haushalt eingerichtet
        sein. Bei Fragen hilft dein Administrator.
      </p>
    </section>
    <section class="settings-section">
      <h3>Was möchtest du erfahren?</h3>
      <table class="channel-matrix">
        <caption class="sr-only">Persönliche Benachrichtigungskanäle</caption>
        <thead
          ><tr
            ><th scope="col">Ereignis</th><th scope="col">App</th><th
              scope="col">E-Mail</th
            ></tr
          ></thead
        >
        <tbody
          >{#each kinds.filter(([key]) => role === 'admin' || !key.startsWith('backup')) as [key, label] (key)}
            <tr
              ><th scope="row">{label}</th>
              <td
                ><label class="channel-check"
                  ><input
                    type="checkbox"
                    aria-label={`${label} in der App`}
                    checked={!!app[key]}
                    onchange={(e) =>
                      (app = { ...app, [key]: e.currentTarget.checked })}
                  /></label
                ></td
              >
              <td
                ><label class="channel-check"
                  ><input
                    type="checkbox"
                    aria-label={`${label} per E-Mail`}
                    checked={!!profile.events[key]}
                    onchange={(e) => {
                      if (profile)
                        profile.events = {
                          ...profile.events,
                          [key]: e.currentTarget.checked,
                        };
                    }}
                  /></label
                ></td
              >
            </tr>{/each}</tbody
        >
      </table>
      <p class="muted settings-help">
        Deine Auswahl gilt für dein Konto auf allen Geräten.
      </p>
    </section>
    <section class="settings-section">
      <h3>Hinweise in der App</h3>
      <label
        >MHD-Vorlauf (Tage)<input
          type="number"
          min="0"
          max="30"
          value={Number(app.leadDays)}
          oninput={(e) =>
            (app = { ...app, leadDays: Number(e.currentTarget.value) })}
        /></label
      >
      <label
        >Kurze Hinweise<select
          value={String(app.toasts)}
          onchange={(e) => (app = { ...app, toasts: e.currentTarget.value })}
          ><option value="all">Alle</option><option value="relevant"
            >Nur wichtige Hinweise</option
          ><option value="bell">Nur Glocke</option></select
        ></label
      >
      <p class="muted settings-help">
        Buchungsfehler werden immer sofort angezeigt. Ein geänderter MHD-Vorlauf
        erfordert eine neue E-Mail-Freigabe.
      </p>
    </section>

    <section class="settings-section">
      <h3>Zustellung</h3>
      <label class="email-switch"
        ><input type="checkbox" bind:checked={profile.enabled} />E-Mails
        erhalten</label
      >
      <label
        >Wie häufig?<select bind:value={profile.frequency}
          ><option value="immediate">Sofort</option><option value="daily"
            >Täglich (empfohlen)</option
          ><option value="weekly">Wöchentlich</option></select
        ></label
      >
      {#if profile.frequency !== 'immediate'}<div
          class="grid gap-3 sm:grid-cols-2"
        >
          <label>Uhrzeit<input type="time" bind:value={profile.time} /></label
          ><label
            >Zeitzone<input
              maxlength="100"
              bind:value={profile.timezone}
            /></label
          >
        </div>{/if}
      {#if profile.frequency === 'weekly'}<label
          >Wochentag<select bind:value={profile.weekday}
            >{#each ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'] as label, index (index)}<option
                value={index}>{label}</option
              >{/each}</select
          ></label
        >{/if}
      <p class="muted settings-help">
        Keine leeren E-Mails. Aktuelle offene Hinweise können in einer späteren
        Zusammenfassung erneut erscheinen.
      </p>
    </section>
    <div class="notification-actions">
      <button class="settings-primary" onclick={save} disabled={!dirty}
        >Speichern</button
      >
      {#if !profile.confirmed}<button
          class="settings-secondary"
          onclick={confirm}
          disabled={dirty || !profile.address}>E-Mail-Versand freigeben</button
        >{/if}
      {#if JSON.parse(savedEmail).enabled}<button
          class="min-h-12 underline"
          onclick={disable}>E-Mails deaktivieren</button
        >{/if}
    </div>
  </fieldset>
{:else if !error}<p class="muted" role="status">
    Benachrichtigungen werden geladen…
  </p>{/if}

<style>
  .channel-matrix {
    border-collapse: collapse;
    width: 100%;
    table-layout: fixed;
  }
  .channel-matrix th {
    text-align: left;
    font-weight: 500;
    overflow-wrap: anywhere;
  }
  .channel-matrix thead th {
    font-size: 0.8rem;
    color: #526b5e;
    padding: 0.5rem 0;
  }
  :global(.dark) .channel-matrix thead th {
    color: #afc8b9;
  }
  .channel-matrix th:not(:first-child),
  .channel-matrix td {
    width: 56px;
    text-align: center;
  }
  .channel-matrix tbody tr {
    border-bottom: 1px solid #81978c30;
  }
  .channel-matrix tbody th {
    font-size: 0.91rem;
    padding: 0.5rem 0.6rem 0.5rem 0;
  }
  :global(.settings-content) .channel-check {
    display: grid;
    place-items: center;
    min-height: 48px;
    margin: 0;
    cursor: pointer;
  }
  .channel-check input,
  .email-switch input {
    width: 20px;
    min-height: 20px;
    height: 20px;
    margin: 0;
    padding: 0;
    accent-color: #208658;
  }
  :global(.settings-content) .email-switch {
    display: flex;
    align-items: center;
    gap: 0.7rem;
    min-height: 48px;
  }
  .recipient {
    font-weight: 650;
    overflow-wrap: anywhere;
  }
  .consent-status {
    display: flex;
    gap: 0.6rem;
    align-items: flex-start;
    background: #23996512;
    border-radius: 0.8rem;
    padding: 0.8rem;
    margin-top: 0.5rem;
  }
  .consent-status :global(svg) {
    flex-shrink: 0;
  }
  .notification-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    align-items: center;
  }
  @media (max-width: 500px) {
    .notification-actions button {
      width: 100%;
    }
  }
</style>
