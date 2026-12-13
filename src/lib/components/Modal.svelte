<script lang="ts">
  import { Dialog } from 'bits-ui';
  import type { Snippet } from 'svelte';
  import { X } from '@lucide/svelte';
  let {
    open = $bindable(false),
    title,
    children,
    busy = false,
    restoreFocus,
  }: {
    open: boolean;
    title: string;
    children: Snippet;
    busy?: boolean;
    restoreFocus?: () => void;
  } = $props();
</script>

<Dialog.Root bind:open>
  <Dialog.Portal>
    <Dialog.Overlay class="fixed inset-0 z-30 bg-black/55 backdrop-blur-sm" />
    <Dialog.Content
      class="modal"
      onCloseAutoFocus={(event) => {
        if (restoreFocus) {
          event.preventDefault();
          restoreFocus();
        }
      }}
      onEscapeKeydown={(event) => {
        if (busy) event.preventDefault();
      }}
      onInteractOutside={(event) => {
        if (busy) event.preventDefault();
      }}
    >
      <div class="mb-5 flex items-center justify-between gap-3">
        <Dialog.Title class="text-xl font-bold">{title}</Dialog.Title
        ><Dialog.Close
          disabled={busy}
          class="icon-button"
          aria-label="Schließen"><X size={22} /></Dialog.Close
        >
      </div>
      <Dialog.Description class="sr-only"
        >{title} für deinen Bestand</Dialog.Description
      >
      {@render children()}
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
