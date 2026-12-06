import { describe, expect, it } from 'vitest';
import { EDITOR_HEARTBEAT_MS, SETTLE_IDLE_MS, SETTLE_MAX_MS } from './presence.js';

describe('editor presence', () => {
  it('beats often enough that two missed heartbeats still never settle an open edit', () => {
    expect(3 * EDITOR_HEARTBEAT_MS).toBeLessThan(SETTLE_IDLE_MS);
  });

  it('lets the idle rule settle an edit before the most a save waits', () => {
    expect(SETTLE_IDLE_MS).toBeLessThan(SETTLE_MAX_MS);
  });
});
