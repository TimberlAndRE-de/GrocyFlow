<script lang="ts">
  import './layout.css';
  import { onMount } from 'svelte';
  import {
    configureIdentity,
    watchIdentity,
    privateKey,
  } from '#lib/identity-client.js';
  let { children, data } = $props();
  onMount(() => {
    configureIdentity(data.identity);
    const stop = watchIdentity();
    const setting =
      import.meta.env.MODE === 'rc3-reference'
        ? localStorage.getItem('grocyflow-theme')
        : data.identity
          ? localStorage.getItem(privateKey('theme'))
          : null;
    document.documentElement.classList.toggle(
      'dark',
      setting
        ? setting === 'dark'
        : matchMedia('(prefers-color-scheme: dark)').matches,
    );
    return stop;
  });
</script>

<svelte:head
  ><title>GrocyFlow · Dein Vorrat im Blick</title><meta
    name="description"
    content="Dein Vorrat: Bestand, Einlagern, Verbrauchen und gemeinsam einkaufen."
  /></svelte:head
>
{@render children()}
