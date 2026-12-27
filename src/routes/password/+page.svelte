<script lang="ts">
  let { data, form } = $props();
</script>

<main
  class="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6 py-12"
>
  <section class="surface p-7">
    <h1 class="text-2xl font-bold">Passwort ändern</h1>
    <p class="muted mt-2 mb-7">
      Wähle mindestens 12 Zeichen. Danach bitte neu anmelden.
    </p>
    <form method="POST" class="grid gap-5">
      <input type="hidden" name="csrf" value={data.csrf} />
      <label
        >Aktuelles Passwort<input
          name="current"
          type="password"
          autocomplete="current-password"
          required
          maxlength="1024"
        /></label
      >
      <label
        >Neues Passwort<input
          name="next"
          type="password"
          autocomplete="new-password"
          required
          minlength="12"
          maxlength="1024"
        /></label
      >
      <label
        >Neues Passwort wiederholen<input
          name="confirm"
          type="password"
          autocomplete="new-password"
          required
          minlength="12"
          maxlength="1024"
        /></label
      >
      {#if form?.message}<p role="alert" class="notice error">
          {form.message}
        </p>{/if}<button class="primary" type="submit"
        >Passwort speichern</button
      >
    </form>
    <form method="POST" action="/logout" class="mt-5">
      <input type="hidden" name="csrf" value={data.csrf} /><button type="submit"
        >Abmelden</button
      >
    </form>
  </section>
</main>
