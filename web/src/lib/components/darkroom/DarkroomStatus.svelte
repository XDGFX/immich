<script lang="ts">
  // Immich fork: the one status icon in the top bar. Its popover says what is wrong or not exact
  // about the photo, most pressing first: an unreadable sidecar, a render Immich's files could not
  // get, a rendered copy that could not be written, sidecars or a copy that could not follow a moved
  // original, an older process version (with hold to compare and Update), a camera profile shown as
  // Camera default, then the Lightroom import's flags, approximated before dropped.
  import type { ProfileFallbackReason } from '#lib/darkroom/camera-profile.ts';
  import { flagRows } from '#lib/darkroom/import-flags.ts';
  import { selectKey } from '#lib/utils/i18n.ts';
  import type { ImportFlag, LensFallback } from '@immich/edit-model';
  import { t, type Translations } from 'svelte-i18n';

  let {
    unreadable,
    renderFailure,
    copyFailure,
    followFailure,
    serverFallback,
    copyFallback,
    process,
    previewFallback,
    lensFallback = null,
    serverLensFallback = null,
    copyLensFallback = null,
    flags,
    importStale,
    onhold,
    onupdate,
    open = $bindable(false),
  }: {
    unreadable: string | null;
    renderFailure: { code: string; message: string } | null;
    /** Why the current edit's rendered copy beside the original could not be written. */
    copyFailure: { code: string; message: string } | null;
    /** The files that stayed behind when Immich last moved the original. */
    followFailure: { problems: Array<{ file: string; reason: string }> } | null;
    /** The camera profile Immich's files were rendered without. */
    serverFallback: { profile: string; reason: string } | null;
    /** The camera profile the rendered copy was written without. */
    copyFallback: { profile: string; reason: string } | null;
    /** The edit's process version and the current one, when the edit's is older. */
    process: { version: number; current: number } | null;
    previewFallback: { profile: string; reason: ProfileFallbackReason } | null;
    /**
    The Adobe lens profile the edit keeps that is not available, and what corrects the lens instead;
    `profile` null when it was the file's built-in correction the engine found none of.
    */
    lensFallback?: (Omit<LensFallback, 'profile'> & { profile: string | null }) | null;
    /** The lens correction Immich's files were rendered without, and what corrected the lens instead. */
    serverLensFallback?: RenderedLensFallback | null;
    /** The lens correction the rendered copy was written without, and what corrected the lens instead. */
    copyLensFallback?: RenderedLensFallback | null;
    /** The import flags of the edit shown. */
    flags: ImportFlag[];
    /** The edit was imported from a Lightroom edit that has changed since, so its flags are gone. */
    importStale: boolean;
    onhold: (holding: boolean) => void;
    onupdate: () => void;
    open?: boolean;
  } = $props();

  const PROFILE_REASONS: Record<ProfileFallbackReason, Translations> = {
    unavailable: 'darkroom_profile_fallback_unavailable',
    unreachable: 'darkroom_profile_fallback_unreachable',
    engine: 'darkroom_profile_fallback_engine',
    failed: 'darkroom_profile_fallback_failed',
  };

  /** immich-render's code for an original over its pixel limit: no render of it can succeed. */
  const ORIGINAL_TOO_LARGE = 'original-too-large';

  /** The server's code for a file of the copy's name that Immich did not write, and leaves alone. */
  const COPY_NOT_OURS = 'copy-not-ours';

  const copyMessage = (failure: { code: string; message: string }) => {
    if (failure.code === ORIGINAL_TOO_LARGE) {
      return $t('darkroom_copy_original_too_large');
    }
    if (failure.code === COPY_NOT_OURS) {
      return $t('darkroom_copy_not_ours');
    }
    return $t('darkroom_copy_failed', { values: { reason: failure.message } });
  };

  const rows = $derived(flagRows(flags));

  /** `profile` is null when the edit asked for the photograph's own correction data. */
  type RenderedLensFallback = { profile: string | null; used: string; usedName: string | null; reason: string };
  const renderedLens = ({ profile, used, usedName, reason }: RenderedLensFallback) => ({
    asked: profile === null ? 'built_in' : 'profile',
    profile: profile ?? '',
    used: selectKey(used),
    name: usedName ?? '',
    reason,
  });

  const count = $derived(
    Number(!!unreadable) +
      Number(!!renderFailure) +
      Number(!!copyFailure) +
      Number(!!followFailure) +
      Number(!!process) +
      Number(!!previewFallback) +
      Number(!!(lensFallback || serverLensFallback || copyLensFallback)) +
      Number(!!(serverFallback || copyFallback)) +
      rows.length +
      Number(importStale),
  );

  let holding = false;
  const hold = (next: boolean) => {
    if (holding !== next) {
      holding = next;
      onhold(next);
    }
  };
