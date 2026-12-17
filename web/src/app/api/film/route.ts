import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Local-Only Full-Corpus Film Room Endpoint (COMP-01 Compliant).
 * Reads gitignored `web/.local-data/match_film.json` when running locally with the GRID dataset.
 * On public deployments (where `.local-data/` is absent), gracefully returns `{ mode: "showcase_only" }`
 * so the Film Room smoothly falls back to the permitted showcase series excerpts without errors.
 */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    if (url.searchParams.get("mode") === "showcase") {
      return NextResponse.json(
        { mode: "showcase_only" },
        {
          status: 200,
          headers: { "Cache-Control": "no-store" },
        }
      );
    }
    const filmPath = path.join(process.cwd(), ".local-data", "match_film.json");
    if (!fs.existsSync(filmPath)) {
      return NextResponse.json(
        { mode: "showcase_only" },
        {
          status: 200,
          headers: { "Cache-Control": "public, max-age=300" },
        }
      );
    }
    const raw = fs.readFileSync(filmPath, "utf-8");
    return new NextResponse(raw, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch {
    return NextResponse.json({ mode: "showcase_only" }, { status: 200 });
  }
}
