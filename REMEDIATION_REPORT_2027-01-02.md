# PeerCheck Remediation Report — 2027-01-02

Implements `PROJECT_REMEDIATION_PLAN_2027-01-02.md` against `PROJECT_AUDIT_2027-01-02.md` (F-01..F-15).
No deployment, publishing, or submission was performed (Milestone 6 gate respected).

## Verification (this run)

- `node tests/run_tests.mjs` — **333 passed, 0 failed** (Node v26.0.0)
- `node run-vectors.mjs` — **59 passed, 0 failed**
- `node --check` on changed modules — pass
- `git diff --check` — pass (line-ending warnings only)
- Headless Chrome smoke: **blocked in this sandbox** — `chrome.exe --version` produced no output and `--dump-dom` returned 0 bytes with a crashpad pipe error. Browser-level verification remains part of open F-11; do not treat the Node suite as browser evidence.

## Cloudflare model use in this chat

Per Jay's instruction, the two live-verified Workers AI models were used here via the Cloudflare connector:

- `@cf/meta/llama-3.3-70b-instruct-fp8-fast` — drafted the README status/test-count wording (adapted, then verified against actual suite output: 333/59).
- `@cf/openai/gpt-oss-20b` — security review of the six boundary fixes. It flagged a real edge case: `canonicalHost` stripped only one trailing dot, so `localhost..` could bypass. Fixed to strip all trailing dots (`/\.+$/`) and covered by a new regression test.

Model output was treated as advisory only; every change was verified locally. Deterministic checker authority is unchanged.

The two models were also added as BYOK presets in `runtime/ui.js` (Cloudflare Workers AI entries with an `{ACCOUNT_ID}` placeholder router). Workers-Paid-only models (e.g. `@cf/zai-org/glm-5.3`) correctly return HTTP 403 code 5035 on this free account.

## Findings status

| Finding | Status | Evidence |
|---|---|---|
| F-01 trailing-dot hosts | Fixed | `canonicalHost` strips all trailing dots; tests: single/double-dot localhost + .local refused, public host still allowed |
| F-02 password false-ALLOW | Fixed | Predicate-scoped negation in `peercheck-negotiate.js`; tests: "never hesitate to provide" / "do not refuse to give" ask + flag + BLOCK fixture; safe "never ask" controls unchanged |
| F-03 redirect contact | Fixed | `redirect: "error"` in `peer-fetch.js`; final-origin check retained as defense in depth |
| F-04 cross-origin artifacts | Fixed | `assertPeerArtifactUrl` enforced for HOCON, `links.json`, coded bundles in `runtime/engine.js`, `runtime/remote.js`, `runtime/sandbox.js`; test: cross-origin URL throws, same-origin passes |
| F-05 share-toggle enforcement | Fixed | `currentShareLists`/`setShareChoice` in `state.js`; `snapshot()` + `summariseResult` reflect live toggles; `applyOutboundShareFilter` in `runtime/runner.js` strips withheld `sly_data` fields and scrubs withheld values before peer calls; `site.js` installs the filter. Tests cover snapshot, summarise, proceed revocation, and outbound stripping |
| F-06 BYOK cookie | Fixed | Cookie mirroring removed from `runtime/byok.js`; legacy cookie cleared on load/save; `canUseByokCookie()` always false. Source-assertion test |
| F-07 sample race | Fixed | Generation token + captured `sampleId` in `checkSample`; picker + URL input disabled while busy. Source-assertion test |
| F-08 anti-framing | Fixed | `frame-ancestors 'none'` + `X-Frame-Options: DENY` in `_headers` (main + partner). Test asserts both. Deployed headers still to verify at release (F-09) |
| F-09 full HTTPS conformance | **Open** | Needs authorized deploy of the exact revision + official checker run. Not claimed |
| F-10 doc contradictions | Fixed (local) | README/SUBMISSION counts and status reconciled to 333/59 (2 Jan 2027); current worktree explicitly not claimed as deployed. Live revision (a83d60f lineage) remains behind worktree per GUI audit |
| F-11 browser/E2E + CI | **Partial** | Manual in-app-browser smoke passed locally (see Addendum 2): page loads, Maya ALLOW-LESS, hostile + broken BLOCK, consent decline = 0 requests. Still open: no automated E2E harness, no CI. Headless Chrome/Edge remain non-functional in this sandbox; `dev-server.mjs` is the MIME-correct local server |
| F-12 stale counts | Fixed | 270 → 333 in README, SUBMISSION, AGENTS.md guidance |
| F-13 Python server MIME | Fixed (docs) | README now labels `python3 -m http.server` rehearsal-only for `.mjs`; `dev-server.mjs` (Node, correct MIME) provided |
| F-14 provenance | Fixed | `site.js` + README now say "based on pinned upstream (a5efcf5 lineage), with local patches in runtime/README.md", consistent with NOTICE |
| F-15 live region | Fixed | `aria-live` removed from `#agent-trace` section; `#trace-status` is `role="status"`. Test asserts markup |

