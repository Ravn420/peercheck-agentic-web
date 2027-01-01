# PeerCheck Remediation Plan

**Plan date:** 2 January 2027  
**Goal:** Resolve all 15 findings in `PROJECT_AUDIT_2027-01-02.md`, verify the current local worktree, and establish clear evidence for the intended public release without publishing or accessing production until separately authorized.  
**Priority order:** Prevent unconsented contact and incorrect permissive verdicts first; then enforce data choices; then close UI and release-evidence gaps.

## Success criteria

The remediation is complete when:

1. Trailing-dot local names are rejected before consent; redirected and manifest-declared cross-origin artifacts cannot be contacted or executed without explicit origin consent.
2. Password solicitations with negated or idiomatic wording are caught without breaking safe “never ask” cases.
3. The visitor’s current share selection is reflected in agent state and enforced by deterministic code at the outbound boundary, or the interface is changed to stop promising that behavior.
4. Saved BYOK keys are no longer mirrored to a port-shared cookie.
5. Overlapping sample checks cannot commit stale or mismatched results; browser tests cover the consent/dialog flow, accessibility status, and main rehearsal paths.
6. The local runbook, test counts, runtime provenance, and deployment status agree with the verified state.
7. The official full HTTPS/browser conformance check passes against the exact intended public revision, and its result is recorded. Production publishing or inspection requires separate user authorization.

## Scope and constraints

**In scope:** All findings F-01 through F-15, regression tests, browser verification, project documentation updates, and a release-readiness record.

**Out of scope for this plan’s creation:** Product-code changes, dependency installation, network access, deployment, external account use, and live production verification. This plan does not authorize those actions.

**Starting condition:** The audit found pre-existing modified and untracked files. The next implementation pass must preserve them, identify which changes are user work, and avoid cleanup or overwrite. Prior local checks were 294 tests and 59 vectors passing; treat them as the baseline, not proof of browser or deployed behavior.

**Effort bands:** S = bounded edit plus focused tests; M = several code paths or a new test surface; L = cross-cutting contract/design work. These are relative estimates, not calendar commitments.

## Finding-to-milestone map

| Finding | Remediation area | Milestone | Relative effort |
|---|---|---:|---:|
| F-01 | Canonicalize local/private hostnames | 2 | S |
| F-02 | Scope negation to the soliciting predicate | 3 | M |
| F-03 | Reject peer-fetch redirects before a second origin is contacted | 2 | S |
| F-04 | Enforce peer-origin policy on all runtime artifacts | 2 | M |
| F-05 | Bind share choices to agent state and enforce outbound data | 3 | L |
| F-06 | Remove loopback cookie sharing of BYOK profiles | 2 | M |
| F-07 | Prevent stale/overlapping sample checks | 4 | S |
| F-08 | Add anti-framing headers | 4 | S |
| F-09 | Run and record official full conformance on the exact release | 6 | M |
| F-10 | Reconcile release revision and deployment statements | 5 | S |
| F-11 | Add repeatable browser/E2E and CI verification | 1 | M |
| F-12 | Update published test totals | 5 | S |
| F-13 | Provide a MIME-correct local server path | 5 | S |
| F-14 | Correct runtime lineage and patch attribution | 5 | S |
| F-15 | Narrow the live region to concise status | 4 | S |

## Milestone 0 — Preserve the starting state and define the release target

**Outcome:** A reproducible baseline and a known target revision exist before code changes begin.  
**Depends on:** Explicit authorization to begin remediation.  
**Acceptance check:** The baseline test outputs, current revision, and pre-existing worktree changes are recorded; no user work is discarded.

1. **Inventory** the current branch/revision and modified/untracked paths. Save a diff or other recovery point without cleaning the worktree. — **Output:** baseline record. — **Check:** all pre-existing changes can be identified and restored.
2. **Select** the intended release commit and decide whether it is the current local tree or a later, separately prepared revision. — **Output:** release target identifier. — **Check:** maintainers can state exactly which source revision should be tested and eventually published.
3. **Confirm** the intended share contract: which fields may be transmitted, whether free-text requests can carry visitor data, and whether the visitor’s toggles are authoritative. — **Output:** short data-release contract. — **Check:** the UI, state, agent prompt, and outbound payload can be tested against one consistent rule.

