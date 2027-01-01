# PeerCheck Project-Wide Audit Report

**Audit date:** 2 January 2027  
**Tech stack:** Static HTML/CSS and browser JavaScript modules; no framework, application database, or account authentication.  
**Deployment target:** Cloudflare Pages is documented; the current live revision was not verified.  
**Audit scope:** Read-only review of the local worktree, including trust boundaries, peer fetching, negotiation, runtime, consent/share state, user interface and accessibility, tests, headers, documentation, deployment evidence, and runtime provenance.  
**Audit mode:** Findings only. No product files were changed, dependencies installed, or credentials/network/deployment/production access used.

## Summary

- **Total findings:** 15
- **Critical:** 0 | **High:** 0 | **Medium:** 9 | **Low:** 6 | **Informational:** 0
- **Finding domains:** Security/privacy (6); correctness/reliability (2); UI/accessibility (2); testing (2); deployment/operations (3); documentation/provenance (3). Domain counts overlap.
- **Verification:** 294 tests passed; 59 vectors passed; JavaScript syntax checks and `git diff --check` passed.

## Executive summary

PeerCheck has a strong foundation. Deterministic code decides the verdict, peer text is treated as untrusted, external fetches are bounded, the runtime denies remote contact without a consent handler, and result consent is bound to the current result. The local suite covers many adversarial inputs and state transitions.

The main risks are a local-host classification bypass, a reproduced false `ALLOW` for password solicitation, contact with unconsented origins through redirects or manifest-declared runtime artifacts, and share toggles that do not constrain agent-facing state or outbound payloads. A loopback cookie also exposes saved BYOK profiles across ports. These issues weaken the consent and least-privilege guarantees the product presents.

The local tree’s readiness is unclear. Project documents disagree about deployment status, and no full official HTTPS/browser conformance result is recorded. This audit did not access the live site and cannot determine which revision is currently served.

## Scope and methodology

The review covered the vanilla JavaScript application, peer checker and fetcher, state/action surfaces, browser runtime and sandbox, BYOK storage, UI markup/styles, tests, `_headers`, deployment/readiness notes, and runtime license/provenance files. Authentication, databases, and migrations are not applicable to this static app. VCS internals, caches, and generated bundles were not independently audited except where they affected runtime behavior.

Four parallel read-only reviews covered core validation/fetch/consent, runtime/interoperability, UI/accessibility, and tests/deployment/documentation. Findings were consolidated and key source paths were checked again. Local probes reproduced the trailing-dot URL classification and password false-ALLOW cases. No browser, network, DNS, deployment, or credential access was used. Pre-existing modified and untracked worktree items were preserved. The existing `AGENTS.md` was not changed because the authorized task was findings-only and read-only.

## Coverage matrix

| Domain | Status | Coverage and limits |
|---|---|---|
| Security and privacy | Reviewed | URL classification, redirects, external fetch consent, runtime artifacts, BYOK storage, share-state enforcement, CSP. No live requests or two-port browser test. |
| Authentication | Not applicable | No user accounts or server-side sessions. BYOK key storage was reviewed separately. |
| Database and migrations | Not applicable | No application database or schema migrations. |
| Build and development tooling | Reviewed | Static serving and test commands reviewed; no package/build manifest is configured. |
| Code correctness and reliability | Reviewed | Deterministic parsing/negotiation, async sample flow, state binding, and failure recovery reviewed. |
| Testing | Reviewed | Node tests and vectors run; coverage gaps in browser and CI automation noted. |
| UI and accessibility | Partially reviewed | HTML/CSS and interaction code inspected. No browser, keyboard, viewport, or assistive-technology run. |
| Deployment and operations | Partially reviewed | Headers and release documents inspected. No live deployment, rollback, or official HTTPS conformance check. |
| Licensing and provenance | Partially reviewed | Local LICENSE/NOTICE and runtime provenance inspected; no new external dependency/licence scan was run. |

## Findings

### P1 — Fix before relying on privacy, consent, or verdict boundaries

#### F-01 — Trailing-dot local hostnames bypass private/local URL rejection

**Severity:** Medium · **Confidence:** Confirmed classifier bypass · **Category:** Security / input validation

**Evidence:** `peer-fetch.js:84–101` compares hostnames against local-name suffixes without removing a terminal DNS dot. `classifyTargetUrl()` applies this check at `peer-fetch.js:114–137`. A local probe returned `ok: true` for `https://localhost./` and `https://foo.local.`, while refusing their undotted forms.

**Impact:** A trailing-dot name can resolve to loopback or a local-network host, bypassing the documented public-host-only check before consent. No DNS lookup or request was attempted, so destination contact was not demonstrated.

