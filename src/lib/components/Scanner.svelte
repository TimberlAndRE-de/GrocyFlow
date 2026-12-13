<script lang="ts">
  import { onMount } from 'svelte';
  import type { IScannerControls } from '@zxing/browser';
  import Button from './ui/button/button.svelte';
  let { onscan }: { onscan: (barcode: string) => void } = $props();
  let video: HTMLVideoElement;
  let controls: IScannerControls | undefined;
  let stopped = false;
  let manual = $state('');
  let message = $state('Kamera wird gestartet …');
  function stop() {
    stopped = true;
    controls?.stop();
    const stream = video?.srcObject;
    if (stream instanceof MediaStream)
      stream.getTracks().forEach((t) => t.stop());
  }
  function accept(code: string) {
    if (stopped || !code.trim()) return;
    stop();
    onscan(code.trim());
  }
  onMount(() => {
    import('@zxing/browser')
      .then(({ BrowserMultiFormatReader }) => {
        if (stopped) return;
        const reader = new BrowserMultiFormatReader();
        return reader
          .decodeFromConstraints(
            { video: { facingMode: { ideal: 'environment' } }, audio: false },
            video,
            (result, _error, scanner) => {
              if (result && !stopped) {
                controls = scanner;
                accept(result.getText());
              }
            },
          )
          .then((c) => {
            controls = c;
            if (stopped) c.stop();
            else message = 'Barcode in den Kamerabereich halten.';
          });
      })
      .catch(() => {
        message = 'Kamera nicht verfügbar. Barcode bitte eingeben.';
      });
    return stop;
  });
</script>

<video
  bind:this={video}
  class="aspect-[4/3] w-full rounded-xl bg-black object-cover"
  autoplay
  muted
  playsinline
  aria-label="Barcode-Kamera"
></video>
<p class="my-3 text-sm">{message}</p>
<form
  onsubmit={(e) => {
    e.preventDefault();
    accept(manual);
  }}
  class="grid gap-3"
>
  <label
    >Barcode manuell eingeben<input
      bind:value={manual}
      maxlength="128"
      autocomplete="off"
      inputmode="numeric"
      required
    /></label
  >
  <Button type="submit">Barcode verwenden</Button>
</form>
