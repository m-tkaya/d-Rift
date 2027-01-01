# Design System — d-Rift (Cloud9 Editorial Studio + Broadcast Obsidian Dark)

## Visual World

**d-Rift** rejects generic dark-navy neon-cyan glass templates in favor of a **Cloud9 Editorial Studio** visual system inspired by high-craft sports analytics and F1 telemetry:

- **Cloud9 Editorial Light (Default · `data-theme="light"`):** Airy stone-paper canvas (`#F8F9FA`), pure white work surfaces (`#FFFFFF`) framed by crisp `1px solid #E4E7EC` hairlines, a clean white top navigation bar (`56px`) with a single bottom hairline, and high-contrast ink typography (`#0B0F17`). Only focal broadcast elements (`Live Draft` `#1 Call` spotlight and `Proof` `58.57%` validation hero) switch to dark obsidian for maximum champion portrait & metric drama.
- **Broadcast Obsidian Dark (`data-theme="dark"`):** Persistent 1-click theme toggle (`localStorage`) shifting to deep carbon obsidian (`#090C12` canvas, `#111621` plates, `#38BDF8` Cloud9 Sky accents, zero neon blur glow) for dim backstage green rooms.
- **Surgical Accent Discipline:** One signature **Cloud9 Azure (`#0284C7` Light / `#38BDF8` Dark)** for primary CTAs and active Blue-side focus, **Broadcast Crimson (`#E11D48` / `#DC2626`)** for Red-side / Ban calls, **Verified Emerald (`#059669`)** strictly for ML proof (`58.57%`) and proven comfort hits, and **Warm Amber (`#D97706`)** for Hard Fearless pool pressure.

## Information Architecture (5-Tab Studio Shell + Global Format Pill)

- **Global Format Switcher (`[Bo1 | Bo3 | Bo5]`):** Lives in the top header and syncs match format across **Prep**, **Plan**, **Practice**, and **Draft** in 1 click (including full single-game `Bo1` support without Fearless carryover alongside `Bo3` and `Bo5` Hard Fearless).
- **5 Single-Word Tabs:** `Prep · Plan · Practice · Draft · Proof`, with supporting utilities (`Patch`, `Guided Demo`, `Shortcuts`) tucked cleanly inside `Tools ▾` and `⌘K` Omni-Search.

## Brand Identity

- **Brand Mark:** **Split-Diamond Rift Monolith** (`web/src/components/DRiftLogo.tsx`, `web/src/app/icon.svg`) — vertical diamond sliced diagonally by Summoner's Rift's negative-space river fissure, edged by surgical Cloud9 Azure (`#0284C7` / `#2563EB`) and Broadcast Crimson (`#DC2626`) facets.
- **Geometric Pro Team Badges:** All 44 pro teams render bespoke broadcast-grade rounded geometric monogram badges (`TeamCrest` in `web/src/components/TacticalPrimitives.tsx`) mapped to authentic organization colorways — zero third-party trademark hotlinks and zero external CDN failures.
- **Lane Iconography:** Bespoke geometric League of Legends lane glyphs (`RoleIcon`: `top`, `jungle`, `mid`, `bot`, `support`) in `web/src/components/TacticalPrimitives.tsx`.

## Typography

| Role | Font Family | CSS Variable | Usage |
| :--- | :--- | :--- | :--- |
| Primary UI / Body | **Schibsted Grotesk** | `--font-sans` | Navigation, coach sentences, labels, cards |
| Display / Broadcast | **Archivo** (600–900) | `--font-broadcast` | Wordmark, team matchups, champion calls, KPI figures |
| Tabular Data | **Schibsted Grotesk** (`tnum`, unslashed zeroes) | `--font-mono` | Win rates, game counts, CI ranges, turn slots, keyboard hints (`font-variant-numeric: tabular-nums`) |

**Size floor:** `12px` for all interface text, modals, drawers, and rendered SVG chart/map labels. The only exception is `PrintableStageSheet`, which has to fit one printed page. `web/src/lib/font-floor.test.ts` and `web/e2e/readability.spec.ts` guard it.

## Color Tokens

| Token | Light Value | Dark Value | Role |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#F8F9FA` | `#090C12` | Studio page background |
| `--bg-surface` | `#FFFFFF` | `#111621` | Sculpted work plates |
| `--bg-raised` | `#F3F5F8` | `#161C29` | Recessed slots, search fields, hover intel bars |
| `--bg-obsidian` | `#0B0F17` | `#05070B` | Dramatic focal spotlights (`#1 Call`, `58.57%` Proof hero) |
| `--border-subtle` | `#E4E7EC` | `rgba(255,255,255,0.08)` | Primary 1px hairline border |
| `--ink-primary` | `#0B0F17` | `#F1F5F9` | Primary headings & champion names |
| `--ink-secondary` | `#344054` | `#CBD5E1` | Supporting copy & stats |
| `--ink-muted` | `#475467` | `#94A3B8` | Secondary metadata |
| `--accent-blue` | `#0369A1` | `#38BDF8` | Cloud9 Azure primary CTA, Blue-side rail, focus ring |
| `--accent-red` | `#BE123C` | `#FB7185` | Red-side rail, Ban CTA, critical alerts |
| `--accent-emerald` | `#047857` | `#34D399` | Verified `58.57%` ML proof, proven comfort |
| `--accent-amber` | `#B45309` | `#FBBF24` | Hard Fearless pressure & warnings |

**Contrast rule:** text reaches `4.5:1` on solid backgrounds (`3:1` at 24px, or 18.66px bold) in both themes. The brand hexes (`#0284C7`, `#E11D48`, `#059669`, `#D97706`) stay in component classes for borders, dots and rails; the AA layer in `globals.css` swaps in the darker shade for text and for solid blue and green fills. Inside `.obsidian-stage` text uses the light shades. `web/e2e/readability.spec.ts` measures this on five screens in both themes.

## Interaction & Motion Grammar (Emil Kowalski Craft)

- **Custom Easing:** `--ease-out-studio: cubic-bezier(0.23, 1, 0.32, 1)` for all entrances, lifts, and feedback; `--ease-in-out-studio: cubic-bezier(0.77, 0, 0.175, 1)` for on-screen morphs.
- **Tactile Press Feedback:** `.tactical-btn:active:not(:disabled) { transform: scale(0.97); }` with explicit property transitions (never `transition: all`) and `touch-action: manipulation`.
- **Origin-Aware Popovers:** Enter from `scale(0.96)` (never `scale(0)`) over `140–150ms` anchored to their trigger (`origin-top-right`, `origin-top`).
- **High-Frequency Speed:** Zero sluggish animation on keyboard-initiated `⌘K` search or rapid draft clicking; hover lifts gated strictly behind `@media (hover: hover) and (pointer: fine)`; full `prefers-reduced-motion: reduce` support.
