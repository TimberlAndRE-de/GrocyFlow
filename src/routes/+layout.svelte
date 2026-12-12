<script lang="ts">
  import './layout.css';
  import { onMount } from 'svelte';
  let { children } = $props();
  onMount(() => {
    const setting = localStorage.getItem('grocyflow-theme');
    document.documentElement.classList.toggle(
      'dark',
      setting
        ? setting === 'dark'
        : matchMedia('(prefers-color-scheme: dark)').matches,
    );
  });
</script>

<svelte:head
  ><title>GrocyFlow · Dein Vorrat im Blick</title><meta
    name="description"
    content="Dein Grocy-Vorrat: Bestand, Einlagern und Verbrauchen."
  /></svelte:head
>
{@render children()}
