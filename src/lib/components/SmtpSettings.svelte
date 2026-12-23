<script lang="ts">
  import { onMount } from 'svelte';
  import { CheckCircle2, CircleAlert, ShieldCheck } from '@lucide/svelte';
  import { api } from '#lib/pending-command.js';
  let {
    blocked = false,
    onnotifications,
    onclean,
    onbusy,
  }: {
    blocked?: boolean;
    onnotifications: () => void;
    onclean: () => void;
    onbusy: (v: boolean) => void;
  } = $props();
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
    verified_version: string | null;
  };
  type Admin = {
    config: Config;
    control: { paused: boolean; reason: string; generationApproved: boolean };
    counts: { state: string; count: string }[];
    errors: { code: string; count: string }[];
    keyReady: boolean;
  };
  let smtp = $state<Admin | null>(null),
    own = $state<{ address: string | null; confirmed: boolean } | null>(null);
  let password = $state(''),
    clearPassword = $state(false),
    busy = $state(false),
    error = $state(''),
    status = $state(''),
    advanced = $state(false),
    saved = $state('');
  let alive = true;
  const configValue = () => (smtp ? JSON.stringify(smtp.config) : '');
  const dirty = $derived(
    !!smtp && (configValue() !== saved || !!password || clearPassword),
  );
  const active = $derived(
    !!smtp?.config.enabled &&
      (!smtp.control.paused || smtp.control.reason === 'queue_capacity'),
  );
  const verified = $derived(
    !!smtp && smtp.config.verified_version === smtp.config.version,
  );
  const canVerify = $derived(!!smtp?.config.host && smtp.keyReady && !dirty);
  $effect(() => {
    onbusy(busy);
    if (!dirty) onclean();
  });
  const reasons: Record<string, string> = {
    not_enabled: 'Noch nicht aktiviert',
    active: 'Versand aktiviert',
    administrator: 'Versand pausiert',
    configuration_changed: 'Konfiguration geändert – Prüfung erforderlich',
    queue_capacity: 'Rückstau wird abgebaut',
    restore_confirmation_required: 'Nach Wiederherstellung erneut freigeben',
    key_rotated: 'Schlüssel gewechselt – Verbindung neu prüfen',
    mail_key_or_configuration: 'Schlüssel oder Serverkonfiguration prüfen',
    smtp_authentication: 'Anmeldung fehlgeschlagen',
    smtp_tls: 'Sichere Verbindung nicht bestätigt',
    smtp_connect: 'Server nicht erreichbar',
    smtp_rejected: 'Anfrage abgelehnt',
    smtp_temporary_rejection: 'Anfrage vorübergehend abgelehnt',
    smtp_acceptance_unknown: 'Annahme unklar – kein automatischer Neuversand',
    mail_key_unavailable: 'Privater E-Mail-Schlüssel fehlt oder passt nicht',
    smtp_verification_failed: 'Verbindung, Zertifikat oder Anmeldung prüfen',
    verified: 'Verbindung geprüft',
  };
  const states: Record<string, string> = {
    pending: 'Wartend',
    leased: 'Reserviert',
    dispatching: 'Versandversuch läuft',
    accepted: 'Vom SMTP-Server angenommen',
    retry_wait: 'Sicherer Wiederholungsversuch geplant',
    failed: 'Fehlgeschlagen',
    unknown: 'Annahme unklar – kein automatischer Neuversand',
    suppressed: 'Unterdrückt',
    quarantined: 'Nach Wiederherstellung gesperrt',
  };
  async function load() {
    const [result, profile] = await Promise.all([
      api('smtp'),
      api('mail-profile'),
    ]);
    if (!alive) return;
    smtp = result;
    own = profile;
    password = '';
    clearPassword = false;
    advanced = !!result.config.relay;
    saved = configValue();
    onclean();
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
          ? 'Verbindung nicht bestätigt. ' +
            (reasons[result.status] ?? 'Serverkonfiguration prüfen.')
          : message;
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
      smtp = null;
      own = null;
      password = '';
      status = '';
      error = '';
    };
    window.addEventListener('grocyflow:identity-invalid', invalid);
    void load().catch(() => {
      if (alive) error = 'Versandstatus konnte nicht geladen werden.';
    });
    return () => {
      invalid();
      onbusy(false);
      window.removeEventListener('grocyflow:identity-invalid', invalid);
    };
  });
</script>

