import { SvelteMap } from 'svelte/reactivity';

export type CameraRawStage = 'starting' | 'downloading' | 'opening' | 'editing' | 'uploading' | 'done' | 'failed';

export interface CameraRawJob {
  stage: CameraRawStage;
  count: number;
  index: number;
  file?: string;
  received: number;
  total: number;
  uploaded: string[];
  message?: string;
  helperMissing: boolean;
}

type HelperStatus = Partial<Omit<CameraRawJob, 'helperMissing'>>;

const helperStatusUrl = 'http://127.0.0.1:47283/status/';
const pollInterval = 500;
const helperStartTimeout = 20_000;
const dismissDoneAfter = 5000;

class CameraRawManager {
  jobs = new SvelteMap<string, CameraRawJob>();

  isActive = $derived(this.jobs.size > 0);

  start(server: string, assetIds: string[]) {
    const requestId = crypto.randomUUID();
    this.jobs.set(requestId, {
      stage: 'starting',
      count: assetIds.length,
      index: 0,
      received: 0,
      total: 0,
      uploaded: [],
      helperMissing: false,
    });

    const url = new URL('immich-edit://open');
    url.searchParams.set('server', server);
    url.searchParams.set('ids', assetIds.join(','));
    url.searchParams.set('request', requestId);
    location.assign(url.href);

    void this.poll(requestId, Date.now());
  }

  dismiss(requestId: string) {
    this.jobs.delete(requestId);
  }

  private async poll(requestId: string, startedAt: number) {
    while (this.jobs.has(requestId)) {
      const status = await this.fetchStatus(requestId);
      const job = this.jobs.get(requestId);
      if (!job) {
        return;
      }

      if (status) {
        this.jobs.set(requestId, { ...job, ...status, helperMissing: false });
      } else if (job.stage === 'starting' && Date.now() - startedAt > helperStartTimeout) {
        this.jobs.set(requestId, { ...job, stage: 'failed', helperMissing: true });
      }

      const stage = this.jobs.get(requestId)?.stage;
      if (stage === 'failed') {
        return;
      }
      if (stage === 'done') {
        setTimeout(() => this.dismiss(requestId), dismissDoneAfter);
        return;
      }

      await new Promise((resolve) => setTimeout(resolve, pollInterval));
    }
  }

  private async fetchStatus(requestId: string): Promise<HelperStatus | undefined> {
    try {
      const response = await fetch(helperStatusUrl + requestId, { cache: 'no-store' });
      return response.ok ? ((await response.json()) as HelperStatus) : undefined;
    } catch {
      return undefined;
    }
  }
}

export const cameraRawManager = new CameraRawManager();