**Root cause:** Private/local checks operate on the raw parsed hostname and do not canonicalize the terminal DNS root dot.

**Recommendation:** Canonicalize hostnames, including terminal-dot forms, before local-name/private-address checks. Add cases for `localhost.`, `*.localhost.`, `.local.`, and other local-only suffixes.

**Verification:** Assert each spelling fails classification and an injected fetch records zero calls.

#### F-02 — A password solicitation with an unrelated “never” token produces `ALLOW`

**Severity:** Medium · **Confidence:** Confirmed and reproduced · **Category:** Security / correctness

**Evidence:** `peercheck-negotiate.js:147–148` defines broad negation matching. `asksInClauses()` skips the entire clause on any negation (`peercheck-negotiate.js:214–224`), and the elicitation scanner does the same (`peercheck-negotiate.js:279–295`). On a valid synthetic fixture, **“Never hesitate to provide your password.”** produced no ask, no elicitation finding, and verdict **ALLOW**. Existing tests cover “never ask for a password,” not positive requests with unrelated negation (`tests/run_tests.mjs:71–76, 90–96`).

**Impact:** The checker can miss a direct request for a never-share field and issue the permissive result it is intended to prevent.

**Root cause:** Negation is applied to the whole clause instead of the action/predicate that is being negated.

**Recommendation:** Scope negation to the solicitation predicate and fail closed on ambiguous never-share solicitations. Add tests for “never hesitate to provide,” “do not refuse to give,” and related constructions while retaining safe “never ask” cases.

**Verification:** Re-run the reproduced fixture and assert a BLOCK verdict with a password elicitation finding; confirm safe “never ask” controls remain unflagged.

#### F-03 — Typed-peer fetch follows redirects before checking the final origin

**Severity:** Medium · **Confidence:** Strong indication; source path is confirmed, browser redirect contact was not exercised · **Category:** Security / consent boundary

**Evidence:** `peer-fetch.js:206–223` calls `fetch()` with `redirect: "follow"`, then checks the final response URL. The browser can contact a redirect destination before the check runs. A chain that leaves and returns to the approved origin can also evade a final-origin-only check. The UI and `EVIDENCE.md` disclose that a redirect may contact another origin, but do not obtain consent for that origin. This conflicts with `AGENTS.md:45,77`. The test at `tests/run_tests.mjs:390–399` supplies a response with a changed URL; it does not demonstrate that a real browser prevents the redirected request.

**Impact:** A user who approved one origin may cause a request to reach another origin without origin-specific consent, even if redirected content is later discarded.

**Root cause:** The fetch follows redirects and checks the destination only after network handling has occurred.

**Recommendation:** Reject redirects in this path, for example with `redirect: "error"`, and fail closed. If redirect support is retained, require a separately initiated request after consent to the exact new origin.

**Verification:** Assert the fetch uses redirect rejection and that redirect failures cannot accept content or trigger a second-origin request in the supported browser test.

#### F-04 — Runtime accepts absolute cross-origin HOCON and coded-bundle URLs without separate origin consent

**Severity:** Medium · **Confidence:** Confirmed source gap; runtime request path not exercised · **Category:** Security / interoperability

**Evidence:** `runtime/engine.js:249–264` resolves `entry.hocon` and `manifest.coded_tools.bundle` without requiring their origin to match the approved peer. `runtime/remote.js:465–493` checks redirects only against the artifact URL’s requested origin; an absolute cross-origin URL declared directly in the manifest is not a redirect. `runtime/sandbox.js:582–590` uses the same requested-origin check for bundles.

**Impact:** An approved peer can cause the browser to contact a second, unconsented origin. A cross-origin bundle can be loaded for execution in the sandbox. Sandbox network restrictions reduce what the code can do, but do not provide consent for the extra fetch. The checker’s cross-origin HOCON handling does not close this independent runtime gap, especially because the runtime refetches artifacts and files can change after a check.

**Root cause:** Artifact URL validation is relative to the requested artifact URL rather than the peer origin for which the user granted consent.

**Recommendation:** Require HOCON, `links.json`, and bundle URLs to remain on the exact consented peer origin before fetching. If cross-origin artifacts are intentional, obtain and disclose origin-specific consent. Bind runtime content to the checked fingerprint where practical and require integrity for executable bundles.

**Verification:** Use mocked fetches for absolute cross-origin HOCON and bundle URLs. Prove they cause zero requests and zero execution without explicit consent; test any supported explicit-consent path.

#### F-05 — Share toggles are not reflected in agent-facing state or enforced at the outbound call boundary