{#if error}<p class="notice my-3" role="alert">{error}</p>{/if}
{#if status}<p class="notice my-3" role="status">{status}</p>{/if}
{#if smtp}
  <div class="smtp-status" aria-label="Versandstatus">
    {#if active}<CheckCircle2 size={23} />{:else}<CircleAlert size={23} />{/if}
    <div>
      <strong
        >{!smtp.config.host
          ? 'Nicht eingerichtet'
          : active
            ? smtp.control.reason === 'queue_capacity'
              ? 'Rückstau wird abgebaut'
              : 'Versand aktiviert'
            : verified &&
                smtp.control.generationApproved &&
                smtp.control.reason === 'configuration_changed'
              ? 'Versand pausiert'
              : (reasons[smtp.control.reason] ?? 'Versand pausiert')}</strong
      >
      <p class="muted settings-help">
        {dirty
          ? 'Ungespeicherte Änderungen. Erst speichern, dann prüfen.'
          : verified
            ? 'Verbindung geprüft. Persönliche E-Mail-Freigaben bleiben erforderlich.'
            : 'Speichern aktiviert den Versand nicht.'}
      </p>
    </div>
  </div>
  {#if !smtp.keyReady}<p class="notice my-3">
      Der private E-Mail-Schlüssel fehlt oder passt nicht. Dein Administrator
      muss den Schlüssel prüfen. Bestände und Einkauf bleiben verfügbar.
    </p>{/if}
  <fieldset
    disabled={busy || blocked}
    class="min-w-0"
    data-settings-draft
    oninput={() => (status = '')}
  >
    <section class="settings-section">
      <h3>Serverkonfiguration</h3>
      <label
        >SMTP-Server<input
          bind:value={smtp.config.host}
          maxlength="253"
          autocomplete="off"
          placeholder="smtp.example.org"
        /></label
      >
      <div class="grid gap-3 sm:grid-cols-2">
        <label
          >Port<input
            type="number"
            min="1"
            max="65535"
            bind:value={smtp.config.port}
          /></label
        ><label
          >Verschlüsselung<select bind:value={smtp.config.tls_mode}
            ><option value="starttls">STARTTLS</option><option value="implicit"
              >TLS</option
            ></select
          ></label
        >
      </div>
      {#if !smtp.config.relay}<label
          >Benutzername<input
            bind:value={smtp.config.username}
            maxlength="254"
            autocomplete="off"
          /></label
        >{/if}
      <label
        >Passwort / App-Passwort<input
          type="password"
          bind:value={password}
          maxlength="2048"
          autocomplete="new-password"
          placeholder={smtp.config.passwordConfigured
            ? 'Unverändert lassen'
            : 'Passwort eingeben'}
        /></label
      >
      {#if smtp.config.passwordConfigured}<p class="muted settings-help">
          <ShieldCheck size={16} class="inline" /> Passwort gespeichert
        </p>{/if}
      <div class="grid gap-3 sm:grid-cols-2">
        <label
          >Absendername<input
            bind:value={smtp.config.sender_name}
            maxlength="200"
          /></label
        ><label
          >Absenderadresse<input
            type="email"
            bind:value={smtp.config.sender_address}
            maxlength="254"
          /></label
        >
      </div>
      <details bind:open={advanced} class="smtp-advanced">
        <summary>Erweiterte Einstellungen</summary>
        <label class="smtp-check"
          ><input type="checkbox" bind:checked={smtp.config.relay} />SMTP ohne
          Anmeldung</label
        >
        <label class="smtp-check"
          ><input type="checkbox" bind:checked={clearPassword} />Passwort
          entfernen</label
        >
        <p class="muted settings-help">
          Ein leeres Passwortfeld behält das gespeicherte Passwort. Ohne
          Anmeldung nur einen dafür vorgesehenen Server verwenden.
        </p>
      </details>
      {#if smtp.config.relay || clearPassword}<p class="notice my-3">
          {smtp.config.relay
            ? 'SMTP ohne Anmeldung ist ausgewählt. '
            : ''}{clearPassword
            ? 'Das Passwort wird beim Speichern entfernt.'
            : ''}
        </p>{/if}
      <p class="muted settings-help">
        TLS und Zertifikatsprüfung sind immer aktiv. Änderungen pausieren den
        Versand und erfordern eine neue Verbindungsprüfung.
      </p>
      <button
        class="settings-primary"
        disabled={!dirty}
        onclick={() =>
          act(
            'smtp',
            {
              version: smtp!.config.version,
              host: smtp!.config.host,
              port: smtp!.config.port,
              tls_mode: smtp!.config.tls_mode,
              relay: smtp!.config.relay,
              username: smtp!.config.username,
              sender_name: smtp!.config.sender_name,
              sender_address: smtp!.config.sender_address,
              password,
              clearPassword,
            },
            'Gespeichert. Versand bleibt pausiert.',
          )}>Speichern</button
      >
    </section>
    <section class="settings-section">
      <h3>Verbindung und Test</h3>
      <div class="smtp-actions">
        <button
          class="settings-secondary"
          disabled={!canVerify}
          onclick={() =>
            act(
              'smtp-verify',
              {},
              'Verbindung geprüft. Es wurde keine E-Mail versendet.',
            )}>Verbindung prüfen</button
        >
        <button
          class="settings-secondary"
          disabled={dirty ||
            !smtp.keyReady ||
            !own?.confirmed ||
            !smtp.control.generationApproved ||
            !smtp.config.host}
          onclick={() =>
            act(
              'smtp-test',
              { requestId: crypto.randomUUID() },
              'Testmail angefordert. Den Status findest du in der Warteschlange.',
            )}>Testmail senden</button
        >
      </div>
      <p class="muted settings-help">
        Testmails gehen nur an deine freigegebene eigene Profiladresse: <strong
          >{own?.address ?? 'Noch keine Adresse'}</strong
        >. „Vom SMTP-Server angenommen“ bedeutet nicht „zugestellt“.
      </p>
      {#if !own?.confirmed}<button
          class="min-h-12 underline"
          onclick={onnotifications}>Eigene E-Mail-Freigabe öffnen</button
        >{/if}
    </section>
    <section class="settings-section">
      <h3>Regulärer Versand</h3>
      {#if !smtp.control.generationApproved}
        <p class="muted settings-help">
          Nach einer Wiederherstellung bleibt alte Mailarbeit gesperrt. Die
          Reaktivierung gilt nur für neue Ereignisse; alle Personen müssen ihre
          Empfänger erneut freigeben.
        </p>
        <button
          class="settings-secondary"
          disabled={dirty || !verified || !smtp.keyReady}
          onclick={() =>
            act(
              'mail-control',
              { action: 'reactivate', version: smtp!.config.version },
              'Nach Wiederherstellung freigegeben. Versand bleibt pausiert.',
            )}>Nach Wiederherstellung reaktivieren</button
        >
      {:else if active}<button
          class="settings-secondary"
          disabled={dirty}
          onclick={() =>
            act(
              'mail-control',
              { action: 'pause', version: smtp!.config.version },
              'Versand pausiert.',
            )}>Versand pausieren</button
        >
      {:else}<button
          class="settings-primary"
          disabled={dirty || !verified || !smtp.keyReady}
          onclick={() =>
            act(
              'mail-control',
              { action: 'enable', version: smtp!.config.version },
              'Versand aktiviert. Persönliche Freigaben bleiben erforderlich.',
            )}>Versand aktivieren</button
        >
        {#if !verified}<p class="muted settings-help">
            Bitte zuerst die gespeicherte Verbindung prüfen.
          </p>{/if}
      {/if}
    </section>
  </fieldset>
  <details class="smtp-diagnostics">
    <summary>Warteschlange und Versandhinweise</summary>
    <dl>
      {#each smtp.counts as count (count.state)}<div class="smtp-count">
          <dt>{states[count.state] ?? count.state}</dt>
          <dd>{count.count}</dd>
        </div>{:else}<p class="muted settings-help">
          Keine ausstehenden Nachrichten.
        </p>{/each}
    </dl>
    {#if smtp.errors.length}<h3 class="font-semibold mt-4">Versandhinweise</h3>
      <ul>
        {#each smtp.errors as item (item.code)}<li class="py-2">
            {reasons[item.code] ?? 'Freigabe oder Versandstatus geändert'} · {item.count}
          </li>{/each}
      </ul>{/if}
  </details>
  <button
    class="settings-secondary mt-4"
    disabled={busy || blocked || dirty}
    onclick={() =>
      load().catch(() => {
        if (alive) error = 'Status derzeit nicht verfügbar.';
      })}>Versandstatus aktualisieren</button
  >
{:else if !error}<p class="muted" role="status">
    Versandstatus wird geladen…
  </p>{/if}

<style>
  .smtp-status {
    display: flex;
    gap: 0.85rem;
    padding: 1rem;
    margin-bottom: 1.75rem;
    border-radius: 1rem;
    background: #23996512;
  }
  .smtp-status :global(svg) {
    flex-shrink: 0;
    color: #239965;
  }
  .smtp-actions {
    display: flex;
    gap: 0.75rem;
    flex-wrap: wrap;
  }
  .smtp-advanced,
  .smtp-diagnostics {
    border-top: 1px solid #81978c40;
    padding: 0.5rem 0;
  }
  summary {
    display: flex;
    align-items: center;
    font-weight: 600;
    cursor: pointer;
    padding: 0.4rem 0;
  }
  summary::before {
    content: '›';
    margin-right: 0.6rem;
    font-size: 1.4rem;
  }
  details[open] > summary::before {
    transform: rotate(90deg);
  }
  :global(.settings-content) .smtp-check {
    display: flex;
    align-items: center;
    gap: 0.7rem;
    min-height: 48px;
    margin: 0;
  }
  .smtp-check input {
    width: 20px;
    min-height: 20px;
    height: 20px;
    padding: 0;
    margin: 0;
    accent-color: #208658;
  }
  .smtp-count {
    display: flex;
    gap: 1rem;
    justify-content: space-between;
    border-bottom: 1px solid #81978c30;
    padding: 0.7rem 0;
  }
  .smtp-count dd {
    flex-shrink: 0;
    font-variant-numeric: tabular-nums;
  }
  @media (max-width: 500px) {
    .smtp-actions button {
      width: 100%;
    }
  }
</style>
