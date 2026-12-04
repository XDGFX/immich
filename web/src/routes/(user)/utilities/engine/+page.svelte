<!-- Immich fork: loads the browser engine and renders an original with a film (#29). A check page
     for the engine until the editor (#31) uses it; it is not linked from any menu. -->
<script lang="ts">
  import UserPageLayout from '#lib/components/layouts/UserPageLayout.svelte';
  import { loadEngine, type Engine, type EngineBackend } from '#lib/engine/engine.ts';
  import { onMount } from 'svelte';
  import type { PageData } from './$types';

  type Props = { data: PageData };
  let { data }: Props = $props();

  const preferredStock = 'portra400';
  let engine = $state<Engine>();
  let session: unknown;
  let films = $state<{ id: string; name: string }[]>([]);
  let film = $state<string>('');
  let status = $state('Loading the engine…');
  let backend = $state<EngineBackend>();
  let output = $state<HTMLCanvasElement>();

  onMount(async () => {
    try {
      engine = await loadEngine();
      session = engine.createSession();
      films = await engine.stocks();
      film = films.some(({ id }) => id === preferredStock) ? preferredStock : (films[0]?.id ?? '');
      status = 'Choose an original.';
    } catch (error) {
      status = error instanceof Error ? error.message : String(error);
    }
  });

  const onFile = async (event: Event) => {
    const file = (event.currentTarget as HTMLInputElement).files?.[0];
    if (!engine || !file) {
      return;
    }
    try {
      status = `Opening ${file.name}…`;
      const image = await engine.openOriginal(file, { onProgress: (text) => (status = text) });
      const rendered = await engine.render(
        session,
        image,
        { film: { stock: film || null } },
        {
          maxEdge: 1600,
          onProgress: (text) => (status = text),
        },
      );
      backend = rendered.backend;
      if (output) {
        output.width = rendered.width;
        output.height = rendered.height;
        output.getContext('2d', { colorSpace: 'display-p3' })?.drawImage(rendered.canvas, 0, 0);
      }
      status = `Rendered ${rendered.width}×${rendered.height} on ${backend === 'webgpu' ? 'WebGPU' : 'the CPU'}.`;
    } catch (error) {
      status = error instanceof Error ? error.message : String(error);
    }
  };
</script>

<UserPageLayout title={data.meta.title}>
  <section class="flex flex-col gap-4 p-4" data-testid="engine-check">
    <div class="flex flex-wrap items-center gap-4">
      <select bind:value={film} aria-label="Film" disabled={!engine}>
        {#each films as { id, name } (id)}
          <option value={id}>{name}</option>
        {/each}
      </select>
      <input type="file" aria-label="Original" disabled={!engine} onchange={onFile} />
    </div>
    <p data-testid="engine-status" data-backend={backend}>{status}</p>
    <canvas bind:this={output} class="max-w-full" data-testid="engine-output"></canvas>
  </section>
</UserPageLayout>
