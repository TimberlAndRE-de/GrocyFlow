<script lang="ts">
  import Button from '#lib/components/ui/button/button.svelte';
  import { Leaf, LockKeyhole } from '@lucide/svelte';
  let { form } = $props();
</script>

<main
  class="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6 py-12"
>
  <div class="mb-8 flex items-center gap-3 text-3xl font-bold">
    <Leaf class="text-emerald-600" size={36} />GrocyFlow
  </div>
  <section class="surface p-7">
    <LockKeyhole size={28} class="mb-4 text-emerald-600" />
    <h1 class="text-2xl font-bold">Willkommen zu Hause.</h1>
    <p class="muted mt-2 mb-7">
      Melde dich mit eurem gemeinsamen Zugangspasswort an.
    </p>
    <form method="POST" class="grid gap-5">
      <label
        >Passwort<input
          type="password"
          name="password"
          autocomplete="current-password"
          maxlength="1024"
          required
        /></label
      >{#if form?.message}<p role="alert" class="notice error">
          {form.message}
        </p>{/if}<Button type="submit">Anmelden</Button>
    </form>
    <p class="muted mt-5 text-sm">
      Du bleibst 30 Tage angemeldet. Auf gemeinsam genutzten Geräten bitte
      abmelden.
    </p>
  </section>
</main>
