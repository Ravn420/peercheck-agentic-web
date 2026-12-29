# PeerCheck — the counter-offer layer for agent sites

Rehearse it. Share less. Not yes. Not no. Less.

Before one agent site sends anything to another, PeerCheck rehearses the ask and counter-offers reduced answers that are enough for the purpose — **◐ ALLOW-LESS** first, then **● ALLOW** or **⬣ BLOCK**. Flagship demo: Maya's rental enquiry, 7 asked · 5 reduced answers sent · 2 withheld · 0 exact values as asked sent, accepted less by our labelled synthetic partner manager for an inspection enquiry.

Adopt it: [ADOPTING.md](ADOPTING.md) · Evidence and limits: [EVIDENCE.md](EVIDENCE.md) · Vectors: `node run-vectors.mjs`

Standalone entry built new for the Open Agentic Web Challenge. Synthetic sample peers (good / broken / hostile) are labelled as such. No accounts, no server, no PeerCheck key-handling code: demo mode needs no key, and a visitor key added in AI model settings goes only to the visitor's chosen router. That router must allow browser (CORS) calls: checked 28 Dec 2026, NVIDIA NIM's direct endpoint (`integrate.api.nvidia.com`) returned no CORS allowance, so browser-direct NIM keys are likely blocked — use a CORS-enabled router (for example Otari or OpenRouter) instead.

## Judge-facing walkthrough

The first screen includes a one-click **Try the 60-second demo** control. It runs Maya's labelled synthetic enquiry through the real checker, negotiation controls and receipt without contacting an external site. The shorter tour buttons expose the same three beats: rehearse Maya, accept less, and rehearse a visitor-supplied site.

During a run, the visible **Agent activity** trace shows discovery, capability inspection, ask analysis, decision and approval/release stages. It is a description of the gated page workflow, not a second decision-maker: deterministic code remains authoritative and the assistant cannot upgrade a BLOCK.

After the result, the **Final sharing receipt** shows the current reduced share list, withheld fields, exact-as-asked count, verdict, origins and the fingerprint/TOCTOU boundary. Toggling fields updates the receipt and revokes proceed consent, so the receipt is tied to the current choice rather than a stale result.

The **Agent details & interoperability** panel exposes the public manifest, network names, browser-local linking shape, four agent roles and read-only action names. It also states the boundary plainly: this bundle exposes browser-local runtime actions; it does not claim a public MCP facade.

For a clean local browser run, serve the repository over HTTP rather than opening `index.html` directly. Browser modules, JSON artifacts and cross-origin checks need a real static server and correct MIME types; `python3 -m http.server` is the documented baseline. A clean browser profile may also block pop-ups or provider CORS calls; those are browser/provider conditions, not deployment evidence.

## Run locally

```sh
cd peercheck-agentic-web
python3 -m http.server 8000
# open http://localhost:8000/
```

## How it works

Deterministic code decides; the model only explains.

