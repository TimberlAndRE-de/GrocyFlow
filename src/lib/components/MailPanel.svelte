<script lang="ts">
  import { onMount } from 'svelte';
  import { api } from '#lib/pending-command.js';
  let {
    admin = false,
    role = 'user',
    blocked = false,
  }: { admin?: boolean; role?: string; blocked?: boolean } = $props();
  type Profile = {
    revision: string;
    enabled: boolean;
    events: Record<string, boolean>;
    frequency: string;
    time: string;
    timezone: string;
    weekday: number;
    leadDays: number;
    address: string | null;
    confirmed: boolean;
  };
  type Config = {
    version: string;
    enabled: boolean;
    host: string;
    port: number;
    tls_mode: string;
    relay: boolean;
    username: string;
    sender_name: string;
    sender_address: string;
    passwordConfigured: boolean;
    status: string;
  };
  type Admin = {
    config: Config;
    control: { paused: boolean; reason: string; generationApproved: boolean };
    counts: { state: string; count: string }[];
    errors: { code: string; count: string }[];
    keyReady: boolean;
  };
  let profile = $state<Profile | null>(null),
    smtp = $state<Admin | null>(null);
  let password = $state(''),
    clearPassword = $state(false),
    busy = $state(false),
    error = $state(''),
    status = $state('');
  let alive = true;
  let dirty = $state(false);
  const reasons: Record<string, string> = {
    not_enabled: 'Noch nicht freigegeben',
    active: 'Freigegeben',
    administrator: 'Durch Administrator pausiert',
    configuration_changed:
      'Konfiguration geändert – Prüfung und Aktivierung erforderlich',
    queue_capacity:
      'Warteschlange voll – Versand prüfen und bewusst fortsetzen',
    restore_confirmation_required: 'Nach Restore separat freigeben',
    key_rotated: 'Schlüssel gewechselt – Verbindung neu prüfen',
    mail_key_or_configuration: 'Schlüssel oder SMTP-Konfiguration prüfen',
    smtp_authentication: 'SMTP-Anmeldung fehlgeschlagen',
    smtp_tls: 'TLS-Verbindung nicht bestätigt',
    smtp_connect: 'Verbindung nicht hergestellt',
    smtp_rejected: 'SMTP-Anfrage abgelehnt',
    smtp_temporary_rejection: 'SMTP-Anfrage vorübergehend abgelehnt',
    smtp_acceptance_unknown: 'Annahme unklar – kein automatischer Neuversand',
    mail_key_unavailable: 'Privater Mail-Schlüssel fehlt oder passt nicht',
    smtp_verification_failed:
      'SMTP-Verbindung, Zertifikat oder Anmeldung prüfen',
    verified: 'Verbindung bestätigt',
  };
  const kinds = [
    ['due', 'MHD / Verbrauchsdatum'],
    ['minimum', 'Mindestbestand'],
    ['exhausted', 'Produkt vollständig aufgebraucht'],
    ['shoppingCompleted', 'Einkauf abgeschlossen'],
    ['stockChanged', 'Bestandsänderungen'],
    ['off', 'Produkthinweise'],
    ['backupSuccess', 'Backup erfolgreich'],
    ['backupFailure', 'Backup fehlgeschlagen'],
  ];
  const states: Record<string, string> = {
    pending: 'Wartend',
    leased: 'Reserviert',
    dispatching: 'SMTP-Versuch läuft',
    accepted: 'Vom SMTP-Server angenommen',
    retry_wait: 'Sicherer Wiederholungsversuch geplant',
    failed: 'Fehlgeschlagen',
    unknown: 'SMTP-Annahme unklar – kein automatischer Neuversand',
    suppressed: 'Unterdrückt',
    quarantined: 'Nach Restore gesperrt',
  };
  async function load() {
    const result = await api(admin ? 'smtp' : 'mail-profile');
    if (!alive) return;
    if (admin) smtp = result;
    else profile = result;
    dirty = false;
  }
  async function act(path: string, payload: unknown, message: string) {
    if (busy || blocked) return;
    busy = true;
    error = '';
    status = '';
    try {
      const result = await api(path, payload);
      if (!alive) return;
      status =
        result.ok === false
          ? 'Verbindung konnte nicht bestätigt werden: ' +
            (reasons[result.status] ?? 'SMTP-Konfiguration prüfen')
          : message;
      password = '';
      clearPassword = false;
      await load();
    } catch (e) {
      if (alive)
        error =
          e instanceof Error
            ? e.message
            : 'Aktion nicht bestätigt. Bitte Status prüfen.';
    } finally {
      if (alive) busy = false;
    }
  }
  onMount(() => {
    const invalid = () => {
      alive = false;
      profile = null;
      smtp = null;
      password = '';
      status = '';
    };
    window.addEventListener('grocyflow:identity-invalid', invalid);
    void load().catch(() => {
      if (alive) error = 'Einstellungen konnten nicht geladen werden.';
    });
    return () => {
      invalid();
      window.removeEventListener('grocyflow:identity-invalid', invalid);
    };
  });