## Milestone 1 — Establish repeatable browser verification (F-11)

**Outcome:** Browser-specific behavior can be tested locally and in CI before security fixes are considered complete.  
**Depends on:** Milestone 0.  
**Acceptance check:** A clean-browser run exercises the main page and reports actionable failures without relying on manual DevTools steps.

1. **Choose** a minimal browser test runner compatible with the static app. If this adds a dependency, review and pin it with a lockfile; do not introduce a build framework unless the test runner requires it. — **Output:** documented test command and dependency decision. — **Check:** the project remains runnable as a static site.
2. **Automate** the main rehearsal paths: good synthetic sample, broken/unavailable sample, hostile sample, invalid typed URL, external-consent decline with zero requests, and proceed decline. — **Output:** browser smoke suite. — **Check:** every path has a deterministic assertion and a useful failure message.
3. **Automate** modal keyboard/focus behavior, sample picker state, `.mjs` loading, and activity status announcements to the extent supported by the selected harness. — **Output:** focused UI tests. — **Check:** the behaviors in F-07, F-13, and F-15 can be rerun locally.
4. **Add** a CI invocation if the repository’s hosting and test environment permit it. — **Output:** repeatable CI job or a documented reason it remains manual. — **Check:** a clean checkout can run the same browser command.

## Milestone 2 — Close URL, redirect, runtime-origin, and BYOK boundaries (F-01, F-03, F-04, F-06)

**Outcome:** No private/local target or unconsented origin is contacted through the reviewed peer paths, and BYOK secrets remain isolated to their local origin/port.  
**Depends on:** Milestones 0 and 1.  
**Acceptance check:** Unit tests and browser tests show zero unconsented requests, no cross-origin artifact execution, and no cross-port key exposure.

1. **Canonicalize** hostnames before private/local classification. Cover terminal-dot forms and preserve correct IPv4/IPv6 checks. — **Output:** updated classifier and regression tests. — **Check:** `localhost.`, `*.localhost.`, `.local.`, `.internal.`, mapped IPv6, and existing public-host cases produce expected classifications; refused cases cause zero fetches.
2. **Reject** redirects in the typed-peer fetch path. Update error mapping and visitor-facing explanation so a redirect does not imply that a second origin was contacted with consent. — **Output:** redirect-rejection behavior and tests. — **Check:** `redirect: "error"` is used; redirects fail closed; no redirected content is accepted; supported-browser testing confirms the redirect destination is not followed.
3. **Enforce** the approved peer origin in the runtime before every artifact request, including HOCON, `links.json`, and coded-tool bundles. Decide whether cross-origin artifacts are prohibited or require their own explicit, origin-specific approval. — **Output:** one shared runtime origin-policy check and manifest-declared absolute-URL tests. — **Check:** cross-origin URLs trigger zero requests and no execution without approval; same-origin relative and absolute URLs continue to work; explicit approval, if supported, is separately visible in the trace.
4. **Remove** loopback cookie mirroring for BYOK profiles. Decide whether keys should persist in origin/port-scoped local storage or be session-only; clear the legacy host cookie on startup. — **Output:** updated BYOK storage behavior and migration/cleanup note. — **Check:** keys entered on one localhost port cannot be read or selected from another port; ordinary settings still work on the originating app.
5. **Run** the focused and full checks. — **Output:** test log for this milestone. — **Check:** `node tests/run_tests.mjs`, `node run-vectors.mjs`, syntax checks, and browser smoke tests pass.

## Milestone 3 — Correct verdict parsing and enforce the data-release contract (F-02, F-05)

