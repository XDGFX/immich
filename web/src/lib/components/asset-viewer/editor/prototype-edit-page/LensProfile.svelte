<script lang="ts">
  // PROTOTYPE, throwaway (XDGFX/immich#26): Lightroom's Lens Corrections > Profile, with each lens
  // in the Model menu drawn small, all at one scale, so the menu reads at a glance. Picking a lens
  // only changes what the prototype draws; nothing is corrected.
  import { onMount } from 'svelte';
  import LensIcon from './LensIcon.svelte';
  import SegControl from './SegControl.svelte';
  import StudioIcon from './StudioIcon.svelte';
  import { LENSES, bounds, type Lens } from './lens-icons.ts';
  import { lensUi, setLensUi } from './lens-ui.svelte.ts';

  let { lens, matched }: { lens: Lens; matched: boolean } = $props();

  const SCALE = 0.3;
  let tab = $state<'profile' | 'manual'>('profile');
  let dir = $state(1);
  let enabled = $state(true);
  let open = $state(false);
  let menu = $state<HTMLElement>();

  const makes = [...new Set(LENSES.map((l) => l.maker))];
  const inMake = $derived(LENSES.filter((l) => l.maker === lens.maker));
  // One icon column wide enough for the longest lens in the menu, mounts aligned on the left.
  const col = $derived(Math.ceil(Math.max(...inMake.map((l) => bounds(l).x1 - bounds(l).x0)) * SCALE) + 2);
  const profiles = $derived(
    lens.mount === 'Micro Four Thirds'
      ? ['Built-in (from the raw)', `Adobe (${lens.maker} ${lens.short})`]
      : [`Adobe (${lens.maker} ${lens.short})`, `Lensfun (${lens.short})`],
  );
  let profile = $state(0);

  function pick(l: Lens) {
    setLensUi({ lens: l.id });
    open = false;
    profile = 0;
  }

  onMount(() => {
    const close = (e: PointerEvent) => {
      if (open && menu && !menu.contains(e.target as Node)) open = false;
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  });
</script>

<div class="lens-profile">
  <SegControl
    size="sm"
    label="Lens corrections"
    value={tab}
    onchange={(v) => {
      dir = v === 'manual' ? 1 : -1;
      tab = v;
    }}
    options={[
      { value: 'profile', label: 'Profile' },
      { value: 'manual', label: 'Manual' },
    ]}
  />

  {#key tab}
    <div class="tab-view" style:--dir={dir}>
      {#if tab === 'profile'}
        <label class="check"><input type="checkbox" bind:checked={enabled} /> Profile corrections</label>

        <div class="grid" class:dim={!enabled}>
          <span class="k">Make</span>
          <select
            value={lens.maker}
            disabled={!enabled}
            onchange={(e) => pick(LENSES.find((l) => l.maker === (e.currentTarget as HTMLSelectElement).value)!)}
          >
            {#each makes as m (m)}<option>{m}</option>{/each}
          </select>

          <span class="k">Model</span>
          <div class="menu" bind:this={menu}>
            <button
              type="button"
              class="field model"
              disabled={!enabled}
              aria-haspopup="listbox"
              aria-expanded={open}
              onclick={() => (open = !open)}
            >
              <span class="ic" style:width="{col}px"><LensIcon {lens} scale={SCALE} detail="outline" /></span>
              <span class="txt">{lens.short}</span>
              <span class="chev" class:open aria-hidden="true"><StudioIcon name="chevron" size={12} /></span>
            </button>
            {#if open}
              <ul class="list" role="listbox" aria-label="Lens model">
                {#each inMake as l (l.id)}
                  <li role="option" aria-selected={l.id === lens.id}>
                    <button type="button" class:on={l.id === lens.id} onclick={() => pick(l)}>
                      <span class="ic" style:width="{col}px"
                        ><LensIcon
                          lens={l}
                          scale={SCALE}
                          detail={lensUi.detail === 'drawing' ? 'engraved' : lensUi.detail}
                        /></span
                      >
                      <span class="txt">
                        <span>{l.short}</span>
                        <span class="sub">{l.mount}</span>
                      </span>
                    </button>
                  </li>
                {/each}
              </ul>
            {/if}
          </div>

          <span class="k">Profile</span>
          <select bind:value={profile} disabled={!enabled}>
            {#each profiles as p, i (p)}<option value={i}>{p}</option>{/each}
          </select>
        </div>

        <p class="note">
          {#if !matched}Not in the photo's metadata; picked by hand{:else if lens.mount === 'Micro Four Thirds' && profile === 0}Built-in
            lens profile applied{:else}Matched from the photo's metadata{/if}
        </p>
      {:else}
        <p class="note">Manual distortion and vignetting below.</p>
      {/if}
    </div>
  {/key}
</div>

<style>
  .lens-profile {
    display: flex;
    flex-direction: column;
    gap: 14px;
    margin: 2px 0 18px;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: var(--body-size);
    color: var(--ink);
  }
  .check input {
    accent-color: var(--accent);
  }
  .grid {
    display: grid;
    grid-template-columns: auto 1fr;
    align-items: center;
    gap: 8px 12px;
    transition: opacity var(--t-fade, 180ms);
  }
  .grid.dim {
    opacity: 0.4;
  }
  .k {
    font-size: 12px;
    color: var(--muted);
  }
  select,
  .field {
    width: 100%;
    min-width: 0;
    height: 30px;
    padding: 0 8px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-sm, 4px);
    background: var(--panel);
    color: var(--ink);
    font: inherit;
    font-size: 13px;
  }
  .menu {
    position: relative;
    min-width: 0;
  }
  .model {
    display: flex;
    align-items: center;
    gap: 10px;
    height: 42px;
    padding: 0 10px 0 12px;
    text-align: left;
  }
  .ic {
    flex: none;
    display: flex;
    align-items: center;
    color: var(--muted);
  }
  .txt {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* Motion as the edit menu and the Develop / Crop / Masks switch have it. */
  .chev {
    flex: none;
    display: inline-flex;
    color: var(--muted);
    transform: rotate(90deg);
    transition: transform var(--t-fade) var(--ease-out);
  }
  .chev.open {
    transform: rotate(-90deg);
  }
  .tab-view {
    display: flex;
    flex-direction: column;
    gap: 14px;
    animation: tab-in var(--t-fold) var(--ease-out) both;
  }
  @keyframes tab-in {
    from {
      opacity: 0;
      transform: translateX(calc(var(--dir, 1) * 18px));
    }
  }
  .list {
    position: absolute;
    z-index: 41;
    top: calc(100% + 6px);
    right: 0;
    left: 0;
    padding: 6px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-lg, 8px);
    background: #0b0b0b;
    box-shadow: 0 16px 40px rgb(0 0 0 / 0.6);
    animation: drop var(--t-fold) var(--ease-out);
  }
  @keyframes drop {
    from {
      opacity: 0;
      transform: translateY(-4px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .tab-view {
      animation: tab-fade var(--t-fade) ease-out both;
    }
  }
  @keyframes tab-fade {
    from {
      opacity: 0;
    }
  }
  .list button {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 6px;
    border-radius: var(--r-sm, 4px);
    color: var(--ink);
    text-align: left;
    font-size: 13px;
    --panel: #0b0b0b;
  }
  .list button:hover {
    background: var(--raised);
    --panel: var(--raised);
  }
  .list button.on .ic {
    color: var(--ink);
  }
  .list .txt {
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .sub {
    font-size: 11px;
    color: var(--muted);
  }
  .note {
    font-size: 12px;
    color: var(--muted);
  }
</style>
