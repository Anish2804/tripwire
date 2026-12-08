# UI notes

What the frontend upgrade (UI Phases 0–6, December 2026) changed, why, and what it traded away. It covers the
presentation layer only (`app/`). Nothing under `programs/`, `keeper/`, the program tests, the server's
transaction builders (`app/src/server`) or the deploy scripts changed. Measurements are in `docs/PERF_REPORT.md`
and decisions in `docs/DECISIONS.md` (D92–D96).

## Design tokens

CSS variables in `app/src/app/globals.css`, stored as RGB triplets and mapped to Tailwind colours in
`app/tailwind.config.ts` (`rgb(var(--x) / <alpha-value>)`, so opacity modifiers work).

| Token | Use | Light | Dark |
|---|---|---|---|
| `wash` | page background | 247 246 242 | 20 19 18 |
| `paper` | cards, inputs | 255 254 251 | 29 28 26 |
| `ink` | main text, primary button | 28 27 25 | 237 235 230 |
| `sub` | secondary text | 87 83 77 | 168 163 154 |
| `line` | dividers, card borders | 222 218 210 | 56 54 50 |
| `edge` | form and ghost-button borders (≥ 3:1) | 138 133 124 | 122 117 108 |
| `brand` | links, focus ring | 30 64 175 | 147 170 245 |
| `up` / `upbg` | rise, gains, "holds", success | 6 118 71 / 232 245 237 | 74 201 140 / 22 48 35 |
| `down` / `downbg` | drop, losses, refusals, Revoke | 180 35 24 / 253 236 234 | 255 128 112 / 58 28 25 |
| `warn` / `warnbg` | stale data, expensive strike | 138 75 0 / 253 243 225 | 240 182 80 / 56 42 18 |

- **Contrast:** every text colour is at least 4.5:1 on `paper`, `wash` and its own tinted background in both
  themes. axe (WCAG 2.0/2.1 A + AA) reports 0 violations on 7 views in light and dark.
- **Colour is never the only signal:** direction is shown with an arrow and a word (↓ Drop, ↑ Rise). Status pills
  have an icon and a word. Links inside text are underlined.
- **Theme:** dark by default (D113); light if the user picks it with the header toggle (saved in
  localStorage `theme`). An inline script in `layout.tsx` sets `data-theme` before the first paint, so the page
  never flashes the wrong theme.
- **Type and numbers:** system fonts for text; headings (h1/h2, `font-display`) use one self-hosted face, Space
  Grotesk 500 latin (13,312 bytes, OFL, `app/public/fonts/`), preloaded with `font-display: optional` so it can
  never shift layout or delay first paint (a slow first visit keeps the system font for that view). Numbers are tabular.
- **Components:** `.btn`, `.btn-primary`, `.btn-ghost`, `.input`, `.card`, `.pill`, `.label`. Buttons and
  inputs are at least 44 px tall. Shared React pieces live in `app/src/ui/kit.tsx`: Cost, Skeleton,
  InlineStatus, Stepper, ExplorerLink (five unused ones were removed in the submission polish).
- **Motion:** none except short transforms on chart labels. `prefers-reduced-motion` turns them off.

## Decisions

- **Wallet code loads on intent (Phase 1).** The wallet adapter and web3.js (about 150 KB) are no longer part of
  every page. They load when the user shows intent: hovering or pressing a wallet button, or an earlier connection
  to reconnect. JS per route went from about 284 KB to 137–141 KB.
- **No layout shift anywhere (Phases 1–5):**
  - Space is reserved for data that arrives later.
  - Labels that change length have a fixed width.
  - Chart labels move with CSS transforms, not `top`.
  - CLS was 0 in all 60 Lighthouse runs of every gate after Phase 1.
- **Costs are rounded up, never down.** Display helpers (`fmt6Up`, `tusdcUp`, `Cost`) round costs and fees up. A
  loss is rounded up and a gain down. All money is bigint; `scripts/test_format.ts` (part of `npm run verify`)
  checks this.
