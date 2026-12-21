<script lang="ts">
  import { cameraRawManager, type CameraRawJob } from '#lib/managers/camera-raw-manager.svelte.ts';
  import { locale } from '#lib/stores/preferences.store.ts';
  import { getByteUnitString } from '#lib/utils/byte-units.ts';
  import { CloseButton, Heading } from '@immich/ui';
  import { t } from 'svelte-i18n';
  import { fly, slide } from 'svelte/transition';

  const describe = (job: CameraRawJob) => {
    switch (job.stage) {
      case 'starting': {
        return $t('camera_raw_starting');
      }
      case 'downloading': {
        return job.count > 1
          ? $t('camera_raw_downloading_count', {
              values: { file: job.file ?? '', index: job.index + 1, count: job.count },
            })
          : $t('camera_raw_downloading', { values: { file: job.file ?? '' } });
      }
      case 'opening': {
        return $t('camera_raw_opening');
      }
      case 'editing': {
        return $t('camera_raw_editing');
      }
      case 'uploading': {
        return $t('camera_raw_uploading');
      }
      case 'done': {
        return $t('camera_raw_done', { values: { count: job.uploaded.length } });
      }
      case 'failed': {
        return job.helperMissing ? $t('camera_raw_helper_missing') : (job.message ?? $t('camera_raw_failed'));
      }
    }
  };

  const progressOf = (job: CameraRawJob) => {
    if (job.stage === 'downloading' && job.total > 0) {
      return ((job.index + job.received / job.total) / job.count) * 100;
    }
    return job.stage === 'done' ? 100 : undefined;
  };
</script>

{#if cameraRawManager.isActive}
  <div
    transition:fly={{ x: -100, duration: 350 }}
    class="fixed inset-s-2 bottom-10 z-60 w-89 rounded-2xl border bg-subtle p-4 shadow-lg dark:border-white/10"
  >
    <Heading size="tiny">{$t('edit_in_camera_raw')}</Heading>
    <div class="mt-2 flex flex-col gap-3 text-sm">
      {#each cameraRawManager.jobs as [requestId, job] (requestId)}
        {@const progress = progressOf(job)}
        <div class="flex place-items-center gap-2" transition:slide>
          <div class="min-w-0 grow">
            <div class="flex place-items-center justify-between gap-2 text-xs font-medium">
              <p class="truncate" class:text-danger={job.stage === 'failed'}>{describe(job)}</p>
              {#if job.stage === 'downloading' && job.total > 0}
                <p class="whitespace-nowrap">
                  {getByteUnitString(job.received, $locale)} / {getByteUnitString(job.total, $locale)}
                </p>
              {/if}
            </div>
            {#if job.stage !== 'failed'}
              <div class="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
                {#if progress === undefined}
                  <div class="h-full w-1/3 animate-pulse rounded-full bg-primary"></div>
                {:else}
                  <div class="h-full rounded-full bg-primary transition-all" style:width="{progress}%"></div>
                {/if}
              </div>
            {/if}
          </div>
          {#if job.stage === 'failed' || job.stage === 'done'}
            <CloseButton class="w-8" size="small" onclick={() => cameraRawManager.dismiss(requestId)} />
          {/if}
        </div>
      {/each}
    </div>
  </div>
{/if}
