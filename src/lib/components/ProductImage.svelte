<script lang="ts">
  import { Package } from '@lucide/svelte';
  let {
    hash,
    name,
    large = false,
  }: { hash: string | null; name: string; large?: boolean } = $props();
  let failedHash = $state<string | null>(null);
</script>

<div
  class="flex h-16 w-16 shrink-0 items-center justify-center"
  class:!h-28={large}
  class:!w-28={large}
>
  {#if hash && failedHash !== hash}<img
      class="h-full w-full rounded-lg object-contain"
      src={`/api/images/${hash}`}
      alt={name}
      onerror={() => (failedHash = hash)}
    />{:else}<Package size={48} aria-label="Kein Produktbild" />{/if}
</div>
