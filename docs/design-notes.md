# Cadence — Design Notes & Craft Contract (P1)

Distilled from reading `Motionsites-AI/cinematic-scroll` (`SKILL.md`, `references/craft.md`, `renaissance-film.md`, `energy-fibres.md`), `Vanszs/AntiSlopUI` (`SKILL.md` v3.0.0, `animation.md`, `typography.md`), and `avivgerz-hue/unslop` (`unslop-mcp` v2.1.2 README + CLI). Re-checked Gemini and Cloudflare free-tier limits.

## 1. Cinematic Scroll Rules (`cinematic-scroll`)

- **Scroll is the playhead (forward & reverse):** One state value `s` (scroll progress in screens) drives the entire stage. Every caption, label, and scene element reads `s` with explicit `[inFrom, inTo, outFrom, outTo]` windows so scrolling back up plays everything in reverse for free (`craft.md`).
- **Ease scroll progress & flatten reading zones:** Smooth `s` via exponential follow (`s += (goal - s) * (1 - Math.exp(-dt / 120))`) — **zero easing under `prefers-reduced-motion`**. Map scroll `s` to film time `t` piecewise-linearly (flat plateaus where text is read, steeper transitions between scenes) — linear scrub feels cheap.
- **Sticky stage inside a tall track:** Stage is `position: sticky; top: 0; height: 100svh` inside a scroll track (~1.2–1.8 screens per scene), keeping elements GPU-composited (`transform`/`opacity`) or canvas-drawn (never scrub `<video>.currentTime`).
- **Code/canvas over heavy video:** Following the *Ambrel / Energy Fibres* model (all code, no video assets, local font files only) and Cadence's JS/asset budgets, Today and Wrapped use DOM + GSAP/ScrollTrigger + Canvas (share card PNG), with zero background video files.
- **One idea per scene & non-overlapping placement:** One big display line plus at most one short line beneath it. Keep text in open space (never colliding with the focal subject). Longer paragraphs/lists belong in normal sections *below* the pinned film.
- **Phone & reduced-motion discipline:** Verify every scene at `390px` width; keep tap targets `>= 44px`, no horizontal scroll; land the final scene on an actionable section (Today's task list; Wrapped's share card + past wraps).

## 2. AntiSlopUI Gates & Bans (`Vanszs/AntiSlopUI` v3.0.0)

**Delivery rule:** Any `P0` failure (or `3+` `P0`/`HIGH` tells) blocks delivery. Every choice must pass the logo-swap test: *"If you could swap the logo with a competitor and nobody would notice — it's slop."*

- **Hard gates (blocking):**
  - `H2`/`T2` (P0): No gradient-text headlines — solid high-contrast text only.
  - `C1`/`C2`/`K6` (P0): No purple/indigo/violet accents, purple/blue-cyan gradients, or purple left-border card accents.
  - `C7` (P0): Contrast `>= 4.5:1` for body text, `>= 3:1` for large text and UI controls.
  - `MO10` (P0): `prefers-reduced-motion` MUST render static equivalents.
  - `T1` (HIGH): Distinctive display face + separate body face (never Inter/Geist alone for both). Max 2 families, <= 3 weights.
  - `K1` (HIGH): No repetitive 3-column icon-in-rounded-square feature grids.
  - `K3` (HIGH): No scaling hovers (`hover:scale-*`); use color/border/shadow feedback.
  - `I1` (HIGH): No emoji as functional UI icons — use one consistent SVG icon set.
  - `B3` (HIGH): Radius scale discipline (no pill buttons everywhere; pills only when semantic, e.g. tags/chips).
  - `N1` (HIGH): No floating glassmorphic navbar — solid surface with hairline border.
  - Also banned from catalog: typewriter copy (`MO12`), multi-layer parallax (`MO8`), mono/technical faces as display.
- **Code-level P0s (7):** Semantic landmarks (`<main>`, `<nav>`, `<header>`, `<footer>`, `lang`); real `<button>`/`<a>` (never `<div onClick>`); `<dialog>` or focus-trapped overlays closing on `Escape`; proper ARIA combobox/listbox patterns; `aria-label` on icon-only controls; no secrets or `dangerouslySetInnerHTML`/`innerHTML` in client code; no effect-waterfall data fetching.
- **A11y/form HIGHs (5):** `alt` on images; visible `focus-visible` rings; explicit `<label>`s on form controls; clear validation states; color never the sole state indicator.
- **Overrides & proof:** `OVERRIDE: #0F766E -> #E8B14E [brand: SPEC.md §11.2]`. Never invent metrics/testimonials; sample data must be visibly labeled.

## 3. `unslop-mcp` Linter & CI Gate (v2.1.2)

