<script lang="ts">
  import StandaloneApp from '#lib/components/StandaloneApp.svelte';
  import RC3Reference from '#lib/components/RC3Reference.svelte';
  let { data } = $props();
</script>

{#if import.meta.env.MODE === 'rc3-reference'}<RC3Reference
    data={data as Awaited<
      ReturnType<typeof import('#lib/server/reference/page.js').load>
    >}
  />{:else}<StandaloneApp
    data={data as Awaited<
      ReturnType<typeof import('#lib/server/standalone.js').initialView>
    > & {
      loadError: string;
      identity: import('#lib/identity-client.js').ClientIdentity | null;
    }}
  />{/if}