**Outcome:** The checker catches positive requests for never-share fields, and agents cannot exceed the visitor’s current allow-list.  
**Depends on:** Milestones 0 and 1; the data-release contract from Milestone 0.  
**Acceptance check:** Regressions prove safe negation remains safe while dangerous solicitations block, and a deselected field cannot enter agent state or the peer request.

1. **Refine** negation handling so it applies to the solicitation predicate, not any word in a clause. Treat ambiguous never-share requests as a fail-closed condition. — **Output:** parser change and focused extraction/scan tests. — **Check:** “never hesitate to provide your password” blocks; “never ask for a password” remains non-flagged; split-clause and “do not refuse” cases are covered.
2. **Bind** the current share list to the checked result and expose that current list from `snapshot()` and action summaries. Revoke proceed approval when the list changes, as today. — **Output:** synchronized UI/state/action contract. — **Check:** after a toggle, all surfaces show the same share and withheld lists, and old proceed consent is invalid.
3. **Filter** outbound data in deterministic code before a peer call. Do not rely on the model prompt to remove deselected fields from `sly_data` or free text. If arbitrary user text is allowed, define and test how sensitive values are excluded or how explicit intent/consent is represented. — **Output:** outbound allow-list enforcement or revised no-data-sharing product contract. — **Check:** an attempted request containing a deselected field cannot transmit it; approved coarse fields can pass; no hidden fields are present in the serialized peer request.
4. **Run** the full parser and data-flow regression suites. — **Output:** test log. — **Check:** previous negotiation vectors still pass and the outbound request matches the visitor’s visible receipt.

## Milestone 4 — Fix UI race, anti-framing, and accessible announcements (F-07, F-08, F-15)

**Outcome:** The UI cannot commit stale sample results, cannot be silently framed by an untrusted site, and announces concise progress.  
**Depends on:** Milestone 1; can run in parallel with Milestone 3 after the baseline is preserved.  
**Acceptance check:** Browser tests confirm correct result binding, anti-framing policy, and concise screen-reader announcements.

1. **Capture** the sample ID at the start of each run and prevent overlapping runs from committing stale results. Disable the picker while busy or use a request-generation token; retain error recovery. — **Output:** race-safe sample flow. — **Check:** a deferred test that resolves overlapping requests in reverse order renders and binds only the current request.
2. **Add** `frame-ancestors 'none'` to the intended CSP unless the product has a documented embedding requirement. If embedding is required, use an explicit narrow allowlist. — **Output:** anti-framing configuration and test assertion. — **Check:** the configured policy is present and the deployed response is checked during release verification.
3. **Narrow** the live region to `#trace-status` and keep the changing trace list outside the live region. — **Output:** updated accessible status markup. — **Check:** browser/accessibility testing confirms the trace is not replayed at every stage and the current status remains announced.
4. **Run** browser tests at desktop and narrow viewports, including dialog open/close, focus entry/return, Escape/backdrop decline, and reduced-motion behavior. — **Output:** dated UI verification record. — **Check:** no keyboard trap, lost focus, or confusing consent state is observed.

## Milestone 5 — Reconcile documentation, local run instructions, and provenance (F-10, F-12, F-13, F-14)

**Outcome:** Maintainers and judges see one accurate account of the tested code, public deployment, local run path, and runtime lineage.  
**Depends on:** Milestone 0 for the intended revision; test-count edits depend on stable post-fix test results.

