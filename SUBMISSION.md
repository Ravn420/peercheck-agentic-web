# PeerCheck submission

## Project title and tagline

**PeerCheck — the counter-offer layer for agent sites**

*Rehearse it. Share less. Not yes. Not no. Less.*

## Problem and audience

Agent sites can ask one another for more personal information than a task needs, especially at an early stage such as a rental enquiry. People need a practical way to inspect the ask, offer a less precise answer, and record what stayed withheld before another agent receives anything.

PeerCheck is for people using agent sites, builders publishing interoperable agents, and judges evaluating consent, data minimisation and fail-closed behaviour. It is a static browser app with no account, database or PeerCheck server.

## Workflow

1. Choose a labelled sample or paste an agent site URL.
2. Give exact-origin consent before PeerCheck reads the peer's public manifest and network file. Declining means zero requests.
3. Deterministic checks inspect structure, capabilities, policy, instructions and requested fields.
4. The result is ALLOW, ALLOW-LESS or BLOCK. The model may explain the result but cannot upgrade it.
5. For ALLOW-LESS, the visitor reviews reduced offers and toggles fields. Any share-list change revokes prior proceed consent.
6. A final sharing receipt records offered and withheld fields, counts, origins and the fingerprint of the checked files — ready, not sent; nothing is sent until the visitor approves.
7. Only after explicit proceed consent can the bounded pilot link be released. BLOCK peers are never supplied to the runtime.

The page also provides a one-click Maya demo, a visible agent activity trace, and a public manifest/runtime details panel.

## Agent table

| Agent | Purpose | Input | Output | Failure behavior |
|---|---|---|---|---|
| `peercheck_guide` | Explain the product, workflow and guardrails | Visitor questions and current public context | Grounded guidance and next-step explanations | Does not invent a verdict, claim adoption, or bypass consent; uncertainty is stated |
| `peercheck_vetter` | Expose the deterministic peer-checking capability | A bundled sample or consented peer-check request | Vetting summary, verdict vocabulary, findings and receipt-shaped state | Structural, hostile, unreadable, stale or over-limit input fails closed or becomes an explained finding |
| `risk_analyst` | Explain risks and the reason behind a result | Current checker result and evidence | Human-readable risk explanation, including withheld fields and limitations | Cannot change the deterministic verdict or turn a BLOCK into an approval |
| `handshake_pilot` | Perform the bounded post-approval peer exchange | Only the current eligible peer link, current share list and explicit proceed consent | One read-only pilot exchange and its runtime trace/receipt | Missing consent, stale binding, BLOCK, redirect or failed peer read prevents release/contact |

These are the four roles declared in the shipped network artifacts. The synthetic partner is a self-authored completion demo, not a real partner or adoption evidence.

## Specification and conformance notes

The published files use the Agentic Web manifest/network shape and the pinned MVP Profile 0.2 baseline used by this project. The negotiation surface is also represented by `peercheck-offer/v0.1` draft offer slips and checked vectors, including offer-protocol cases (`node run-vectors.mjs`).

Verification is by command, not a hardcoded count (totals drift as cases are added): run `node tests/run_tests.mjs` and `node run-vectors.mjs` for the current result. The remediation tests cover mapped IPv6 private-address forms, trailing-dot local hosts, predicate-scoped negation, stalled response bodies, bounded deep/wide JSON traversal, default-deny consent, redirected runtime artifacts/bundles, cross-origin artifact refusal, share-toggle outbound enforcement, BYOK cookie removal, anti-framing headers and the narrowed live region.

PeerCheck is deployed live at https://peercheck-agentic-web.pages.dev. Re-run the official full conformance check, including the page check, on the exact submitted URL on submission day before claiming a PASS; an earlier run does not cover later changes. (A 28 Dec 2026 local `--files-only` run was not a full conformance PASS.)

## Interoperability surface

- Public artifacts: `agent-manifest.json`, `peercheck.network.json`, `peercheck_peer.network.json` and `links.json`.
- Declared networks: `peercheck` and `peercheck_peer`.
- Browser-local link shape: `nsdeploy-link/v1`; no imported peers are claimed.
- Read-only action names: `get_peercheck_state`, `check_peer` and `explain_verdict`.
- Cross-origin peer reads use browser CORS and explicit origin-specific consent; the bridge does not proxy arbitrary external URLs.
- The runtime and action modules are browser-local. A public MCP facade is not claimed.
- The offer slip carries asked, offered, withheld and expiry/fingerprint-related state for a bounded handoff; the partner validates the mechanism only.

