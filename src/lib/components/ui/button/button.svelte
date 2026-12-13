<!-- Adapted from shadcn-svelte Button (MIT); see THIRD_PARTY_NOTICES.md. -->
<script lang="ts" module>
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';
  import { tv, type VariantProps } from 'tailwind-variants';
  export const buttonVariants = tv({
    base: 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2 font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500 disabled:pointer-events-none disabled:opacity-50',
    variants: {
      variant: {
        default: 'bg-emerald-700 text-white hover:bg-emerald-800',
        outline: 'border border-current/20 bg-transparent hover:bg-current/10',
        destructive: 'bg-red-700 text-white hover:bg-red-800',
      },
    },
    defaultVariants: { variant: 'default' },
  });
  export type ButtonProps = HTMLButtonAttributes &
    VariantProps<typeof buttonVariants> & { ref?: HTMLButtonElement | null };
</script>

<script lang="ts">
  let {
    class: className,
    variant,
    type = 'button',
    ref = $bindable(null),
    disabled,
    children,
    ...rest
  }: ButtonProps = $props();
</script>

<button
  bind:this={ref}
  data-slot="button"
  {type}
  {disabled}
  class={cn(buttonVariants({ variant }), className)}
  {...rest}>{@render children?.()}</button
>
