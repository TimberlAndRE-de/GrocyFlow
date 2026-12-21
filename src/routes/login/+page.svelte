<script lang="ts">
  import Button from '#lib/components/ui/button/button.svelte';
  import { Leaf, LockKeyhole } from '@lucide/svelte';
  let { form, data } = $props();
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
      Melde dich mit deinem persönlichen Benutzerkonto an.
    </p>
    <form method="POST" class="grid gap-5">
      <input type="hidden" name="csrf" value={data.loginCsrf} />
      {#if import.meta.env.MODE !== 'rc3-reference'}<label
          >Benutzername<input
            name="username"
            autocomplete="username"
            required
            maxlength="64"
            autocapitalize="none"
            spellcheck="false"
          /></label
        >{/if}
      <label
        >Passwort<input
          type="password"
          name="password"
          autocomplete="current-password"
          maxlength="1024"
          required
        /></label
      ><label class="flex items-center gap-3"
        ><input type="checkbox" name="remember" />Angemeldet bleiben (30 Tage)</label
      >{#if form?.message}<p role="alert" class="notice error">
          {form.message}
        </p>{/if}<Button type="submit">Anmelden</Button>
    </form>
    <p class="muted mt-5 text-sm">
      Ohne „Angemeldet bleiben“ gilt deine Sitzung höchstens zwölf Stunden. Auf
      gemeinsam genutzten Geräten bitte abmelden.
    </p>
  </section>
</main>
