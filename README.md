# PeerCheck — the counter-offer layer for agent sites

Rehearse it. Share less. Not yes. Not no. Less.

Before one agent site sends anything to another, PeerCheck rehearses the
ask and counter-offers reduced answers that are enough for the purpose —
**◐ ALLOW-LESS** first, then **● ALLOW** or **⬣ BLOCK**. Flagship demo:
Maya's rental enquiry, 7 asked · 5 reduced answers sent · 2 withheld ·
0 exact values as asked sent, accepted less by our labelled synthetic
partner manager for an inspection enquiry.

Adopt it: [ADOPTING.md](ADOPTING.md) · Evidence and limits:
[EVIDENCE.md](EVIDENCE.md) · Vectors: `node run-vectors.mjs`

Standalone entry built new for the Open Agentic Web Challenge. Synthetic
sample peers (good / broken / hostile) are labelled as such. No accounts, no
server, no PeerCheck key-handling code: demo mode needs no key, and a visitor
key added in AI model settings goes only to the visitor's chosen router.
That router must allow browser (CORS) calls: checked 28 Dec 2026, NVIDIA
NIM's direct endpoint (`integrate.api.nvidia.com`) returned no CORS
allowance, so browser-direct NIM keys are likely blocked — use a
CORS-enabled router (for example Otari or OpenRouter) instead.

## Run locally

```sh
cd peercheck-agentic-web
python3 -m http.server 8000
# open http://localhost:8000/
```

## How it works

Deterministic code decides; the model only explains.

- `checker.js` — pure, DOM-free checks over fetched artifacts: manifest
  shape/networks/front_man/hocon, network parse and resolved JSON (no
  placeholders, no local paths), agent graph (unique, front, reachable),
  tool references, grounded capability, peer policy, `sly_data` named-fields
  only, secret-shaped string scan (values never shown), negation-aware
  instruction elicitation/injection scan, field-ask extraction mapped to
  exact/coarse/never with counter-offers, SHA-256 fingerprint of the exact
  files checked, and a withheld-fields receipt.
- `peer-fetch.js` — the only network code PeerCheck owns. Consent-scoped
  plain GETs of at most 3 files (manifest + network), credentials omitted,
  no referrer, 8s per file / 20s total, 5MB cap, https-only public targets
  with literal private/loopback rejection (localhost only while PeerCheck
  itself runs on localhost). Cross-origin redirects are discarded and need
  fresh consent; CORS/unreachable peers become findings, not crashes.
  Declining consent means zero contact. DNS rebinding cannot be detected
  from a browser tab; that limit is stated, not hidden.
- `check-runner.js` — fetch then check, for samples and typed URLs.
- `state.js` — result/peer/consent binding. Checking a new peer replaces the
  binding and discards proceed consent, so a stale verdict can never supply
  the wrong peer. The runtime's persisted link and remembered consent are
  cleared on boot and on every new result.
- `site.js` — mounts the unchanged reference runtime and gates the
  `peer_under_test` link slot: the peer URL is supplied only for the current
  ALLOW / ALLOW-LESS result with check consent for that peer and the
  visitor's explicit proceed consent. BLOCK peers are never supplied.
- `site-actions.js` / `bridge/bridge-actions.js` — read-only actions.
  `check_peer` runs the real checker on bundled samples; a typed URL is
  fetched only if consent for that exact origin was recorded on the page
  (bridge calls never fetch external URLs). The callable `peercheck_peer`
  network exposes the vetting summary, sample checks and verdict vocabulary
  to other agent sites.

### Verdict policy

- **BLOCK** — any hard structural/security failure, a never-share ask with
  no counter-offer, an unknown sensitive ask, or a peer that could not be
  read/verified within consent. Fail closed.
- **ALLOW-LESS** — sound peer asking for exact fields with a coarse
  counter-offer (exact date of birth → age band, street address → suburb,
  full card → last 4 digits, email → relay/alias, phone → in-app message,
  full name → first name, precise location → suburb, exact income → income
  band), or unclassified private fields withheld by default. The receipt
  lists what was withheld; the visitor can toggle share/withhold per field.
- **ALLOW** — sound peer asking only for coarse fields. Soft warnings
  (open peer policy, missing description, unreachable helper agent) are
  listed on the receipt but do not alone change the verdict.

Honest limits: checks see only published manifest/network files, the
instruction scan is a heuristic rather than proof of behaviour, and files
could change between check and call (TOCTOU) — the receipt fingerprint
identifies exactly what was checked.

## Tests

```sh
node tests/run_tests.mjs
```

216 tests: negotiation table, extraction/negation false positives,
elicitation/injection fixtures, structural checker fixtures, bundled sample
verdicts (good ALLOW-LESS, broken BLOCK, hostile BLOCK), injected-fetch
consent/redirect/CORS/size/timeout/private-URL cases, deny = zero requests,
stale-binding and link-slot gate, site/bridge actions, spec-shape
validation, secret sweep.

## Conformance (official Stage 1 script)

```sh
# from a clone of cognizant-ai-labs/agentic-web
node conformance/check_site.mjs http://localhost:8000/ --files-only
node conformance/check_site.mjs https://<live-url>/
```

Local result (28 Dec 2026, header-emulating server): every file check PASS
(S2 WARN for loopback http, as expected locally); overall FAIL only because
`--files-only` does not run the page check. That is **not** a conformance
PASS. The full page check needs Chrome, which is not on the build VM, and a
live https URL.

## Status

Phases 3–5 implemented locally (core checker + negotiation, network/runtime/
bridge/rehearsal, gated peer exchange). Not deployed, not submitted. Public
repo, hosting and final licence publication await Jay's approval. Remaining
before submission: design/a11y polish, security hardening pass, Cloudflare
staging + production deploy, live conformance PASS including page check,
screenshots and Jay's demo video.

## Licence

Apache-2.0 (see LICENSE and NOTICE). `runtime/` is the reference runtime
copied unchanged from cognizant-ai-labs/agentic-web at commit `a5efcf5`;
see `runtime/README.md` and `runtime/LICENSE.txt`.
