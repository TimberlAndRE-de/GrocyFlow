<script lang="ts">
  import { Package } from '@lucide/svelte';
  let { hash, name }: { hash: string | null; name: string } = $props();
  let failedHash = $state<string | null>(null);
</script>

<div class="flex h-16 w-16 shrink-0 items-center justify-center">
  {#if hash && failedHash !== hash}<img
      class="h-full w-full rounded-lg object-contain"
      src={`/api/images/${hash}`}
      alt={name}
      onerror={() => (failedHash = hash)}
    />{:else}<Package size={48} aria-label="Kein Produktbild" />{/if}
</div>
