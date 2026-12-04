import { Queue, Worker } from 'bullmq';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import { JobName, QueueName } from 'src/enum.js';
import { JobRepository } from 'src/repositories/job.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';

// Immich fork: what a newer save does to a render already queued, on BullMQ itself rather than the
// mocked JobRepository of the service specs. Valkey is the image Immich's compose file pins.
const VALKEY = 'docker.io/valkey/valkey:9@sha256:418652cfb58ef879d4978c33553735d7147016032d5aefaa14c828e611eb9dfd';

let valkey: StartedTestContainer;
let queue: Queue;
let jobs: JobRepository;

const render = (id: string) => jobs.queue({ name: JobName.AssetEditThumbnailGeneration, data: { id } });
const waiting = async () => {
  const jobs = await queue.getJobs(['waiting']);
  return jobs.map((job) => job.data.id as string);
};

beforeAll(async () => {
  valkey = await new GenericContainer(VALKEY).withExposedPorts(6379).start();
  const connection = { host: valkey.getHost(), port: valkey.getMappedPort(6379) };
  queue = new Queue(QueueName.Editor, { connection });
  jobs = new JobRepository(
    { get: () => queue } as never,
    undefined as never,
    undefined as never,
    LoggingRepository.create(),
  );
  // Only the edited-thumbnail job is routed: the rest of Immich's handlers are not under test.
  (jobs as unknown as { handlers: Record<string, { queueName: QueueName }> }).handlers[
    JobName.AssetEditThumbnailGeneration
  ] = { queueName: QueueName.Editor };
}, 120_000);

afterAll(async () => {
  await queue?.close();
  await valkey?.stop();
});

beforeEach(async () => {
  await queue.obliterate({ force: true });
});

describe('queued renders', () => {
  it('keeps one waiting render per original however many saves arrive', async () => {
    await render('a');
    await render('a');
    await render('b');
    await render('a');

    const ids = await waiting();
    expect(ids.toSorted()).toEqual(['a', 'b']);
  });

  it(
    'queues a newer save behind a render that is already running, rather than dropping it',
    { timeout: 30_000 },
    async () => {
      let release!: () => void;
      const running = new Promise<void>((resolve) => (release = resolve));
      const started: string[] = [];
      const worker = new Worker(
        QueueName.Editor,
        async (job) => {
          started.push(job.data.id);
          if (started.length === 1) {
            await running;
          }
        },
        { connection: { host: valkey.getHost(), port: valkey.getMappedPort(6379) }, concurrency: 1 },
      );
      try {
        await render('a');
        await vi.waitFor(() => expect(started).toEqual(['a']), { timeout: 5000 });

        // BullMQ holds a save that arrives while its render runs (it is not "waiting"), and starts
        // the newest one when the running render ends.
        await render('a');
        await render('a');
        release();
        await vi.waitFor(() => expect(started).toEqual(['a', 'a']), { timeout: 5000 });
        await new Promise((resolve) => setTimeout(resolve, 500));
        expect(started).toEqual(['a', 'a']);
      } finally {
        release();
        await worker.close();
      }
    },
  );
});