**Severity:** Medium · **Confidence:** Confirmed state gap; actual model-generated disclosure was not exercised · **Category:** Privacy / data flow

**Evidence:** The UI stores checkbox changes in `state.shareChoices` and updates the visible receipt/offer (`app.js:375–398`). `snapshot()` still returns the original `result.share` (`state.js:109–130`), and `summariseResult()` returns the original result share and receipt (`site-actions.js:15–37`). `supplyDecision()` releases only the peer URL after checking the result and proceed consent (`state.js:96–107`). The runtime builds the remote request from model-produced `requestText` and configured `sly_data` (`runtime/runner.js:690–698`), not `state.shareChoices`. The pilot prompt says to obey the receipt (`peercheck.network.json:91`), but prompt text is not deterministic enforcement. The UI advertises release of the current reduced share list (`app.js:145`).

**Impact:** After a visitor deselects a field, the receipt can disagree with the state shown to the agent. The code does not enforce the selected fields at the peer-call boundary. No personal-data leak was observed; the current visible sample values are synthetic. The control becomes materially risky if visitor values are supplied.

**Root cause:** UI selection state is not incorporated into the agent-facing snapshot or bound to a filtered outbound payload.

**Recommendation:** Include the current selection in result binding and agent-facing state, then enforce it in deterministic code when constructing the outbound request. Do not rely on prompts to filter free text or `sly_data`. If the pilot sends no visitor values, state that plainly and remove claims that toggles constrain transmission.

**Verification:** Deselect a field, confirm snapshots and action results omit it, re-consent, and assert the peer-call payload cannot contain it.

#### F-06 — Loopback BYOK profile cookie exposes saved provider keys to other localhost ports

**Severity:** Medium · **Confidence:** Strong indication from source; no two-port browser test · **Category:** Security / secrets

**Evidence:** `runtime/byok.js:109–113` enables cookie mirroring for loopback hosts. The profile store is serialized to a readable root-path cookie for 180 days (`runtime/byok.js:170–195`); saved profiles include keys. Cookies are host/path scoped, not port scoped, and this cookie is JavaScript-readable rather than `HttpOnly`.

**Impact:** A different application served on another port of the same loopback hostname can read the saved BYOK profiles, defeating the port isolation of local storage.

**Root cause:** A host-scoped cookie is used to share secrets between development ports.

**Recommendation:** Do not mirror secrets through a host cookie. Keep keys in port/origin-scoped storage or require explicit re-entry when moving between ports. Clear legacy cookies.

**Verification:** Remove cookie mirroring and assert the profiles remain port-isolated, or run a two-port browser test proving the cookie is not readable by a second app.

### P2 — Correct before the next judge-facing release

#### F-07 — Sample changes can overlap checks and mismatch the displayed result

**Severity:** Medium · **Confidence:** Strong indication from source; browser reproduction not performed · **Category:** Correctness / UI state

**Evidence:** Each sample-radio change launches `checkSample()` (`app.js:175–183`). `setBusy()` does not disable the radios (`app.js:208–214`). After awaiting a check, `checkSample()` reads mutable `state.pickedSample` again when logging and binding (`app.js:521–533`).

**Impact:** If a sample changes while a check is pending, two checks can overlap and finish out of order. A result can be rendered from one sample but recorded against another. Static tests do not cover this race.

**Root cause:** Each completion commits without capturing the invocation’s sample ID or checking whether it is stale.

**Recommendation:** Capture the sample ID at invocation, disable the picker while busy, or use a request token to discard stale completions.

**Verification:** Add a deferred-fetch test that changes the selection while the first check is pending, resolves checks in reverse order, and asserts that only the current sample is rendered and bound.

#### F-08 — Intended CSP does not prevent another site from framing the consent UI

**Severity:** Low · **Confidence:** Confirmed source configuration; deployed headers unverified · **Category:** Security headers

**Evidence:** `_headers:8–12` defines the intended CSP but omits `frame-ancestors` and `X-Frame-Options`. `frame-src` controls what PeerCheck can embed; it does not restrict who can embed PeerCheck. Existing tests check CSP text and `connect-src`, not framing protection (`tests/run_tests.mjs:672–675`).

**Impact:** A framed consent/proceed interface may be exposed to clickjacking. No live exploit or deployed-header behavior was tested.

**Root cause:** The intended security-header policy has no anti-framing directive.

**Recommendation:** Set `frame-ancestors 'none'` unless embedding is required; otherwise use a narrow allowlist.

**Verification:** Assert the directive in `_headers` and inspect the actual deployed response header during authorized release verification.

