<script lang="ts">
  import { Dialog } from 'bits-ui';
  import type { Snippet } from 'svelte';
  import { onMount } from 'svelte';
  import {
    ArrowLeft,
    X,
    ChevronRight,
    UserRound,
    SlidersHorizontal,
    Bell,
    MonitorSmartphone,
    History,
    ShoppingCart,
    Users,
    Package,
    Tags,
    ListFilter,
    Mail,
    DatabaseBackup,
    Info,
    LogOut,
  } from '@lucide/svelte';
  let {
    section,
    role,
    displayName,
    version,
    csrf,
    busy,
    onselect,
    onback,
    onclose,
    onlogout,
    ondraft,
    restoreFocus,
    children,
  }: {
    section: string;
    role: string;
    displayName: string;
    version: string;
    csrf: string;
    busy: boolean;
    onselect: (key: string) => void;
    onback: () => void;
    onclose: () => void;
    onlogout: (e: SubmitEvent) => void;
    ondraft: () => void;
    restoreFocus: () => void;
    children: Snippet;
  } = $props();
  let viewportHeight = $state(0),
    viewportTop = $state(0);
  onMount(() => {
    const update = () => {
      viewportHeight = window.visualViewport?.height ?? window.innerHeight;
      viewportTop = window.visualViewport?.offsetTop ?? 0;
    };
    update();
    window.visualViewport?.addEventListener('resize', update);
    window.visualViewport?.addEventListener('scroll', update);
    return () => {
      window.visualViewport?.removeEventListener('resize', update);
      window.visualViewport?.removeEventListener('scroll', update);
    };
  });
  const groups = $derived([
    {
      title: 'Mein Konto',
      items: [
        { key: 'profile', title: 'Mein Profil', icon: UserRound },
        {
          key: 'personal',
          title: 'Persönliche Einstellungen',
          icon: SlidersHorizontal,
        },
        { key: 'notifications', title: 'Benachrichtigungen', icon: Bell },
        { key: 'sessions', title: 'Meine Sitzungen', icon: MonitorSmartphone },
      ],
    },
    {
      title: 'Haushalt',
      items: [
        { key: 'activity', title: 'Aktivitätshistorie', icon: History },
        { key: 'shopping', title: 'Einkauf', icon: ShoppingCart },
      ],
    },
    {
      title: 'Verwaltung',
      items: [
        ...(role === 'admin'
          ? [{ key: 'users', title: 'Benutzerverwaltung', icon: Users }]
          : []),
        { key: 'manual', title: 'Produkt ohne Barcode anlegen', icon: Package },
        { key: 'types', title: 'Produktarten', icon: Package },
        { key: 'categories', title: 'Kategorien', icon: Tags },
        { key: 'rules', title: 'Zuordnungsregeln', icon: ListFilter },
      ],
    },
    {
      title: 'System',
      items: [
        ...(role === 'admin'
          ? [
              { key: 'smtp', title: 'E-Mail-Versand (SMTP)', icon: Mail },
              { key: 'backup', title: 'Datensicherung', icon: DatabaseBackup },
            ]
          : []),
        { key: 'about', title: 'Über GrocyFlow', icon: Info },
      ],
    },
  ]);
  const title = $derived(
    groups.flatMap((g) => g.items).find((i) => i.key === section)?.title ??
      'Einstellungen',
  );
  const initials = $derived(
    displayName
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((s) => [...s][0])
      .slice(0, 2)
      .join('')
      .toLocaleUpperCase('de') || '?',
  );
</script>

<Dialog.Root
  open={true}
  onOpenChange={(v) => {
    if (!v) onclose();
  }}
