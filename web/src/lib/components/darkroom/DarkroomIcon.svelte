<script lang="ts">
  // Immich fork: the editor's icons, Material Design paths drawn in the current colour.
  let { path, size = 18, label }: { path: string; size?: number; label?: string } = $props();
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="currentColor"
  aria-hidden={label ? undefined : 'true'}
  aria-label={label}
  role={label ? 'img' : undefined}><path d={path} /></svg
>