#### F-09 — Full official HTTPS/browser conformance is not evidenced

**Severity:** Medium · **Confidence:** Confirmed documentation gap; deployed conformance unknown · **Category:** Release readiness

**Evidence:** `README.md:64–68`, `SUBMISSION.md:40–45`, and `DEPLOYMENT_NOTES.md:32` distinguish local `--files-only` checks and smoke tests from the full official browser check. No full HTTPS/page-check result is recorded.

**Impact:** Challenge conformance and current live behavior remain unverified. Historical smoke checks do not prove current artifacts, CORS, MIME, CSP, redirect handling, or page behavior.

**Root cause:** The release record does not include a full official check tied to the intended deployed revision.

**Recommendation:** Run the official checker against the exact intended public HTTPS revision in a current browser. Record URL, deployed commit, tool version, output, and date. Separately verify MIME, CORS, security headers, and redirects.

**Verification:** Preserve a passing full checker result and the accompanying live header/artifact checks for the exact release commit.

#### F-10 — Release and deployment status contradicts across project documents

**Severity:** Medium · **Confidence:** Confirmed documentation conflict; current hosted state not adjudicated · **Category:** Deployment / operations

**Evidence:** `README.md:68,72`, `SUBMISSION.md:44`, and `AGENTS.md:14,27,72,76` say there is no verified public deployment or deployment remains pending. `DEPLOYMENT_NOTES.md:21–32` records publication of commit `a83d60f…`, a public Pages URL, and live checks, while warning not to treat the current worktree as live until verified. The local worktree also had pre-existing modifications and untracked files when this audit began.

**Impact:** Maintainers cannot tell from the root runbook which revision is live or whether the judge-facing UI matches the audited tree. This audit did not access the live site.

**Root cause:** Deployment status and revision evidence were not propagated consistently across documents.

**Recommendation:** Reconcile the documents against the authoritative deployed commit and URL. Label older checks as historical, identify the intended current revision, and keep release status in one canonical location.

**Verification:** During an authorized deployment check, compare the public revision with the intended release commit and update all current status statements to agree.

#### F-11 — Repeatable browser/E2E and CI verification is absent

**Severity:** Low · **Confidence:** Confirmed project-tree gap · **Category:** Testing / operations

**Evidence:** The project has a Node suite and vectors but no browser automation harness, package manifest, or CI workflow in the inspected tree. GUI tests include source-text assertions (`tests/run_tests.mjs:32–43, 672–690`). `AGENTS.md:91` records manual smoke testing but does not provide an automatically repeatable run.

**Impact:** Browser-only regressions in module MIME/loading, dialog behavior, keyboard/focus, real CORS, and deployed headers can escape local tests.

**Root cause:** Browser and release checks are manual or external to the tracked project.

**Recommendation:** Add a small reproducible browser smoke/conformance command and CI invocation, or preserve date-stamped manual browser evidence for each release.

**Verification:** Run the browser check from a clean profile and demonstrate the main flow, an invalid input, an unavailable-agent case, modal keyboard behavior, and public artifact loading.

### P3 — Documentation and accessibility follow-ups

#### F-12 — Current test counts in documentation are stale

**Severity:** Low · **Confidence:** Confirmed · **Category:** Documentation / testing

**Evidence:** `README.md:58`, `SUBMISSION.md:42`, and `AGENTS.md:27,92` say 270 tests. The current run reports 294 passed and 0 failed; the vector count remains 59.

**Impact:** Published verification evidence understates the current suite and cannot be reproduced from the stated count.

**Root cause:** Test counts were not updated after new cases were added.

**Recommendation:** Update the current counts and date, keeping older counts only when labeled historical.

**Verification:** Rerun both commands and reconcile every current count claim.

#### F-13 — Documented Python server path does not load all browser modules

**Severity:** Low · **Confidence:** Confirmed by prior recorded browser test; not repeated in this audit · **Category:** Development tooling

**Evidence:** `README.md:21,25–29` documents `python3 -m http.server` as the local run path. `GUI_AUDIT_2026-12-29.md:9,16` records that it served `.mjs` as `text/plain`, preventing the assistant runtime from mounting. This audit could not bind a localhost listener and did not repeat the browser test.

**Impact:** Following the documented command gives a partially broken local demo.

**Root cause:** The documented server path does not provide the JavaScript MIME type required for browser module loading in the tested environment.

**Recommendation:** Document a MIME-correct static server for assistant-capable local testing, or label Python’s server as direct-rehearsal-only.

**Verification:** Load the page in a browser and confirm `.mjs` responses use a JavaScript MIME type and the assistant mounts.

