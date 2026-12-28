"use client";

const CHUNK_RELOAD_KEY = "drift_chunk_reload_ts";
const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

export function isStaleChunkError(err: unknown): boolean {
  if (!err) return false;
  const obj = err as { name?: unknown; message?: unknown };
  const text =
    typeof err === "string"
      ? err
      : `${String(obj.name ?? "")} ${String(obj.message ?? "")}`;
  return /ChunkLoadError|Loading chunk|Loading CSS chunk|Failed to fetch dynamically imported module|Importing a module script failed/i.test(
    text
  );
}

/**
 * Triggers a single guarded full-page reload when a newer deployment replaced
 * lazy-loaded Next.js chunk hashes while an older browser tab remained open.
 */
export function triggerGuardedChunkReload(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const last = Number(window.sessionStorage.getItem(CHUNK_RELOAD_KEY) ?? "0");
    const now = Date.now();
    if (!last || now - last > CHUNK_RELOAD_COOLDOWN_MS) {
      window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
      window.location.reload();
      return true;
    }
  } catch {
    window.location.reload();
    return true;
  }
  return false;
}