</script>

<section
  class="min-w-0"
  aria-label={admin
    ? 'SMTP-Administration'
    : 'Persönliche E-Mail-Benachrichtigungen'}
>
  <h3 class="font-bold">
    {admin ? 'SMTP und Versandstatus' : 'Persönliche E-Mail-Benachrichtigungen'}
  </h3>
  {#if error}<p class="notice my-3" role="alert">{error}</p>{/if}
  {#if status}<p class="notice my-3" role="status">{status}</p>{/if}
  {#if admin && smtp}
    <p class="muted my-3">
      Speichern, Verbindungsprüfung, Testmail und reguläre Zustellung sind
      getrennte Aktionen. TLS und Zertifikatsprüfung sind verpflichtend.
    </p>
    <p class="my-2">
      Regulärer Versand: <strong
        >{smtp.config.enabled && smtp.control.reason === 'queue_capacity'
          ? 'Rückstau wird abgebaut'
          : smtp.config.enabled && !smtp.control.paused
            ? 'Aktiv'
            : 'Pausiert'}</strong
      >
      · {reasons[smtp.control.reason] ?? 'Versandstatus prüfen'}
    </p>
    {#if !smtp.keyReady}<p class="notice my-3">
        Privater Mail-Schlüssel fehlt, passt nicht oder ist nicht lesbar. Der
        Bestandsbetrieb bleibt verfügbar.
      </p>{/if}
    <fieldset
      disabled={busy || blocked}
      class="min-w-0"
      oninput={() => {
        dirty = true;
      }}
      onchange={() => {
        dirty = true;
      }}
    >
      <label
        >SMTP-Host<input
          bind:value={smtp.config.host}
          maxlength="253"
          autocomplete="off"
        /></label
      >
      <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label
          >Port<input
            type="number"
            min="1"
            max="65535"
            bind:value={smtp.config.port}
          /></label
        >
        <label
          >TLS-Modus<select bind:value={smtp.config.tls_mode}
            ><option value="starttls">STARTTLS verpflichtend</option><option
              value="implicit">Implizites TLS</option
            ></select
          ></label
        >
      </div>
      <label class="flex min-h-12 items-center gap-3"
        ><input
          class="!w-5"
          type="checkbox"
          bind:checked={smtp.config.relay}
        />Bewusst ohne Anmeldung am vorhandenen SMTP-Anbieter</label
      >
      {#if !smtp.config.relay}<label
          >Benutzername<input
            bind:value={smtp.config.username}
            maxlength="254"
            autocomplete="off"
          /></label
        >{/if}
      <label
        >SMTP-Passwort<input
          type="password"
          bind:value={password}
          maxlength="2048"
          autocomplete="new-password"
          placeholder={smtp.config.passwordConfigured
            ? 'Gespeichert – leer lässt es unverändert'
            : 'Noch kein Passwort gespeichert'}
        /></label
      >
      <label class="flex min-h-12 items-center gap-3"
        ><input
          class="!w-5"
          type="checkbox"
          bind:checked={clearPassword}
        />Gespeichertes Passwort ausdrücklich entfernen</label
      >
      <label
        >Absendername<input
          bind:value={smtp.config.sender_name}
          maxlength="200"
        /></label
      >
      <label
        >Absenderadresse<input
          type="email"
          bind:value={smtp.config.sender_address}
          maxlength="254"
        /></label
      >
      <div class="my-3 flex flex-wrap gap-2">
        <button
          class="min-h-12 rounded-lg border px-3"
          onclick={() =>
            smtp &&
            act(
              'smtp',
              {
                version: smtp.config.version,
                host: smtp.config.host,
                port: smtp.config.port,
                tls_mode: smtp.config.tls_mode,
                relay: smtp.config.relay,
                username: smtp.config.username,
                sender_name: smtp.config.sender_name,
                sender_address: smtp.config.sender_address,
                password,
                clearPassword,
              },
              'Konfiguration gespeichert. Regulärer Versand bleibt pausiert.',
            )}>Konfiguration speichern</button
        >
        <button
          class="min-h-12 rounded-lg border px-3"
          disabled={dirty}
          onclick={() =>
            act(
              'smtp-verify',
              {},
              'Verbindung bestätigt. Es wurde keine Mail versendet.',
            )}>Verbindung überprüfen</button
        >
        <button
          class="min-h-12 rounded-lg border px-3"
          disabled={dirty}
          onclick={() =>
            act(
              'smtp-test',
              { requestId: crypto.randomUUID() },
              'Eigene Testmail angefordert. Status bitte prüfen.',
            )}>Testmail an eigene bestätigte Profiladresse</button
        >
      </div>
      <div class="my-3 flex flex-wrap gap-2">
        <button
          class="min-h-12 rounded-lg border px-3"
          disabled={dirty}
          onclick={() =>
            smtp &&
            act(
              'mail-control',
              {
                action: smtp.control.generationApproved
                  ? 'enable'
                  : 'reactivate',
                version: smtp.config.version,
              },
              smtp.control.generationApproved
                ? 'Regulärer Versand freigegeben. Persönliche Bestätigungen bleiben erforderlich.'
                : 'Mail nach Restore separat freigegeben. Regulärer Versand bleibt pausiert.',
            )}
          >{smtp.control.generationApproved
            ? 'Regulären Versand ausdrücklich aktivieren'
            : 'Mail nach Restore separat reaktivieren'}</button
        >
        <button
          class="min-h-12 rounded-lg border px-3"
          onclick={() =>
            smtp &&
            act(
              'mail-control',
              { action: 'pause', version: smtp.config.version },
              'Regulärer Versand pausiert.',
            )}>Versand pausieren</button
        >
      </div>
    </fieldset>
    <p class="muted my-3">
      Die Testmail geht ausschließlich an die eigene aktuell bestätigte Adresse
      unter „E-Mail-Benachrichtigungen“. Eine SMTP-Annahme bestätigt keine
      tatsächliche Zustellung.
    </p>
    <dl>
      {#each smtp.counts as count (count.state)}<div
          class="flex flex-wrap justify-between gap-2 border-b py-2"
        >
          <dt>{states[count.state] ?? count.state}</dt>
          <dd>{count.count}</dd>
        </div>{/each}
    </dl>
    {#if smtp.errors.length}<h4 class="mt-3 font-semibold">Versandhinweise</h4>
      <ul class="my-2">
        {#each smtp.errors as item (item.code)}<li class="py-1">
            {reasons[item.code] ?? 'Freigabe oder Versandstatus geändert'} · {item.count}
          </li>{/each}
      </ul>
    {/if}
    <button
      class="my-3 min-h-12 rounded-lg border px-3"
      disabled={busy || blocked}
      onclick={() =>
        load().catch(() => {
          error = 'Status derzeit nicht verfügbar.';
        })}>Versandstatus aktualisieren</button
    >
  {:else if !admin && profile}
    <p class="my-3 break-all">
      Tatsächliche Zieladresse: <strong
        >{profile.address ?? 'Keine Profiladresse gespeichert'}</strong
      >
    </p>
    <p class="muted my-3">
      Die Adresse änderst du unter „Mein Profil“. Die Bestätigung ist deine
      persönliche Freigabe und kein Nachweis des Postfachbesitzes.
    </p>
    <p class="muted my-3">
      Datums-Vorlauf: {profile.leadDays} Tage. Änderungen unter „Benachrichtigungen“
      erfordern eine neue E-Mail-Freigabe.
    </p>
    <p class="my-3">
      {profile.confirmed && !dirty
        ? 'Aktuelle Adresse und Einstellungen sind bestätigt.'
        : 'Eine neue ausdrückliche Bestätigung ist erforderlich.'}
    </p>
    <fieldset
      disabled={busy || blocked}
      class="min-w-0"
      oninput={() => {
        dirty = true;
      }}
      onchange={() => {
        dirty = true;
      }}
    >
      <label class="flex min-h-12 items-center gap-3"
        ><input
          class="!w-5"
          type="checkbox"
          bind:checked={profile.enabled}
        />Persönliche E-Mail-Benachrichtigungen aktivieren</label
      >
      <p class="muted my-2">
        In-App-Kanäle stellst du unabhängig unter „Benachrichtigungen“ ein.
      </p>
      {#each kinds.filter(([kind]) => role === 'admin' || !kind.startsWith('backup')) as [kind, label] (kind)}
        <label class="flex min-h-12 items-center gap-3"
          ><input
            class="!w-5"
            type="checkbox"
            checked={!!profile.events[kind]}
            onchange={(e) => {
              if (profile)
                profile.events = {
                  ...profile.events,
                  [kind]: e.currentTarget.checked,
                };
            }}
          />{label} per E-Mail</label
        >
      {/each}
      <label
        >Zustellrhythmus<select bind:value={profile.frequency}
          ><option value="daily">Täglich – empfohlen</option><option
            value="immediate">Sofort</option
          ><option value="weekly">Wöchentlich</option></select
        ></label
      >
      <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label>Uhrzeit<input type="time" bind:value={profile.time} /></label>
        <label
          >Zeitzone<input
            bind:value={profile.timezone}
            maxlength="100"
          /></label
        >
      </div>
      {#if profile.frequency === 'weekly'}<label
          >Wochentag<select bind:value={profile.weekday}
            >{#each ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'] as label, index (index)}<option
                value={index}>{label}</option
              >{/each}</select
          ></label
        >{/if}
      <div class="my-3 flex flex-wrap gap-2">
        <button
          class="min-h-12 rounded-lg border px-3"
          onclick={() =>
            profile &&
            act(
              'mail-profile',
              {
                revision: profile.revision,
                enabled: profile.enabled,
                events: profile.events,
                frequency: profile.frequency,
                time: profile.time,
                timezone: profile.timezone,
                weekday: profile.weekday,
              },
              'Einstellungen gespeichert. Aktuelle Adresse und Kanalauswahl erneut bestätigen.',
            )}>E-Mail-Einstellungen speichern</button
        >
        <button
          class="min-h-12 rounded-lg border px-3"
          disabled={!profile.address || dirty}
          onclick={() =>
            profile &&
            act(
              'mail-confirm',
              {
                revision: profile.revision,
                address: profile.address,
                confirm: true,
              },
              'Aktuelle Zieladresse und gespeicherte Kanalauswahl ausdrücklich bestätigt.',
            )}>Gespeicherte Einstellungen und Zieladresse bestätigen</button
        >
        <button
          class="min-h-12 rounded-lg border px-3"
          onclick={() =>
            profile &&
            act(
              'mail-profile',
              {
                revision: profile.revision,
                enabled: false,
                events: profile.events,
                frequency: profile.frequency,
                time: profile.time,
                timezone: profile.timezone,
                weekday: profile.weekday,
              },
              'Persönliche E-Mails deaktiviert.',
            )}>E-Mails jetzt deaktivieren</button
        >
      </div>
    </fieldset>
    <p class="muted my-3">
      Es gibt keine leeren Zusammenfassungen. Versand beginnt erst mit
      administrativer SMTP-Freigabe und deiner aktuellen persönlichen
      Bestätigung. Alte M2-Vormerkungen aktivieren keinen Versand.
    </p>
  {/if}
</section>