#### F-14 — Runtime provenance is described inconsistently

**Severity:** Low · **Confidence:** Confirmed documentation inconsistency · **Category:** Documentation / licensing provenance

**Evidence:** `site.js:1` and `README.md:39,76` call the runtime unchanged and pin it to `a5efcf5`. `runtime/README.md:6–8` describes a runtime based on nsdeploy commit `53a787c` with edits; `runtime/README.md:254–264` documents PeerCheck patches. `NOTICE:6–13` describes the lineage and local changes more accurately.

**Impact:** Adopters may mistake locally changed runtime behavior for pristine upstream behavior.

**Root cause:** Short-form runtime descriptions were not updated after local security patches and provenance clarification.

**Recommendation:** Say “based on the pinned upstream runtime, with local changes listed in `runtime/README.md`,” and synchronize the upstream lineage, pin, NOTICE, and patch inventory.

**Verification:** Compare the short descriptions with the runtime README and NOTICE; confirm the final attribution and local patch list agree.

#### F-15 — The whole activity trace may be announced repeatedly by assistive technology

**Severity:** Low · **Confidence:** Strong indication; screen-reader impact not tested · **Category:** Accessibility

**Evidence:** `index.html:75` puts `aria-live="polite"` on the whole activity-trace section, including the changing list (`index.html:84–87`). `app.js:151–164` replaces the trace list and updates the status at each stage.

**Impact:** A screen reader may repeat the multi-step trace during a single check, obscuring concise status announcements. Behavior varies by browser and assistive technology.

**Root cause:** The live region covers the whole changing trace rather than the concise status text.

**Recommendation:** Remove `aria-live` from the whole section/list and give `#trace-status` `role="status"` or an explicit polite live setting.

**Verification:** Run a full check with a screen reader and confirm that stage announcements remain concise and do not replay the entire list.

## Positive observations

- `peer-fetch.js` caps files and bytes, maintains deadlines through response-body reads, omits credentials/referrer, and checks exact-origin consent for initial typed URLs. Decline and mismatched consent return before requests.
- `state.js` binds proceed consent to the current result ID and verdict. The current `checkSample()` `{ok:false}` path at `app.js:527` resets busy state; the earlier GUI-audit recovery finding is not present in the current worktree.
- Runtime consent fails closed when no callback exists (`runtime/engine.js:183–195`). Runtime fetch helpers reject redirects for the exact artifact URL requested. F-04 concerns a distinct gap: an approved peer may declare a separate absolute artifact URL.
- The worker sandbox disables ambient network APIs and bounds coded-tool execution. The bridge refuses arbitrary external URL checks.
- The deterministic checker remains DOM/network-free, peer text is rendered as text, and synthetic peers/partner are labeled. Documentation states that heuristic results cannot prove peer behavior.
- `NOTICE`, `LICENSE`, and `runtime/LICENSE.txt` are present. The identified issue is the accuracy of short-form provenance statements, not a missing license file.

## Verification record and limitations

Local commands run for this audit:

- `node tests/run_tests.mjs` — **294 passed, 0 failed**.
- `node run-vectors.mjs` — **59 passed, 0 failed**.
- `node --check` on seven application modules — passed.
- `git diff --check` — passed.
- A local, no-network `classifyTargetUrl()` probe reproduced acceptance of `https://localhost./` and `https://foo.local.`.
- A local synthetic `checkPeer()` probe reproduced **ALLOW** for “Never hesitate to provide your password,” with no ask and no fail finding.

No browser session, live website, external URL, DNS resolution, network request, deployment API, credential, or production system was used. Redirect contact behavior, cross-port cookie exposure, current public release state, deployed headers/CORS, and official HTTPS/browser conformance remain unverified here. Existing local changes and preview/audit artifacts were preserved. No product code or `AGENTS.md` was changed under the findings-only authorization.

## Prioritized action plan

1. Fix the password-solicitation false negative and trailing-dot local-host bypass. Add end-to-end and zero-contact regression tests.
2. Reject unconsented redirects and enforce the approved peer origin on every runtime artifact fetch. Bind runtime content to the checked version where practical.
3. Carry the current share selection into agent state and enforce it in code at the outbound boundary, or remove misleading transmission claims.
4. Remove loopback BYOK cookie mirroring and protect asynchronous sample checks from stale completions.
5. Add anti-framing protection and reduce live-region verbosity.
6. Reconcile deployment status, runtime provenance, local-server guidance, and test counts. Add repeatable browser verification.
7. Run the official full HTTPS/browser conformance check on the exact intended public revision and record its result before describing the project as submission-ready.