>
  <Dialog.Portal>
    <Dialog.Overlay class="settings-overlay" />
    <Dialog.Content
      class="settings-view"
      style={`--settings-height:${viewportHeight ? `${viewportHeight}px` : '100dvh'};--settings-top:${viewportTop}px`}
      onEscapeKeydown={(e) => {
        e.preventDefault();
        if (!busy) onclose();
      }}
      onInteractOutside={(e) => e.preventDefault()}
      onCloseAutoFocus={(e) => {
        e.preventDefault();
        restoreFocus();
      }}
    >
      <header class="settings-header">
        <button
          class="icon-button"
          aria-label={section ? 'Zurück zu Einstellungen' : 'Zurück zur App'}
          disabled={busy}
          onclick={onback}><ArrowLeft size={22} /></button
        >
        <Dialog.Title class="settings-title" tabindex={-1}>{title}</Dialog.Title
        >
        <button
          class="icon-button"
          aria-label="Schließen"
          disabled={busy}
          onclick={onclose}><X size={22} /></button
        >
      </header>
      <Dialog.Description class="sr-only"
        >Dein Konto und die Einstellungen für deinen Haushalt.</Dialog.Description
      >
      <div class="settings-layout" class:has-page={!!section}>
        <nav class="settings-navigation" aria-label="Einstellungsbereiche">
          <button
            class="settings-person"
            onclick={() => onselect('profile')}
            disabled={busy}
            aria-label={`Profil von ${displayName}`}
          >
            <span class="settings-avatar" aria-hidden="true">{initials}</span>
            <span class="settings-person-name"
              ><strong>{displayName}</strong><span class="muted"
                >{role === 'admin' ? 'Administrator' : 'Benutzer'}</span
              ></span
            >
            <ChevronRight size={20} />
          </button>
          {#each groups.filter((g) => g.items.length) as group (group.title)}
            <section class="settings-group" aria-label={group.title}>
              <h2>{group.title}</h2>
              {#each group.items as item (item.key)}
                <button
                  class="settings-link"
                  class:selected={section === item.key}
                  aria-current={section === item.key ? 'page' : undefined}
                  disabled={busy}
                  onclick={() => onselect(item.key)}
                >
                  <item.icon size={21} aria-hidden="true" /><span
                    >{item.title}</span
                  ><ChevronRight size={18} aria-hidden="true" />
                </button>
              {/each}
            </section>
          {/each}
          <form
            method="POST"
            action="/logout"
            class="settings-logout"
            onsubmit={onlogout}
          >
            <input type="hidden" name="csrf" value={csrf} />
            <button disabled={busy} class="settings-link destructive"
              ><LogOut size={21} /><span>Abmelden</span></button
            >
          </form>
          <p class="settings-version muted">GrocyFlow {version}</p>
        </nav>
        <div
          class="settings-content"
          data-settings-page={section}
          oninputcapture={(e) => {
            if (
              (e.target as HTMLElement).closest('form, [data-settings-draft]')
            )
              ondraft();
          }}
        >
          {#if section}{@render children()}{:else}<div class="settings-welcome">
              <SlidersHorizontal size={34} aria-hidden="true" />
              <h2>Dein GrocyFlow</h2>
              <p class="muted">
                Alles für dein Konto und deinen Haushalt an einem Ort.
              </p>
            </div>{/if}
        </div>
      </div>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>

<style>
  :global(.settings-overlay) {
    position: fixed;
    inset: 0;
    z-index: 30;
    background: #0008;
    backdrop-filter: blur(5px);
  }
  :global(.settings-view) {
    position: fixed;
    z-index: 40;
    inset: 0;
    background: #f3f7f5;
    color: #172c25;
    display: flex;
    flex-direction: column;
    min-width: 0;
    overflow: hidden;
    padding: env(safe-area-inset-top) env(safe-area-inset-right)
      env(safe-area-inset-bottom) env(safe-area-inset-left);
  }
  :global(.dark .settings-view) {
    background: #111b17;
    color: #e6f0eb;
  }
  :global(.settings-header) {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.6rem;
    padding: 0.6rem 0.75rem;
    border-bottom: 1px solid #81978c40;
    background: #fff;
  }
  :global(.dark .settings-header) {
    background: #1b2b23;
  }
  :global(.settings-title) {
    flex: 1;
    min-width: 0;
    margin: 0;
    font-size: 1.13rem;
    font-weight: 700;
    overflow-wrap: anywhere;
  }
  .settings-layout {
    min-height: 0;
    flex: 1;
    overflow: auto;
    overscroll-behavior: contain;
    scrollbar-gutter: stable;
  }
  .settings-navigation {
    padding: 1rem;
    min-width: 0;
  }
  .settings-person {
    display: flex;
    align-items: center;
    gap: 0.85rem;
    width: 100%;
    min-height: 76px;
    text-align: left;
    padding: 0.75rem;
    margin-bottom: 0.9rem;
    border-radius: 1rem;
    background: #23996512;
  }
  .settings-avatar {
    display: grid;
    place-items: center;
    flex-shrink: 0;
    width: 46px;
    height: 46px;
    border-radius: 50%;
    background: #239965;
    color: white;
    font-weight: 650;
  }
  .settings-person-name {
    min-width: 0;
    flex: 1;
  }
  .settings-person-name strong,
  .settings-person-name span {
    display: block;
    overflow-wrap: anywhere;
  }
  .settings-person-name span {
    font-size: 0.82rem;
    margin-top: 0.15rem;
  }
  .settings-group {
    margin: 0 0 1.15rem;
  }
  .settings-group h2 {
    font-size: 0.76rem;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: #526b5e;
    font-weight: 650;
    margin: 0 0 0.4rem 0.7rem;
  }
  :global(.dark) .settings-group h2 {
    color: #afc8b9;
  }
  .settings-link {
    display: flex;
    gap: 0.8rem;
    align-items: center;
    width: 100%;
    min-height: 52px;
    border-radius: 0.65rem;
    padding: 0.65rem 0.75rem;
    text-align: left;
  }
  .settings-link span {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .settings-link :global(svg) {
    flex-shrink: 0;
  }
  .settings-link:hover,
  .settings-link.selected {
    background: #23996518;
  }
  .settings-link.selected {
    color: #187e50;
    font-weight: 650;
  }
  :global(.dark) .settings-link.selected {
    color: #7cdbab;
  }
  .settings-logout {
    border-top: 1px solid #81978c40;
    padding-top: 0.6rem;
  }
  .destructive {
    color: #ba3748;
  }
  :global(.dark) .destructive {
    color: #ff9da7;
  }
  .settings-version {
    padding: 0.75rem;
    font-size: 0.78rem;
  }
  .settings-content {
    display: none;
    min-width: 0;
    padding: 1.25rem 1rem 2rem;
    overflow-wrap: anywhere;
  }
  .has-page .settings-content {
    display: block;
  }
  .has-page .settings-navigation {
    display: none;
  }
  :global(.settings-content input),
  :global(.settings-content select) {
    max-width: 100%;
    box-sizing: border-box;
  }
  :global(.settings-content label) {
    display: block;
    margin-bottom: 0.8rem;
  }
  :global(.settings-content button),
  :global(.settings-content summary),
  :global(.settings-content a) {
    min-height: 44px;
  }
  :global(.settings-content button:focus-visible),
  .settings-link:focus-visible,
  .settings-person:focus-visible {
    outline: 2px solid #239965;
    outline-offset: 3px;
  }
  :global(.settings-primary) {
    background: #208658;
    border: 1px solid #208658;
    color: white;
    min-height: 48px;
    border-radius: 0.75rem;
    padding: 0.65rem 1.1rem;
    font-weight: 650;
  }
  :global(.settings-secondary) {
    border: 1px solid #81978c80;
    border-radius: 0.75rem;
    min-height: 48px;
    padding: 0.65rem 1rem;
  }
  :global(.settings-content button:disabled) {
    opacity: 0.5;
    cursor: not-allowed;
  }
  :global(.settings-content .settings-section) {
    margin: 0 0 1.75rem;
  }
  :global(.settings-content .settings-section h3) {
    font-size: 0.88rem;
    font-weight: 700;
    margin: 0 0 0.85rem;
  }
  :global(.settings-content .settings-help) {
    font-size: 0.86rem;
    line-height: 1.55;
    margin: 0.6rem 0;
  }
  .settings-welcome {
    text-align: center;
    margin: 6rem auto;
    max-width: 26rem;
  }
  .settings-welcome :global(svg) {
    margin: auto auto 1rem;
    color: #239965;
  }
  .settings-welcome h2 {
    font-weight: 700;
    font-size: 1.5rem;
    margin-bottom: 0.75rem;
  }
  @media (min-width: 900px) {
    :global(.settings-view) {
      inset: max(2vh, env(safe-area-inset-top))
        max(2vw, env(safe-area-inset-right));
      width: min(1100px, 96vw);
      max-height: 96dvh;
      margin: auto;
      border: 1px solid #81978c50;
      border-radius: 1.4rem;
      box-shadow: 0 24px 80px #0005;
    }
    .settings-layout {
      display: grid;
      grid-template-columns: 290px minmax(0, 1fr);
      align-items: stretch;
      overflow: hidden;
    }
    .has-page .settings-navigation {
      display: block;
    }
    .settings-navigation {
      border-right: 1px solid #81978c40;
      overflow-y: auto;
      min-height: 0;
      overscroll-behavior: contain;
    }
    .settings-content {
      display: block;
      overflow-y: auto;
      min-height: 0;
      overscroll-behavior: contain;
      padding: 1.75rem 2rem 2.5rem;
      max-width: 760px;
    }
  }
  @media (prefers-reduced-motion: no-preference) {
    .settings-link {
      transition: background 120ms ease;
    }
  }
  @media (max-width: 899px) {
    :global(.settings-view) {
      top: var(--settings-top, 0px);
      bottom: auto;
      height: var(--settings-height, 100dvh);
    }
  }
</style>
