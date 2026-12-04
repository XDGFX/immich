<script lang="ts">
  // PROTOTYPE, throwaway: "How do you pick a shoot and sync an edit?" (XDGFX/immich#10)
  // Which parts of an edit to sync: a checkbox tree by panel, Film split into its parts.
  import { PART_TREE, nodeState, setAll, setNode, type Parts } from './sync-state.svelte.ts';

  let { parts }: { parts: Parts } = $props();
</script>

<div class="picker">
  <div class="all">
    <button type="button" onclick={() => setAll(parts, true)}>check all</button>
    <button type="button" onclick={() => setAll(parts, false)}>check none</button>
  </div>
  <ul>
    {#each PART_TREE as node (node.key)}
      {@const s = nodeState(parts, node)}
      <li>
        <label>
          <input
            type="checkbox"
            checked={s === 'all'}
            indeterminate={s === 'some'}
            onchange={(e) => setNode(parts, node, e.currentTarget.checked)}
          />
          {node.label}
        </label>
        {#if node.children}
          <ul class="sub">
            {#each node.children as c (c.key)}
              <li><label><input type="checkbox" bind:checked={parts[c.key]} />{c.label}</label></li>
            {/each}
          </ul>
        {/if}
      </li>
    {/each}
  </ul>
</div>

<style>
  .picker {
    font-family: 'Alegreya Sans SC', sans-serif;
    font-size: 15px;
  }
  .all {
    display: flex;
    gap: 14px;
    margin-bottom: 6px;
    font-size: 13px;
    color: var(--muted);
  }
  .all button:hover {
    color: var(--ink);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .sub {
    display: grid;
    grid-template-columns: 1fr 1fr;
    padding-left: 24px;
    font-size: 14px;
    color: var(--muted);
  }
  label {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 2px 0;
    cursor: pointer;
  }
  input {
    accent-color: var(--safe);
  }
</style>
