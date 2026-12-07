// Performance marks for the darkroom's latency, `darkroom:<name>` (test/engine/darkroom-latency.spec.ts
// reads them to say where a change's time goes). A mark costs microseconds; they stay in.
export const mark = (name: string, detail?: Record<string, unknown>) => {
  performance.mark(`darkroom:${name}`, detail ? { detail } : undefined);
};