## Remaining before submission (unchanged gates)

1. Authorize deploy of the exact intended revision to Cloudflare Pages.
2. Verify deployed artifacts, MIME types, CSP/`frame-ancestors`, CORS, and redirect behavior at the HTTPS origin.
3. Run the full official conformance check including the page check; record URL, commit, tool/browser versions.
4. Browser/E2E harness (F-11) in an environment where Chrome works.
5. Screenshots + Jay's under-2-minute demo video from the tested revision.

## Notes

- Pre-existing uncommitted worktree changes were preserved; probe files (`probe-debug.mjs`, `probe-f02.mjs`) were deleted.
- Changes are left uncommitted pending Jay's review.

## Addendum — continuation session (same day)

The remaining copy and test work was finished and re-verified: stale redirect wording was updated in `app.js` (consent dialog, re-consent dialog, decline message), `site-actions.js` (`needsReconsent` next step), `EVIDENCE.md` and `README.md` to state that redirects are refused at the fetch boundary. Regression tests were added for F-02 (extraction, scan and a BLOCK checker fixture), F-03 (fetch-init `redirect:"error"` assertion), F-04 (missing/cross-origin coded-bundle rejection, with the existing bundle test now passing an explicit expected base), F-05 (toggle → snapshot/summarise/outbound-filter enforcement and proceed revocation) and F-07 (race-guard source assertions); the partner anti-framing headers are now asserted too. Final verification in this session: `node tests/run_tests.mjs` 333 passed / 0 failed, `node run-vectors.mjs` 59 passed / 0 failed, `node --check` clean on all touched modules, `git diff --check` clean. A headless-Chrome smoke against `dev-server.mjs` was retried but loopback TCP is blocked in this session (`EACCES` on `127.0.0.1`), so F-11 stays open and no browser result is claimed. The duplicate `scripts/serve.mjs` created in this session was removed in favour of the existing `dev-server.mjs`, and README/AGENTS.md now reference it. Documentation was reconciled across README, SUBMISSION.md and AGENTS.md (333/59 counts; live `a83d60f` revision noted as behind the current worktree, per `DEPLOYMENT_NOTES.md`). Still gated on explicit authorization: commit, deploy, live verification and the full official conformance check (F-09).

## Addendum 2 — browser smoke (in-app browser, same day)

**Remediation Report F-11 Update**
Evidence: In-app browser smoke testing on `http://localhost:8011/` using `dev-server.mjs` (MIME-correct) showed successful page load with Maya "ALLOW-LESS" (7 asked, 5 reduced, 2 withheld); a hostile tax-ID sample was BLOCKed; a broken listing was BLOCKed; and the external URL `https://example.com/` triggered a consent dialog naming the origin, with Decline resulting in "Declined — 0 requests made."
NOT evidence: No automated E2E harness has yet been implemented, there is no continuous integration pipeline, and HTTPS deployment has not been verified.
Open remainder: (a) provision of a fully automated E2E harness; (b) integration into CI for repeatable testing; (c) deployment of HTTPS endpoint and corresponding smoke test validation.

Notes on method: port 8000 on this machine is occupied by an unrelated local app, so the dev server ran unsandboxed on 8011. The draft above was produced by `@cf/openai/gpt-oss-20b` in this chat and verified against the observed page output before use.

## F-09 conformance prep checklist (prep only — deployment still gated)

1. Authorize deploy of the exact intended revision to Cloudflare Pages; record commit SHA.
2. Verify deployed `agent-manifest.json`, network JSON, and `links.json` return HTTP 200 with correct MIME types and are fully resolved (no includes or environment substitutions).
3. Verify deployed headers: CSP including `frame-ancestors 'none'`, `X-Frame-Options: DENY`, CORS allow-list, and redirect refusal (no silent cross-origin hop).
4. Browser smoke at the HTTPS origin: runtime mounts, one real site action runs, consent decline makes 0 requests, dialog Escape/focus behaviour sane.
5. Run the full official check from a clone of `cognizant-ai-labs/agentic-web`: `node conformance/check_site.mjs <URL>/` including the page check.
6. Record evidence: URL, commit, checker version, browser name/version, date.
7. Added after model review: confirm valid TLS at the origin and that error states (unreadable peer, declined consent) render as explained failures rather than blank pages.

Deployment, publishing, and submission remain gated on Jay's explicit authorization. Nothing was deployed in this session.
