<script lang="ts">
  import {
    Package,
    Toilet,
    Layers,
    Trash,
    Refrigerator,
    CookingPot,
    Droplets,
    WashingMachine,
    Shirt,
    SprayCan,
    BrushCleaning,
    Eraser,
    ShieldCheck,
    SoapDispenserDroplet,
    ShowerHead,
    Toothbrush,
    Wind,
    Hand,
    Sun,
    Circle,
    Baby,
    Scissors,
    Cat,
    Dog,
    Bird,
    Candy,
    Cookie,
    Croissant,
    Wheat,
  } from '@lucide/svelte';
  const lucide: Record<string, typeof Package> = {
    toilet: Toilet,
    layers: Layers,
    trash: Trash,
    refrigerator: Refrigerator,
    'cooking-pot': CookingPot,
    droplets: Droplets,
    'washing-machine': WashingMachine,
    shirt: Shirt,
    'spray-can': SprayCan,
    'brush-cleaning': BrushCleaning,
    eraser: Eraser,
    'shield-check': ShieldCheck,
    'soap-dispenser-droplet': SoapDispenserDroplet,
    'shower-head': ShowerHead,
    toothbrush: Toothbrush,
    wind: Wind,
    hand: Hand,
    sun: Sun,
    circle: Circle,
    baby: Baby,
    scissors: Scissors,
    cat: Cat,
    dog: Dog,
    bird: Bird,
    candy: Candy,
    cookie: Cookie,
    croissant: Croissant,
    wheat: Wheat,
  };
  let { icon = 'fallback', size = 48 }: { icon?: string; size?: number } =
    $props();
  const safe = $derived(
    /^(?:ingredients|beverages|dishes|utensils)-[a-z0-9_]+$/.test(icon),
  );
  const LocalIcon = $derived(lucide[icon.replace(/^lucide:/, '')] ?? Package);
</script>

{#if safe}<span
    aria-hidden="true"
    class="inline-block shrink-0 bg-current"
    style:width={`${size}px`}
    style:height={`${size}px`}
    style:mask-image={`url('/icons/food/${icon}.svg')`}
    style:mask-size="contain"
    style:mask-repeat="no-repeat"
    style:mask-position="center"
  ></span>{:else}<LocalIcon {size} aria-hidden="true" class="shrink-0" />{/if}
