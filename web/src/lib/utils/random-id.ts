// Immich fork: crypto.randomUUID exists only in secure contexts, and Immich is often reached over plain
// http on a home network; getRandomValues works everywhere.
export const randomId = (): string => {
  // eslint-disable-next-line no-restricted-properties -- the one place that may call it, behind this check
  if (typeof crypto.randomUUID === 'function') {
    // eslint-disable-next-line no-restricted-properties -- as above
    return crypto.randomUUID();
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};
