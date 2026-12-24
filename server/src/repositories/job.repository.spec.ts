import { ModuleRef, Reflector } from '@nestjs/core';
import { JobsOptions, Queue } from 'bullmq';
import { JobName, QueueCleanType, QueueName } from 'src/enum.js';
import { ConfigRepository } from 'src/repositories/config.repository.js';
import { EventRepository } from 'src/repositories/event.repository.js';
import { JobRepository } from 'src/repositories/job.repository.js';
import { LoggingRepository } from 'src/repositories/logging.repository.js';
import { getMocks } from 'test/utils.js';

const newFailedQueue = (count: number) => {
  const failed = Array.from({ length: count }, (_, index) => `job-${index}`);
  const clean = vitest.fn<Queue['clean']>((grace, limit, type) => {
    expect(grace).toBe(0);
    expect(type).toBe('failed');
    return Promise.resolve(failed.splice(0, limit > 0 ? limit : failed.length));
  });
  return { failed, clean };
};

/** one handler for each job, as the repository insists on */
class Handlers {}
const handlers = new Map(Object.values(JobName).map((name) => [() => Promise.resolve(), name]));
for (const [handler, name] of handlers) {
  Object.defineProperty(Handlers.prototype, name, { value: handler });
}
const reflector = {
  get: (_: string, handler: () => Promise<void>) => ({ name: handlers.get(handler), queue: QueueName.BackgroundTask }),
};

const newJobRepository = (queue: Partial<Queue>) => {
  const get = (token: unknown) => (token === Reflector ? reflector : token === Handlers ? new Handlers() : queue);
  const moduleRef = { get } as unknown as ModuleRef;
  const { config, event, logger } = getMocks();
  return new JobRepository(
    moduleRef,
    config as unknown as ConfigRepository,
    event as unknown as EventRepository,
    logger as unknown as LoggingRepository,
  );
};

describe(JobRepository.name, () => {
  describe('clear', () => {
    it('should remove every failed job when there are more than a thousand', async () => {
      const queue = newFailedQueue(2500);
      const sut = newJobRepository(queue);

      await expect(sut.clear(QueueName.ThumbnailGeneration, QueueCleanType.Failed)).resolves.toBe(2500);

      expect(queue.failed).toHaveLength(0);
    });
  });

  describe('queue', () => {
    it('should keep one waiting back here job for each user', async () => {
      const add = vi.fn<(name: string, data: unknown, options: JobsOptions) => Promise<never>>();
      const sut = newJobRepository({ add } as unknown as Partial<Queue>);
      sut.setup([Handlers]);

      for (const ownerId of ['user-1', 'user-1', 'user-2']) {
        await sut.queue({ name: JobName.MemoryBackHere, data: { ownerId } });
      }

      const options = add.mock.calls.map((call) => call[2]);
      const [first, again, other] = options.map(({ deduplication }) => deduplication?.id);
      expect(first).toBeDefined();
      expect(again).toBe(first);
      expect(other).not.toBe(first);
      expect(options[0]).toEqual(
        expect.objectContaining({
          delay: expect.toSatisfy((delay: number) => delay > 0),
          deduplication: expect.objectContaining({ keepLastIfActive: true }),
        }),
      );
    });
  });
});
