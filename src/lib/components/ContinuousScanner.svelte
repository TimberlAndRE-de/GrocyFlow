<script lang="ts">
  import { onMount } from 'svelte';
  import { ScanGate } from '#lib/scan-gate.js';
  import {
    CircleCheck,
    CircleHelp,
    CircleAlert,
    ScanLine,
  } from '@lucide/svelte';
  import type { ScanFeedbackKind } from '#lib/scanner-feedback.js';
  let {
    accepting,
    onscan,
    feedback = null,
  }: {
    accepting: boolean;
    onscan: (code: string) => void;
    feedback?: { kind: ScanFeedbackKind; text: string } | null;
  } = $props();
  let video: HTMLVideoElement;
  let manual = $state('');
  let message = $state('Kamera wird gestartet …');
  const gate = new ScanGate();
  onMount(() => {
    const startup = performance.now();
    let stopped = false,
      stream: MediaStream | undefined,
      timer: ReturnType<typeof setInterval> | undefined;
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (stopped) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        video.srcObject = stream;
        await video.play();
        const { BrowserMultiFormatReader } = await import('@zxing/browser');
        const { BarcodeFormat, DecodeHintType } =
          await import('@zxing/library');
        // Prefer EAN-13, including its leading zero. ZXing otherwise collapses
        // those codes to UPC-A, changing the exact local/OFF lookup key.
        const formats = Object.values(BarcodeFormat).filter(
          (v): v is typeof BarcodeFormat.EAN_13 =>
            typeof v === 'number' && v !== BarcodeFormat.UPC_A,
        );
        const reader = new BrowserMultiFormatReader(
            new Map([[DecodeHintType.POSSIBLE_FORMATS, formats]]),
          ),
          canvas = document.createElement('canvas'),
          context = canvas.getContext('2d')!;
        canvas.width = 640;
        canvas.height = 320;
        message = 'Barcode im mittleren Bereich erfassen';
        performance.measure('grocyflow:scanner-startup', {
          start: startup,
          end: performance.now(),
        });
        timer = setInterval(() => {
          if (stopped || video.readyState < 2) return;
          const w = video.videoWidth,
            h = video.videoHeight;
          context.drawImage(
            video,
            w * 0.15,
            h * 0.3,
            w * 0.7,
            h * 0.4,
            0,
            0,
            640,
            320,
          );
          let code: string | null = null;
          try {
            code = reader.decodeFromCanvas(canvas).getText();
          } catch {
            /* No code is an absence observation. */
          }
          if (gate.observe(code, performance.now(), accepting) && code)
            onscan(code);
        }, 100);
      } catch {
        message = 'Kamera nicht verfügbar. Barcode kann eingegeben werden.';
      }
    })();
    return () => {
      stopped = true;
      if (timer) clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  });
</script>

<div
  class="surface border-4 p-3"
  data-feedback={feedback?.kind ?? 'idle'}
  class:!border-emerald-600={feedback?.kind === 'success' ||
    feedback?.kind === 'detected'}
  class:!border-amber-500={feedback?.kind === 'unknown'}
  class:!border-red-600={feedback?.kind === 'error'}
>
  <video
    bind:this={video}
    autoplay
    muted
    playsinline
    aria-label="Fortlaufender Barcode-Scanner"
    class="aspect-video w-full rounded-lg bg-black"
  ></video>
  <div
    class="mt-2 flex min-h-12 items-center gap-2 font-semibold"
    role="status"
    aria-live="polite"
    aria-atomic="true"
    data-testid="scan-feedback"
  >
    {#if feedback?.kind === 'success' || feedback?.kind === 'detected'}<CircleCheck
        aria-hidden="true"
      />{:else if feedback?.kind === 'unknown'}<CircleHelp
        aria-hidden="true"
      />{:else if feedback?.kind === 'error'}<CircleAlert
        aria-hidden="true"
      />{:else}<ScanLine aria-hidden="true" />{/if}
    <span
      >{feedback?.text ??
        (accepting
          ? 'Bereit für den nächsten Barcode.'
          : 'Verarbeitung pausiert – keine weitere Erfassung.')}</span
    >
  </div>
  <p class="muted mt-2">
    {accepting ? message : 'Verarbeitung pausiert – Kamera bleibt aktiv.'}
  </p>
  <form
    onsubmit={(e) => {
      e.preventDefault();
      if (accepting && manual.trim()) {
        onscan(manual.trim());
        manual = '';
      }
    }}
  >
    <label
      >Barcode eingeben<input
        bind:value={manual}
        inputmode="numeric"
        autocomplete="off"
      /></label
    ><button
      class="mt-2 min-h-12 rounded-lg border px-4"
      disabled={!accepting || !manual.trim()}>Erfassen</button
    >
  </form>
</div>
