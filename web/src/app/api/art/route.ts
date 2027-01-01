import { NextResponse } from "next/server";
import sharp from "sharp";
import { VALID_CHAMPION_DD_KEYS } from "@/lib/champion-dd-keys";

export const dynamic = "force-dynamic";

const DDRAGON_VERSION = "16.24.1";
const KEY_RE = /^[A-Za-z0-9]{1,24}$/;
const ALLOWED_KINDS = new Set(["portrait", "centered", "splash", "loading", "map"]);
// Riot DataDragon never published a centered splash for Fiddlesticks (returns 403); route straight to wide splash.
const NO_CENTERED_SPLASH = new Set(["Fiddlesticks"]);

interface CachedArt {
  bytes: Uint8Array;
  contentType: string;
}

interface LoadArtOutcome {
  data: CachedArt | null;
  notFound: boolean;
}

// 768 covers all 173 portraits + centered + loading + splash + map without LRU thrash on heavy browse sessions
const MAX_CACHE_ENTRIES = 768;
const artCache = new Map<string, CachedArt>();
const inflight = new Map<string, Promise<LoadArtOutcome>>();

// Cap concurrent upstream fetches to Riot DataDragon CDN to prevent Akamai TCP-RST storms on burst loads
const MAX_UPSTREAM_CONCURRENCY = 6;
let activeUpstream = 0;
const waitQueue: Array<() => void> = [];

function acquireSlot(): Promise<void> {
  if (activeUpstream < MAX_UPSTREAM_CONCURRENCY) {
    activeUpstream += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    waitQueue.push(() => {
      activeUpstream += 1;
      resolve();
    });
  });
}

function releaseSlot(): void {
  activeUpstream = Math.max(0, activeUpstream - 1);
  const next = waitQueue.shift();
  if (next) next();
}

function buildUpstreamUrls(kind: string, key: string): string[] {
  if (kind === "map") {
    return [`https://ddragon.leagueoflegends.com/cdn/${DDRAGON_VERSION}/img/map/map11.png`];
  }
  if (kind === "portrait") {
    return [`https://ddragon.leagueoflegends.com/cdn/${DDRAGON_VERSION}/img/champion/${key}.png`];
  }
  if (kind === "centered") {
    if (NO_CENTERED_SPLASH.has(key)) {
      return [`https://ddragon.leagueoflegends.com/cdn/img/champion/splash/${key}_0.jpg`];
    }
    return [
      `https://ddragon.leagueoflegends.com/cdn/img/champion/centered/${key}_0.jpg`,
      `https://ddragon.leagueoflegends.com/cdn/img/champion/splash/${key}_0.jpg`,
    ];
  }
  if (kind === "loading") {
    return [
      `https://ddragon.leagueoflegends.com/cdn/img/champion/loading/${key}_0.jpg`,
      `https://ddragon.leagueoflegends.com/cdn/img/champion/splash/${key}_0.jpg`,
    ];
  }
  return [`https://ddragon.leagueoflegends.com/cdn/img/champion/splash/${key}_0.jpg`];
}

/**
 * Portraits are 120px PNGs of ~28 KB each, so one Draft visit pulled ~4.7 MB for 173 icons. WebP keeps the
 * same 120px at a fraction of the size, which also leaves far less in flight when a network drops the connection.
 */
async function shrinkPortrait(art: CachedArt): Promise<CachedArt> {
  try {
    const webp = await sharp(art.bytes).webp({ quality: 82 }).toBuffer();
    return webp.byteLength < art.bytes.byteLength ? { bytes: new Uint8Array(webp), contentType: "image/webp" } : art;
  } catch {
    return art;
  }
}

const ALLOWED_CONTENT_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

type ArtFetchResult =
  | { status: "ok"; data: CachedArt }
  | { status: "not_found" }
  | { status: "error" };

async function fetchWithRetry(url: string): Promise<ArtFetchResult> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const resp = await fetch(url, {
        signal: controller.signal,
        headers: { "User-Agent": "d-Rift/1.0" },
        cache: "no-store",
      });
      clearTimeout(timer);
      if (resp.ok) {
        const rawCt = (resp.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
        if (!ALLOWED_CONTENT_TYPES.has(rawCt)) {
          return { status: "error" };
        }
        const ab = await resp.arrayBuffer();
        if (ab.byteLength > 0) {
          return {
            status: "ok",
            data: {
              bytes: new Uint8Array(ab),
              contentType: rawCt,
            },
          };
        }
      }
      // Hard 403/404 from CDN: no point retrying this exact URL, allow fallback URL
      if (resp.status === 403 || resp.status === 404) {
        return { status: "not_found" };
      }
    } catch {
      clearTimeout(timer);
    }
    if (attempt < 4) {
      await new Promise((r) => setTimeout(r, 140 * (attempt + 1) + Math.floor(Math.random() * 90)));
    }
  }
  return { status: "error" };
}

async function loadArt(
  cacheKey: string,
  kind: string,
  key: string
): Promise<LoadArtOutcome> {
  const existing = artCache.get(cacheKey);
  if (existing) {
    // True LRU recency refresh (Map preserves insertion order)
    artCache.delete(cacheKey);
    artCache.set(cacheKey, existing);
    return { data: existing, notFound: false };
  }

  const running = inflight.get(cacheKey);
  if (running) {
    return await running;
  }

  const task: Promise<LoadArtOutcome> = (async () => {
    let allNotFound = true;
    await acquireSlot();
    try {
      const candidates = buildUpstreamUrls(kind, key);
      for (const u of candidates) {
        const result = await fetchWithRetry(u);
        if (result.status === "ok") {
          allNotFound = false;
          if (artCache.size >= MAX_CACHE_ENTRIES) {
            const oldestKey = artCache.keys().next().value;
            if (oldestKey) artCache.delete(oldestKey);
          }
          const data = kind === "portrait" ? await shrinkPortrait(result.data) : result.data;
          artCache.set(cacheKey, data);
          return { data, notFound: false };
        }
        if (result.status !== "not_found") {
          allNotFound = false;
        }
      }
      return { data: null, notFound: allNotFound };
    } finally {
      releaseSlot();
      inflight.delete(cacheKey);
    }
  })();

  inflight.set(cacheKey, task);
  return await task;
}

/**
 * Same-origin cached Riot DataDragon art proxy (`/api/art`).
 * Eliminates browser-side Akamai TCP-RST (`ERR_CONNECTION_RESET`) failures on 173-champion
 * burst loads via strict 173-key canonical allowlist validation, concurrency throttling,
 * coalesced 404 propagation, 5x retry, and immutable LRU caching.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const kind = (searchParams.get("kind") ?? "").trim();
  const key = (searchParams.get("key") ?? "").trim();

  if (!ALLOWED_KINDS.has(kind)) {
    return NextResponse.json({ error: "Invalid kind" }, { status: 400 });
  }
  if (kind !== "map" && (!KEY_RE.test(key) || !VALID_CHAMPION_DD_KEYS.has(key))) {
    return NextResponse.json({ error: "Invalid champion key" }, { status: 400 });
  }

  const cacheKey = kind === "map" ? "map" : `${kind}:${key}`;
  const { data: art, notFound } = await loadArt(cacheKey, kind, key);
  if (!art) {
    return new NextResponse(null, {
      status: notFound ? 404 : 502,
      headers: {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  return new NextResponse(Buffer.from(art.bytes), {
    status: 200,
    headers: {
      "Content-Type": art.contentType,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "public, max-age=31536000, s-maxage=31536000, immutable",
    },
  });
}