- `checker.js` — pure, DOM-free checks over fetched artifacts: manifest shape/networks/front_man/hocon, network parse and resolved JSON (no placeholders, no local paths), agent graph (unique, front, reachable), tool references, grounded capability, peer policy, `sly_data` named-fields only, secret-shaped string scan (values never shown), negation-aware instruction elicitation/injection scan, field-ask extraction mapped to exact/coarse/never with counter-offers, SHA-256 fingerprint of the exact files checked, and a withheld-fields receipt. Untrusted traversal is resource-bounded and fails closed at its limits.
- `peer-fetch.js` — the only network code PeerCheck owns. Consent-scoped plain GETs of at most 3 files (manifest + network), credentials omitted, no referrer, 8s per file / 20s total, 5MB cap, https-only public targets with normalized private/loopback rejection (localhost only while PeerCheck itself runs on localhost). Body deadlines remain active through streaming; cross-origin redirects are discarded and need fresh consent; CORS/unreachable peers become findings, not crashes.
- `check-runner.js` — fetch then check, for samples and typed URLs.
- `state.js` — result/peer/consent binding. Checking a new peer replaces the binding and discards proceed consent, so a stale verdict can never supply the wrong peer. The runtime's persisted link and remembered consent are cleared on boot and on every new result.
- `site.js` — mounts the unchanged reference runtime and gates the `peer_under_test` link slot: the peer URL is supplied only for the current ALLOW / ALLOW-LESS result with check consent for that peer and the visitor's explicit proceed consent. BLOCK peers are never supplied.
- `site-actions.js` / `bridge/bridge-actions.js` — read-only actions. `check_peer` runs the real checker on bundled samples; a typed URL is fetched only if consent for that exact origin was recorded on the page (bridge calls never fetch external URLs). The callable `peercheck_peer` network exposes the vetting summary, sample checks and verdict vocabulary to other agent sites.
- `runtime/remote.js` / `runtime/sandbox.js` — runtime artifact and coded-bundle reads reject redirects and verify the final origin before consuming content. The runtime declines remote contact if no consent callback is installed.

### Verdict policy

- **BLOCK** — any hard structural/security failure, a never-share ask with no counter-offer, an unknown sensitive ask, or a peer that could not be read/verified within consent. Fail closed.
- **ALLOW-LESS** — sound peer asking for exact fields with a coarse counter-offer (exact date of birth → age band, street address → suburb, full card → last 4 digits, email → relay/alias, phone → in-app message, full name → first name, precise location → suburb, exact income → income band), or unclassified private fields withheld by default. The receipt lists what was withheld; the visitor can toggle share/withhold per field.
- **ALLOW** — sound peer asking only for coarse fields. Soft warnings (open peer policy, missing description, unreachable helper agent) are listed on the receipt but do not alone change the verdict.

Honest limits: checks see only published manifest/network files, the instruction scan is a heuristic rather than proof of behaviour, and files could change between check and call (TOCTOU) — the receipt fingerprint identifies exactly what was checked.

## Tests

```sh
node tests/run_tests.mjs
node run-vectors.mjs
```

Current local verification: **270 tests passed, 0 failed** and **59 vectors passed, 0 failed** on Node.js v26.0.0. The suite covers the remediation cases as well as negotiation, extraction/negation, elicitation/injection fixtures, structural checker fixtures, bundled sample verdicts, consent/redirect/CORS/size/timeout/private-URL cases, deny = zero requests, stale binding and link-slot gates, runtime default-deny consent, runtime redirected artifact/bundle responses, site/bridge actions, spec-shape validation and secret sweeps.

## Conformance (official Stage 1 script)

```sh
# from a clone of cognizant-ai-labs/agentic-web
node conformance/check_site.mjs http://localhost:8000/ --files-only
node conformance/check_site.mjs https://<live-url>/
```

Local result (28 Dec 2026, header-emulating server): every file check PASS (S2 WARN for loopback http, as expected locally); overall FAIL only because `--files-only` does not run the page check. That is **not a conformance PASS**. The full page check needs Chrome, which is not on the build VM, and a live HTTPS URL. No public URL is invented here, and no live deployment or full HTTPS/browser conformance result is claimed.

## Status

Phases 3–5 are implemented locally (core checker + negotiation, network/runtime/bridge/rehearsal, gated peer exchange). Local tests and vectors pass, but the project is not deployed or submitted. Public repo/hosting and final licence publication await Jay's approval. Remaining before submission: design/a11y polish, authorized Cloudflare staging + production deploy, live artifact/header/CORS verification, full official conformance PASS including the page check, screenshots and Jay's demo video.

## Licence

Apache-2.0 (see LICENSE and NOTICE). `runtime/` is the reference runtime copied unchanged from cognizant-ai-labs/agentic-web at commit `a5efcf5`; see `runtime/README.md` and `runtime/LICENSE.txt`.
