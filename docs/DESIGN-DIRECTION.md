# Design Direction — ShieldStrike Mobile

**Status:** Locked 2026-12-26 after live taste calibration. Lines marked † are working defaults the user has not ruled on.

- **Active profile:** Capacitor Mobile (DXE Surface Profile 4), Android WebView, designed at 390×844
- **Specialist pack:** `pack-ui-craft`
- **Selected direction:** Hybrid. A's arc is the centrepiece, B's Protection Status card sits beneath it.
- **Visual assets:** Interactive UI and data graphics only, no photography. Real device data in production, never sample values.
- **Signature centrepiece:** The 240° watch-dial arc

## Screens
- **Dashboard, top to bottom:** header, arc, 90-day track, 3 status pills, Protection Status card, Panic CTA, floating dock.
  - Fits 390×844 without scrolling: card rows 52px and section gaps 12px†. Shorter phones scroll; the CTA and dock stay pinned.
- **Protection Status card:** Accessibility Service, Device Admin, Incognito Blocking, Active Friction Lock. Hairline dividers.
- **Stats:** 28-day blocked strip, `روند ثبات` trend and the wave note†. All charts can be scrubbed.
- **Friction Lock:** 6 numbered rows of 25 characters that tick off when complete (B's version)†.
- **Not carried over:** B's streak header, segmented bar and daily focus card†.

## Navigation (approach from Teamoverse's floating dock)
- Four tabs in a floating glass shelf: 24px radius, 20px side margins, `safe-area-inset-bottom` added to its margin.
- A lens slides to the active tab (220ms, `--ease-ui-move`) with a small glowing dot and a slightly lifted icon.
- Tap, or slide a thumb along the dock and lift to choose. Tabs remain plain buttons. Light haptic tick on change†.
- Dock hides while the keyboard is open and during full-focus flows such as Panic†.
- Left out on purpose: magnification waves, bounce and `backdrop-blur`.

## Arc
- Shows the current window only: 0→7, 7→14, 14→30, 30→60, 60→90. One tick per day, with the total day count in the centre.
- A milestone day shows its own window full; the next window starts the day after†. Past day 90 the arc stays full and the count continues†.
- The sweep and the track follow reading direction (right to left in `fa`). The number never mirrors.

## Colour and surface
- Canvas `#070B14`, also used for `theme-color`. Text `#F8FAFC` / `#94A3B8`. Accent `#38BDF8` → `#818CF8`. Protection `#2DD4BF`.
- Glass: 5.5% → 2% white gradient, `rgba(148,163,184,.14)` border, inset top highlight. No `backdrop-blur`.
- One static halo, behind the arc only.
- Panic CTA: `#E11D48` → `#FB7185`, white text, 52px, `rounded-2xl`. Keep the rose shade under the label: it holds contrast at 4.5:1 or better.

## Typography (all SIL OFL, bundled, no system fonts)
- `fa` Vazirmatn, `en` Plus Jakarta Sans, lock strings JetBrains Mono. **IRANSansX must not return: its licence does not suit a public repo.**
- `fa`: `letter-spacing: 0`, headings `line-height: 1.32`. Keep the metric overrides in `globals.css`; they centre Persian text.
- `tabular-nums` on timers and live counters only. Still numbers, including the large day count, use normal spacing.

## Motion
- Press feedback 120–160ms at `scale(0.97)`, state changes up to 220ms, chart scrubbing 1:1. No `ease-in`, no `scale(0)`, no looping ambient motion.
- **One milestone moment:** a soft radial glow travels along the arc once when a milestone is crossed. About 1.6s†, opacity and transform only, never blocks input, never replays for the same milestone.
- `prefers-reduced-motion`: no pulse and no press scaling. The full arc is the acknowledgement.

## Copy
- Persian first, natural and discreet. One language per screen, Latin tokens in `<bdi>`.
- Approved: `روز پاکی`, `محافظت فعال`, `رکورد: ۵۸ روز`, `۱۹ مسدودشده`, `قفل محافظ تنظیمات`, `حالت ناشناس`, `روند ثبات`, `دکمه اضطراری • کنترل وسوسه`, the wave note.
- Tabs: `داشبورد` · `قفل‌ها` · `آمار` · `تنظیمات`

## Red lines
- No confetti, streak-loss threats or guilt copy. No invented statistics.
- No stacked box-in-box cards, and no milestone information beyond the arc and its track.
- Never use: `پناهگاه شبانه`, `قفل اصطکاک`, `موانع دفع‌شده`, `نبض بهبودی`.