- **The chart is our own SVG (Phase 2), not a library.** It is drawn from Pyth prices the page already fetches (kept
  for this tab in sessionStorage, LIVE data only, 2 h). Left of "now" it shows only prices this tab has seen, labelled
  "collecting…" until it has some. It shows no invented history.
- **Countdowns tick once a minute, not once a second.** A per-second countdown doubled idle CPU through repaints.
  New buys close 10 minutes before expiry, so seconds add nothing.
- **The default strike is the closest one with model touch odds under 30%.** Before, the default could cost about 78%
  of the payout.
- **`/` is a Server Component with live numbers (Phase 3).** It revalidates every 60 s, uses the existing 30 s
  server cache, and is labelled LIVE or SNAPSHOT with the time read. If nothing can be read, the strip is left out.
- **Transaction progress is shown, not hidden (Phase 4).** Review (server simulation) → Sign → Send → Confirmed,
  driven by the real progress messages of `buildSignSend`, and it stays on screen after success or failure. Revoke
  shows its browser-only path. There are no toasts that disappear.
- **Balances are checked before the wallet opens (Phase 4).** One read per Buy press, through the wallet's own
  devnet connection. If the wallet can't pay, it gets a plain-English reason with a faucet link.
- **Revoke is always visible on `/guard`** and works without the Tripwire server: the wallet signs and the browser
  sends the transaction to devnet itself.
- **Layout by width (Phase 5):** `/positions` shows one column of cards on phones, two columns from 640 px, and the
  table from 1024 px. Columns of the `/proof` tables stack on phones. `perf/responsive.mjs` checks 36 views; the
  screenshots are in `docs/screens/`.
- **One time format, UTC (D120).** `utcTime` in `shared/format.ts` ("Dec 8, 15:15:39 UTC") on every page, so a
  judge in any time zone reads the same time as Solscan, and server and browser render the same text.
- **One name per side (D120).** Drop / Rise in every label (`sideName`); `Down` / `Up` stay only in code and on chain.
- **Links carry the choice (D119).** A home "Live terms" row opens `/trade?series=<address>` on that exact shield.
- **Who owns what is always labelled (D121).** Project wallets carry their label; any other owner is a "user wallet"
  and counted as an outside wallet. The outside-wallets tiles come last in the live numbers, after the ones that
  show the program working.

## Trade-offs and known limits

- **`/` LCP is worse than the baseline: about 760 ms against 634 ms on mobile, 211 ms against 171 ms on desktop.**
  - The baseline `/` was a near-empty page that redirected to `/trade` in the browser (baseline `/trade` LCP was
    1843 ms). The new `/` is a real page and gets the same first-paint time as every route: HTML plus one 5 KB
    (gzip) stylesheet under Lighthouse's simulated slow 4G.
  - Inlining the CSS would lower it. Next 14.2's `optimizeCss` (critters) runs only in the Pages Router renderer
    (`next/dist/server/render.js`, `postProcessHTML`), not for App Router pages, so it was not used. Inlining CSS by
    hand around Next's CSS pipeline would risk loading the CSS twice.
- **The wallet's network can't be detected.** The Solana wallet adapters don't expose which cluster a wallet is set
  to. The app says in words that the wallet should be on Devnet, and it flags a wallet with no devnet funds at all.
  [UNVERIFIED] the exact warning each wallet shows when it previews a devnet transaction while set to mainnet.
- **Not tested with a real wallet extension:** the Phase 4 stepper and balance check run in front of the same
  `buildSignSend` path as before. A buy with Phantom or Solflare still has to be done by hand.
- **Price history on the chart is per tab.** A fresh tab starts empty ("collecting…") rather than calling a history
  API: there was to be no new data source and no change to how often the app calls any API.
- **The header wraps to two lines at 768 px.** This was left as is; nothing overflows.
- **Lighthouse noise on this machine:** an unrelated Docker container's periodic health check makes some single
  runs score lower (TBT spikes). Medians are reported, and the run's load average is noted for each gate.