## Measurable Maya result

Maya's labelled synthetic rental enquiry asks for **7** exact fields. PeerCheck proposes **5 reduced answers ready — not sent**, **withholds 2**, and includes **0 exact values as asked**; nothing is sent until the visitor approves. The synthetic partner manager can then accept less for an inspection enquiry. The values are self-declared examples, not real rental data, and this result is not evidence of adoption.

## Demo video script (under two minutes)

**0:00–0:10 — Opening.** Show the PeerCheck landing page. Say: “PeerCheck is a counter-offer layer for agent sites. It rehearses the ask before personal data is shared.”

**0:10–0:25 — One click.** Click “Try the 60-second demo.” Say: “This is Maya's labelled synthetic rental enquiry. No external site is contacted.” Show the visible activity trace moving through discovery and inspection.

**0:25–0:50 — Decision.** Show the result and the 7 asked / 5 reduced / 2 withheld / 0 exact counts. Say: “Deterministic code decides. ALLOW-LESS offers age band, suburb, relay, first name and income band instead of exact values.”

**0:50–1:10 — Visitor control.** Scroll to the toggles and switch one field off. Show the receipt update and explain: “The share list is visitor-controlled. Changing it revokes prior proceed consent.”

**1:10–1:30 — Receipt and guardrail.** Show the final sharing receipt and withheld fields. Say: “The receipt records what would be shared, what stays withheld, the origins and the checked-file fingerprint. A BLOCK result never releases the peer to the runtime.”

**1:30–1:45 — Interoperability.** Open “View public manifest and runtime details.” Show the four agent names, networks and read-only actions. Mention that the surface is browser-local and does not claim a public MCP facade.

**1:45–1:55 — Close.** Show the test evidence or README. Say: “Tests and vectors run by command from the repo. PeerCheck is live at https://peercheck-agentic-web.pages.dev, and nothing is sent until you approve.”

## Screenshot checklist

- Landing page with title, one-click Maya demo and synthetic label visible.
- Maya result showing ALLOW-LESS and the four measurable counts.
- Agent activity trace showing the gated stages.
- Share/withhold controls with one field changed.
- Final sharing receipt with withheld fields and fingerprint/TOCTOU note.
- Public manifest/runtime details panel showing agents, networks and actions.
- BLOCK hostile sample showing no data sent and runtime not loaded.
- Optional clean-browser local run showing the app served over HTTP, not opened as `file://`.

Do not include API keys, personal data, or browser profiles in screenshots.

## Deployment / pre-submission checklist

- Deployed live at https://peercheck-agentic-web.pages.dev; submit only with Jay's approval.
- Confirm the main entry, manifest, network files, `links.json`, runtime assets and partner artifacts are served at that stable public HTTPS URL.
- Verify JSON/JavaScript/CSS MIME types and do not rely on opening files directly from disk.
- Verify `_headers` is actually applied: CSP, CORS, worker and browser security headers.
- Verify exact-origin consent, redirect rejection, public-target classification and CORS behavior at the deployed host.
- Run the official full browser conformance check, including the page check, with a current browser.
- Re-run `node tests/run_tests.mjs`, `node run-vectors.mjs` and `git diff --check`.
- Capture conformance output and screenshots from the live URL only after verification.
- Update README, evidence and status with observed results; never claim live conformance from local files alone.

## Limitations and non-claims

PeerCheck reads published artifacts, not hidden site behavior. Instruction scanning is heuristic, files can change between rehearsal and call, reduced data is not anonymous, and browser CORS or clean-profile restrictions can make a real peer unreadable. There is no database, account system, proxy or public MCP facade. The synthetic partner is self-authored and does not represent adoption. No Gemini, Hydrogen or other provider inference run is claimed for this submission. No legal or privacy compliance certification is made.

## Open-source contribution

PeerCheck is released under Apache-2.0; see `LICENSE` and `NOTICE`. Builders can reuse `peercheck-negotiate.js`, the negotiation vectors and the draft offer schema, add independent fixtures and conformance tests, improve accessibility and browser coverage, or contribute deployment evidence. Contributions should preserve deterministic authority, explicit consent, fail-closed handling, synthetic-data labels and the distinction between local test evidence and live conformance.
