# Prompt 01 — Phase 1A: DXE Stage 2 Cross-Domain Research & Live Taste Calibration

Copy and send this prompt after Phase 0 passes cleanly:

---

```text
Read `docs/PROJECT-HANDBOOK.md` and `.agents/skills/digital-experience-engineering/SKILL.md` along with:
- `.agents/skills/digital-experience-engineering/references/surface-profiles.md` (§4 Capacitor Mobile)
- `.agents/skills/digital-experience-engineering/packs/pack-ui-craft.md`
- `.agents/skills/digital-experience-engineering/references/visual-assets-and-rtl.md`
- `.agents/skills/digital-experience-engineering/references/creative-research.md`
- `.agents/skills/digital-experience-engineering/references/prototype-and-taste-loop.md`

Execute DXE Stage 2 for ShieldStrike (bilingual Persian-first RTL + English LTR):
1. Perform a brief, unrestricted cross-domain creative research sweep on `https://21st.dev/` and `https://ui.aceternity.com/components` to gather transferable mobile layout, tactile card, progress ring, and friction-challenge principles (do NOT create research reports or standalone reference demo builds).
2. Build an isolated dev-only live preview harness (`/_preview`, guarded by `import.meta.env.DEV` so it is excluded from production builds) showcasing **2 genuinely distinct original mobile directions** designed for `390x844` viewports, with a neutral bottom floating switcher:
   `[ Direction A: <Descriptive Name> | Direction B: <Descriptive Name> ]` + `[ FA | EN ]`
3. Both directions must render realistic bilingual content for:
   - **Primary Dashboard:** Live clean-streak counter (`tabular-nums`), protection status shield (`AccessibilityService` + `DeviceAdmin`), milestone progress, and a prominent Panic Button.
   - **Random Friction Lock Screen:** A 150-character non-copyable random challenge with tactile progress feedback and zero layout shift (`<= 2px`) on mismatch error.
4. Enforce `pack-ui-craft.md` strictly: crisp `120–220ms` feedback, no `ease-in`, no `scale(0)` entrances, `>= 44x44px` touch targets, CSS logical properties (`ms-*`, `me-*`, `ps-*`, `pe-*`), `letter-spacing: 0` for Persian, and `<bdi>` isolation for Latin tokens.
5. Start the Vite dev server, share the local `/_preview` URL with a concise 2-line trade-off summary of Direction A vs Direction B, and ask me 4–5 surgical Taste Calibration questions so I can approve the final direction and we can lock `docs/DESIGN-DIRECTION.md` (<= 60 lines). Do NOT build the full production screens until I answer.
```
