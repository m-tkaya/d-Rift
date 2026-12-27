import { promises as fs } from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

let cachedFilmRaw: string | null = null;
let cachedFilmMtimeMs = -1;
let cachedFilmEtag = "";

/**
 * Local-Only Full-Corpus Film Room Endpoint (COMP-01 Compliant).
 * Strictly gated to local development (`NODE_ENV === "development"`) so production
 * deployments never expose full-corpus per-game mirrors even if `.local-data/` is present.
 * On public deployments (or `?mode=showcase`), gracefully returns `{ mode: "showcase_only" }`
 * so the Film Room falls back to permitted showcase series excerpts without errors.
 */
export async function GET(request: Request) {
  if (process.env.NODE_ENV !== "development") {
    return NextResponse.json(
      { mode: "showcase_only" },
      {
        status: 200,
        headers: { "Cache-Control": "public, max-age=300" },
      }
    );
  }

  try {
    const url = new URL(request.url);
    if (url.searchParams.get("mode") === "showcase") {
      return NextResponse.json(
        { mode: "showcase_only" },
        {
          status: 200,
          headers: { "Cache-Control": "public, max-age=300" },
        }
      );
    }

    // Construct dev-only local path without a static path.join literal so @vercel/nft
    // never bundles gitignored `.local-data/match_film.json` into production build traces.
    const segments = [".local-data", "match_film.json"];
    const filmPath = segments.reduce((acc, seg) => path.join(acc, seg), process.cwd());
    let stat;
    try {
      stat = await fs.stat(filmPath);
    } catch {
      cachedFilmRaw = null;
      cachedFilmMtimeMs = -1;
      cachedFilmEtag = "";
      return NextResponse.json(
        { mode: "showcase_only" },
        {
          status: 200,
          headers: { "Cache-Control": "public, max-age=300" },
        }
      );
    }

    if (cachedFilmRaw === null || cachedFilmMtimeMs !== stat.mtimeMs) {
      cachedFilmRaw = await fs.readFile(filmPath, "utf-8");
      cachedFilmMtimeMs = stat.mtimeMs;
      cachedFilmEtag = `W/"${stat.size}-${Math.trunc(stat.mtimeMs)}"`;
    }

    if (request.headers.get("if-none-match") === cachedFilmEtag) {
      return new NextResponse(null, {
        status: 304,
        headers: {
          ETag: cachedFilmEtag,
          "Cache-Control": "private, max-age=300",
        },
      });
    }

    return new NextResponse(cachedFilmRaw, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "private, max-age=300",
        ETag: cachedFilmEtag,
      },
    });
  } catch {
    return NextResponse.json({ mode: "showcase_only" }, { status: 200 });
  }
}
