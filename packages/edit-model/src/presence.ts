// When a rendered copy is written (GLOSSARY.md): shared by the server, which waits, and the editor,
// which says it is open.

/** An edit has settled once no editor has had its original open for this long since its last save. */
export const SETTLE_IDLE_MS = 5 * 60 * 1000;

/** An edit has settled this long after its last save, even with an editor still open. */
export const SETTLE_MAX_MS = 60 * 60 * 1000;

/** How often an open editor tells the server so. */
export const EDITOR_HEARTBEAT_MS = 30 * 1000;