</script>

{#if count > 0}
  <div class="wrap">
    <button
      type="button"
      class="status"
      class:lit={open}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={$t('darkroom_status')}
      data-testid="darkroom-status"
      onclick={() => (open = !open)}
    >
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
        <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.5" />
        <path d="M8 4.5v4.2M8 10.6v.9" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
      </svg>
      <span class="n">{count}</span>
    </button>
    {#if open}
      <button type="button" class="scrim" aria-label={$t('darkroom_close')} onclick={() => (open = false)}></button>
      <div class="pop" role="dialog" aria-label={$t('darkroom_status')} data-testid="darkroom-status-popover">
        {#if unreadable}
          <section data-section="unreadable" data-testid="darkroom-unreadable" title={unreadable}>
            <p class="t">{$t('darkroom_sidecar_unreadable')}</p>
            <p class="d">{$t('darkroom_status_unreadable_detail')}</p>
          </section>
        {/if}
        {#if renderFailure}
          <section
            data-section="render-failure"
            data-testid="darkroom-render-failure"
            data-code={renderFailure.code}
            title={renderFailure.message}
          >
            <p class="t">
              {renderFailure.code === ORIGINAL_TOO_LARGE
                ? $t('darkroom_render_original_too_large')
                : $t('darkroom_render_failed', { values: { reason: renderFailure.message } })}
            </p>
          </section>
        {/if}
        {#if copyFailure}
          <section
            data-section="copy-failure"
            data-testid="darkroom-copy-failure"
            data-code={copyFailure.code}
            title={copyFailure.message}
          >
            <p class="t">{copyMessage(copyFailure)}</p>
          </section>
        {/if}
        {#if followFailure}
          <section data-section="follow-failure" data-testid="darkroom-follow-failure">
            <p class="t">{$t('darkroom_follow_failed')}</p>
            {#each followFailure.problems as problem (problem.file)}
              <p class="d" data-file={problem.file} title={problem.reason}>{problem.file}</p>
            {/each}
          </section>
        {/if}
        {#if process}
          <section data-section="process" data-testid="darkroom-process">
            <p class="t">{$t('darkroom_version_process', { values: { version: process.version } })}</p>
            <p class="d">{$t('darkroom_status_process_detail', { values: { current: process.current } })}</p>
            <div class="actions">
              <button
                type="button"
                class="btn"
                data-testid="darkroom-process-hold"
                onpointerdown={() => hold(true)}
                onpointerup={() => hold(false)}
                onpointerleave={() => hold(false)}
                onpointercancel={() => hold(false)}>{$t('darkroom_process_hold')}</button
              >
              <button type="button" class="btn primary" data-testid="darkroom-process-update" onclick={onupdate}
                >{$t('darkroom_process_update')}</button
              >
            </div>
          </section>
        {/if}
        {#if previewFallback || serverFallback || copyFallback}
          <section data-section="profile" data-testid="darkroom-profile-fallback" data-kind="approximated">
            <p class="t"><span class="mark"></span>{$t('darkroom_status_profile')}</p>
            {#if previewFallback}
              <p class="d" data-reason={previewFallback.reason}>
                {$t(PROFILE_REASONS[previewFallback.reason], {
                  values: { profile: previewFallback.profile },
                })}
              </p>
            {/if}
            {#if serverFallback}
              <p class="d" data-testid="darkroom-profile-fallback-server">
                {$t('darkroom_profile_fallback_server', {
                  values: { profile: serverFallback.profile, reason: serverFallback.reason },
                })}
              </p>
            {/if}
            {#if copyFallback}
              <p class="d" data-testid="darkroom-profile-fallback-copy">
                {$t('darkroom_profile_fallback_copy', {
                  values: { profile: copyFallback.profile, reason: copyFallback.reason },
                })}
              </p>
            {/if}
          </section>
        {/if}
        {#if lensFallback || serverLensFallback || copyLensFallback}
          <section
            data-section="lens"
            data-testid="darkroom-lens-fallback"
            data-kind="approximated"
            data-used={lensFallback?.used}
          >
            <p class="t"><span class="mark"></span>{$t('darkroom_status_lens')}</p>
            {#if lensFallback?.profile === null}
              <p class="d">{$t('darkroom_lens_fallback_built_in')}</p>
            {:else if lensFallback}
              <p class="d">
                {$t('darkroom_lens_fallback', {
                  values: {
                    profile: lensFallback.profile,
                    used: selectKey(lensFallback.used),
                    name: lensFallback.usedName ?? '',
                  },
                })}
              </p>
            {/if}
            {#if serverLensFallback}
              <p class="d" data-testid="darkroom-lens-fallback-server" data-used={serverLensFallback.used}>
                {$t('darkroom_lens_fallback_server', { values: renderedLens(serverLensFallback) })}
              </p>
            {/if}
            {#if copyLensFallback}
              <p class="d" data-testid="darkroom-lens-fallback-copy" data-used={copyLensFallback.used}>
                {$t('darkroom_lens_fallback_copy', { values: renderedLens(copyLensFallback) })}
              </p>
            {/if}
          </section>
        {/if}
        {#if rows.length > 0 || importStale}
          <section data-section="import" data-testid="darkroom-import-flags">
            <p class="t">{$t('darkroom_status_import')}</p>
            {#if importStale}
              <p class="d" data-testid="darkroom-import-stale">{$t('darkroom_status_import_stale')}</p>
            {/if}
            <ul>
              {#each rows as row (row.settings.join(' '))}
                <li data-kind={row.kind} data-code={row.code} data-setting={row.settings.join(' ')}>
                  <span class="mark" class:soft={row.kind === 'dropped'}></span>
                  <span class="why"
                    >{$t(row.key, { values: row.values })}{#if row.note}
                      {$t(row.note.key, { values: row.note.values })}{/if}{#if row.also}
                      {$t(row.also.key, { values: row.also.values })}{/if}</span
                  >
                  <span class="level"
                    >{$t(row.kind === 'dropped' ? 'darkroom_flag_dropped' : 'darkroom_flag_approximated')}</span
                  >
                </li>
              {/each}
            </ul>
          </section>
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .wrap {
    position: relative;
  }
  .status {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 30px;
    padding: 0 8px;
    border-radius: var(--r-sm);
    color: var(--accent) !important;
  }
  .status:hover,
  .status.lit {
    background: var(--raised);
  }
  .n {
    font-size: 12px;
  }
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 10;
    cursor: default;
  }
  .pop {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    z-index: 11;
    width: 360px;
    max-height: 70vh;
    overflow-y: auto;
    padding: 4px 14px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-lg);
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
  section {
    padding: 10px 0;
  }
  section + section {
    border-top: 1px solid var(--line);
  }
  .t {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    font-weight: 600;
  }
  .d {
    margin: 4px 0 0;
    color: var(--muted);
    font-size: 13px;
  }
  .actions {
    display: flex;
    gap: 8px;
    margin-top: 10px;
  }
  .btn {
    padding: 4px 12px;
    border-radius: var(--r-md);
    box-shadow: inset 0 0 0 1px var(--line-strong);
    font-size: 13px;
    user-select: none;
  }
  .btn.primary {
    background: var(--ink);
    color: var(--bg) !important;
    box-shadow: none;
  }
  ul {
    margin: 6px 0 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: grid;
    grid-template-columns: 10px 1fr auto;
    grid-template-areas: 'mark why level';
    align-items: center;
    column-gap: 6px;
    padding: 6px 0;
    border-top: 1px solid var(--line);
    font-size: 13px;
  }
  .mark {
    grid-area: mark;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent);
  }
  .mark.soft {
    background: none;
    box-shadow: inset 0 0 0 1.5px var(--accent);
  }
  .level {
    grid-area: level;
    color: var(--muted);
    font-size: 12px;
  }
  .why {
    grid-area: why;
    font-size: 12.5px;
  }
</style>