- **Exact CI command:** `npx -y unslop-mcp audit . --fail-under 90` (exit 1 fails merge when score < 90 or violations block). Also supports `--json` and `--prompt`.
- **7 Pillars (72 canonical `SLOP-*` rules):**
  1. `SLOP-COLOR-*` — No clone gradients, neon glows, harsh glare, hardcoded component hex, or WCAG/APCA contrast failures.
  2. `SLOP-TYPE-*` — Responsive/modular scale, readable measure (`60–75ch`), `tabular-nums`, proper leading/tracking on uppercase labels.
  3. `SLOP-LAYOUT-*` — No centered 3-card clones, nested cards, off-grid arbitrary values (`p-[13px]`), or uniform container widths.
  4. `SLOP-SURFACE-*` — No glassmorphism overuse, heavy dark shadows, blur blobs, or icon badge clutter.
  5. `SLOP-COPY-*` — Bans hype clichés ("Supercharge", "Unleash", "Seamless", "Next-generation") and emoji spam.
  6. `SLOP-UX-*` — Real interactive elements, labels, focus rings, hover/active/disabled states, touch targets, no `transition-all`, reduced-motion compliance.
  7. `SLOP-TOKEN-*` — Strict surface hierarchy (`Canvas -> Surface-1 -> Surface-2 -> Interactive -> Border`) and consistent tokens.
- Closest studio archetypes for reference: `linear-precision` (dark operational surfaces/hairlines) + `swiss-editorial` (serif/grotesk hierarchy).

## 4. Cadence Enforcement Checklist

- **Palette tokens (`design/tokens.css`):** Canvas `#0B0B0D` → Surface-1 `#131316` → Hairline border `rgba(255,255,255,0.08)` → Single accent `#E8B14E` (warm amber) → Primary ink `#ECE7DA` (warm paper). Verify muted text >= 4.5:1 against `#0B0B0D` and `#131316` (e.g., `#A39E93`, never muddy low-opacity gray). Dark amber-on-ink CTA text: `#0B0B0D` on `#E8B14E`.
- **Typography:** Self-hosted variable **Fraunces** (display serif, `400`/`600`) + **Spline Sans** (UI/body grotesk, `400`/`500`), `font-display: swap`. Body measure `60–75ch`, `tabular-nums` on **every** time, duration, estimate, and stat.
- **Motion tokens:** Micro `160ms` / Scene `400ms` (`OVERRIDE: motion table -> 400ms [craft tier §5]`) / Cinematic scroll-driven `700ms` ceiling; easing `cubic-bezier(.22,.8,.24,1)`; `transform`/`opacity` only; zero `transition-all`; zero `hover:scale-*`; full static fallback under `prefers-reduced-motion: reduce`.
- **Copy voice:** Dry, concrete, second-person, film-narrator tone ("Two deadlines, three blocks, one slip risk."). Zero exclamation marks, zero hype words, zero emoji spam.
- **States & targets:** Every view ships explicit loading, empty, error, and offline states; touch targets `>= 44px`; visible `2px solid #E8B14E` `focus-visible` outline (`offset: 3px`).
- **Radius scale:** Inputs/buttons `rounded-md`, cards/tables `rounded-lg`, dialogs/drawers `rounded-xl`, semantic chips/avatars `rounded-full`.

## 5. Verified Platform Limits Snapshot (re-checked 2026-12-30)

- **Gemini API (Free tier) — DELTA FROM `SPEC.md`:**
  - `gemini-2.5-flash` was **deprecated/shut down on Dec 1, 2026** and automatically reroutes to `gemini-3.5-flash-lite`.
  - Free-tier RPM/RPD quotas are **not** published in a fixed public table; exact per-project limits must be checked at `https://aistudio.google.com/rate-limit` (reset midnight Pacific). Newer Flash tiers can be as tight as ~5 RPM / 20–500 RPD.
  - **Action:** Keep `model_primary` and `model_lite` user-configurable in Settings (default `gemini-flash-latest` / current flash-lite verified at Gate 2) and enforce `budget_rpd` + 429 retry/downgrade.
- **Cloudflare Workers Free:** 100,000 req/day, **10 ms CPU/invocation** (wall/network wait excluded), 128 MB RAM, 50 subrequests/request, cron triggers supported (using 1: `*/15 * * * *`). Matches `SPEC.md` §2.2.
- **Cloudflare D1 Free:** **5,000,000 rows read/day**, **100,000 rows written/day**, 500 MB/db, 5 GB/account, 10 DBs. Daily limits actively enforced (queries error until 00:00 UTC reset). Matches `SPEC.md` §2.2 — keep queries indexed.
- **KV / R2 Free:** KV remains token/session/context-cache only (~1k writes/day); R2 holds uploaded local files (10 GB free). No breaking changes found.