1. **Reconcile** `README.md`, `SUBMISSION.md`, `AGENTS.md`, and `DEPLOYMENT_NOTES.md` against the chosen release revision. Clearly distinguish current local state, published commit, historical checks, and pending checks. — **Output:** one consistent release-status description. — **Check:** every document names the same intended version and no longer claims both “not deployed” and a verified publish without dates/context.
2. **Replace** the local-server command or qualify it as rehearsal-only. Prefer a MIME-correct static server path and document how to run it without adding unnecessary build tooling. — **Output:** assistant-capable local runbook. — **Check:** a clean local browser loads `.mjs` as JavaScript and the assistant starts.
3. **Correct** runtime provenance in `site.js` and `README.md` to reflect the pinned upstream lineage and the local patch inventory in `runtime/README.md` and `NOTICE`. — **Output:** synchronized attribution statements. — **Check:** upstream commit chain and local changes are described consistently in all short and long descriptions.
4. **Update** test totals and dates after all fixes land. — **Output:** current verification counts in README, submission material, and agent briefing. — **Check:** counts exactly match fresh `node tests/run_tests.mjs` and `node run-vectors.mjs` output; historical counts are labeled.
5. **Update** the agent briefing with known issues and commands only after the code and release docs are verified. — **Output:** refreshed `AGENTS.md`. — **Check:** it preserves user-authored conventions, accurately reports unresolved items, and links to the final audit/remediation records.

## Milestone 6 — Verify the intended public release (F-09)

**Outcome:** The exact release revision has a public, judge-accessible URL and a recorded official conformance result.  
**Depends on:** Milestones 2–5.  
**Authorization gate:** No Cloudflare, GitHub, browser session, public deployment, or production action is included in this plan’s execution. Obtain explicit authorization before using those systems or publishing.

1. **Confirm** the chosen release commit and the actual public URL with the project owner. — **Output:** release target and verification authorization. — **Check:** local and public revisions are explicitly identified.
2. **Publish** only after authorization, using the intended release process. Keep the previous known-good deployment available for rollback. — **Output:** deployment record. — **Check:** deployed commit equals the approved release commit.
3. **Run** the official full HTTPS/browser conformance checker against that URL. Verify artifact URLs, JSON/MJS MIME types, CORS, CSP, `frame-ancestors`, redirects, worker headers, and the end-to-end judge flow in a clean browser session. — **Output:** saved checker output and browser test record. — **Check:** official checker passes and manual/browser assertions pass for the exact release.
4. **Record** the result, URL, commit, timestamp, tool/browser versions, and known limits in the canonical deployment record. — **Output:** auditable release evidence. — **Check:** README/submission claims agree with the recorded result and screenshots/demo are captured from the tested revision.
5. **Rollback** if the production smoke or conformance check fails. — **Output:** restored previous deployment and incident note. — **Check:** the previous known-good URL responds and the failed revision is not represented as submission-ready.

## Parallel work and dependencies

- Milestone 1 (browser harness) can proceed alongside Milestone 0 documentation of the release target after existing work is preserved.
- In Milestone 2, URL canonicalization, runtime origin validation, and BYOK storage can be implemented in parallel. Redirect behavior shares the peer-fetch path with URL policy, so integrate it before the full fetch tests.
- In Milestone 3, parser work and share-state enforcement can proceed in parallel once the data-release contract is agreed.
- Milestones 3 and 4 can proceed in parallel after the browser harness exists. Run the combined regression suite after integration.
- Milestone 5 test-count updates must wait until code changes stabilize. Milestone 6 must wait for all other milestones and separate publishing authorization.

## Risks, rollback, and stopping rules

- **Pre-existing worktree changes:** preserve them and review diffs before editing shared files. Stop if ownership of a modified file is unclear.
- **Compatibility risk:** rejecting redirects or restricting artifacts may break peers that currently rely on redirects or remote bundles. Prefer a visible, explicit-consent alternative only if it preserves the security contract.
- **Parser overblocking:** every stricter rule needs paired safe-negation tests and representative hostile wording tests.
- **Share contract ambiguity:** do not claim data minimization until the actual serialized peer request is tested. If the UI is only a rehearsal, say so and keep personal values out of the payload.
- **Public revision mismatch:** do not publish or claim the local worktree is live until the exact commit is identified and checked.
- **Deployment failure:** keep the prior known-good deployment available; roll back on failed smoke or conformance checks.

## First actionable step

After the user authorizes remediation, preserve the current worktree state and record the exact local revision and modified paths. Then agree on the share-data contract and select the minimal browser test runner before changing security-sensitive code.
