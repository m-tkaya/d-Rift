# Design System — d-Rift (Direction C: High-Contrast Studio Contrast)

## Visual World

**d-Rift** rejects the category-default dark-navy neon-cyan glass dashboard in favor of an **Apple Sports × Formula 1 Telemetry × Riot Broadcast High-Contrast Studio** design system:

- **Jet-Black Architectural Anchor (`#0E1014`):** Full-bleed top navigation bar (`56px`) and exactly one dramatic dark obsidian cinematic hero spotlight per workspace (`Prep` Matchup Stage, `Series Plan` Blueprint Header, `Live Draft` `#1 Call` Spotlight, `Proof` `57.98%` Validation Banner, `Proof` Actual Stage Move card).
- **Sculpted Studio Alabaster Workspace (`#F4F5F7` canvas · `#FFFFFF` plates):** Crisp daylight-legible work plates lifted by subtle multi-layered studio shadows (`0 1px 2px rgba(14,16,20,0.04), 0 8px 24px -12px rgba(14,16,20,0.08)`) and `1px solid #E2E5EC` hairlines, allowing colorful League of Legends champion portraits to pop cleanly off white.
- **Surgical Side & State Color Discipline:** Zero background color blobs, zero neon glow halos. Royal Cobalt (`#1D4ED8`) and Broadcast Crimson (`#DC2626`) mark Blue Side vs. Red Side (`4px` column top rails, side badges, active turn outlines); Emerald (`#059669`) is reserved strictly for verified ML proof (`57.98%`) and proven comfort hits; Amber (`#D97706`) signals Hard Fearless pressure and warnings.

## Brand Identity

- **Brand Mark:** **Split-Diamond Rift Monolith** (`web/src/components/DRiftLogo.tsx`, `web/src/app/icon.svg`) — pure stark white vertical diamond sliced diagonally by Summoner's Rift's negative-space river fissure, edged by surgical Royal Cobalt (`#2563EB`) and Broadcast Crimson (`#DC2626`) micro-facets.
- **Geometric Pro Team Badges:** All 44 pro teams render bespoke broadcast-grade rounded geometric monogram badges (`TeamCrest` in `web/src/components/TacticalPrimitives.tsx`) mapped to authentic organization colorways — zero third-party trademark hotlinks, zero external CDN failures, and 100% compliant for public web demos and YouTube walkthrough videos.
- **Dual Theme Support:** Defaults to **Studio Light (`data-theme="light"`)** for maximum visual distinction, with a persistent 1-click **Broadcast Obsidian Dark (`data-theme="dark"`)** toggle (`#0A0B0E` carbon canvas, `#12141A` sculpted plates, stark-white active pills, zero neon glow) for dim backstage green rooms.
- **Lane Iconography:** Bespoke geometric League of Legends lane glyphs (`RoleIcon`: `top`, `jungle`, `mid`, `bot`, `support`) in `web/src/components/TacticalPrimitives.tsx`.

## Typography

| Role | Font Family | CSS Variable | Usage |
| :--- | :--- | :--- | :--- |
| Primary UI / Body | **Schibsted Grotesk** | `--font-sans` | Navigation, coach sentences, labels, cards |
| Display / Broadcast | **Archivo** (600–900) | `--font-broadcast` | Wordmark, team matchups, champion calls, KPI figures |
| Tabular Data | **Schibsted Grotesk** (`tnum`, unslashed zeroes) | `--font-mono` | Strictly for win rates, game counts, CI ranges, turn slots, keyboard hints (`font-variant-numeric: tabular-nums`, zero slashed/dotted `0` glyphs) |

## Color Tokens

| Token | Value | Role |
| :--- | :--- | :--- |
| `--bg-canvas` | `#F4F5F7` | Studio alabaster page background |
| `--bg-surface` | `#FFFFFF` | Sculpted white work plates |
| `--bg-raised` | `#F8F9FB` | Recessed slots, search fields, hover intel bars |
| `--bg-obsidian` | `#0E1014` | Architectural top bar & dramatic dark focal spotlight |
| `--border-subtle` | `#E2E5EC` | Primary 1px hairline border |
| `--ink-primary` | `#0F172A` | Primary headings & champion names on light plates |
| `--ink-secondary` | `#334155` | Supporting copy & stats |
| `--ink-muted` | `#64748B` | Secondary metadata |
| `--accent-blue` | `#1D4ED8` | Blue Side rail, badges, links, focus ring |
| `--accent-red` | `#DC2626` | Red Side rail, Ban CTA, critical alerts |
| `--accent-emerald` | `#059669` | Verified `57.98%` ML proof, proven comfort |
| `--accent-amber` | `#D97706` | Fearless pressure & coach focus warnings |

## Interaction & Motion Grammar (Emil Kowalski Craft)

- **Custom Easing:** `--ease-out-studio: cubic-bezier(0.23, 1, 0.32, 1)` for all entrances, lifts, and feedback; `--ease-in-out-studio: cubic-bezier(0.77, 0, 0.175, 1)` for on-screen morphs.
- **Tactile Press Feedback:** `.tactical-btn:active:not(:disabled) { transform: scale(0.97); }` with explicit property transitions (never `transition: all`) and `touch-action: manipulation`.
- **Origin-Aware Popovers:** Enter from `scale(0.96)` (never `scale(0)`) over `140–150ms` anchored to their trigger (`origin-top-right`, `origin-top`).
- **High-Frequency Speed:** Zero sluggish animation on keyboard-initiated `⌘K` search or rapid draft clicking; hover lifts gated strictly behind `@media (hover: hover) and (pointer: fine)`; full `prefers-reduced-motion: reduce` support.
