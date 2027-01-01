# PeerCheck Remediation Report — 2027-01-02

Implements `PROJECT_REMEDIATION_PLAN_2027-01-02.md` against `PROJECT_AUDIT_2027-01-02.md` (F-01..F-15).
Deployment was performed later the same day with Jay's explicit authorization (Addendum 3); full official conformance PASS followed (Addendum 4). No Devpost submission has been made.

## Verification (this run)

- `node tests/run_tests.mjs` — **333 passed, 0 failed** (Node v26.0.0)
- `node run-vectors.mjs` — **59 passed, 0 failed**
- `node --check` on changed modules — pass
- `git diff --check` — pass (line-ending warnings only)
- Browser verification: headless Chrome is non-functional in the sandbox (`--dump-dom` returned 0 bytes), so browser evidence comes from the in-app browser smoke tests (Addenda 2–3) and the official checker page check (Addendum 4). The Node suite alone is not treated as browser evidence.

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
| F-09 full HTTPS conformance | **Closed** | Deployed `a2d170f` via Wrangler; official checker full run PASS (exit 0) incl. page check, `--scripted-only`. See Addendum 4 |
| F-10 doc contradictions | Fixed | README/SUBMISSION counts and status reconciled to 333/59 (2 Jan 2027). Superseded same day: `a2d170f` was deployed and verified live (Addendum 3), so the live site now matches the worktree revision |
| F-11 browser/E2E + CI | **Partial (harness done)** | Manual in-app-browser smoke passed locally and live (Addenda 2–3); official checker page check PASS (Addendum 4); automated Playwright harness `tests/e2e-peercheck.mjs` run against live site: **7/7 passed** (Addendum 5). Still open: CI wiring only |
| F-12 stale counts | Fixed | 270 → 333 in README, SUBMISSION, AGENTS.md guidance |
| F-13 Python server MIME | Fixed (docs) | README now labels `python3 -m http.server` rehearsal-only for `.mjs`; `dev-server.mjs` (Node, correct MIME) provided |
| F-14 provenance | Fixed | `site.js` + README now say "based on pinned upstream (a5efcf5 lineage), with local patches in runtime/README.md", consistent with NOTICE |
| F-15 live region | Fixed | `aria-live` removed from `#agent-trace` section; `#trace-status` is `role="status"`. Test asserts markup |

## Remaining before submission (unchanged gates)

1. ~~Authorize deploy of the exact intended revision to Cloudflare Pages.~~ Done: `a2d170f` deployed via Wrangler (Addendum 3).
2. ~~Verify deployed artifacts, MIME types, CSP/`frame-ancestors`, CORS, and redirect behavior at the HTTPS origin.~~ Done (Addendum 3).
3. ~~Run the full official conformance check including the page check; record URL, commit, tool/browser versions.~~ Done: PASS, exit 0, `--scripted-only` (Addendum 4; output in `conformance-run.txt`).
4. Browser/E2E harness (F-11): manual browser verification done locally, live, and via the official page check; automated harness + CI still open.
5. Screenshots + Jay's under-2-minute demo video from the tested revision. Still open (Jay-only).
6. Devpost submission itself. Still open; nothing has been submitted.

## Notes

- Pre-existing uncommitted worktree changes were preserved; probe files (`probe-debug.mjs`, `probe-f02.mjs`) were deleted.
- Remediation code committed as `a2d170f`; this report and `conformance-run.txt` committed separately at Jay's request.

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

## Addendum 3 — deployment + conformance (authorized by Jay, same day)

- Committed `a2d170f` and pushed to GitHub `main` (https://github.com/Ravn420/peercheck-agentic-web/commit/a2d170f). The Pages project is not Git-connected (`source: null`; all prior deployments are Direct Upload `ad_hoc`), so the push alone did not deploy.
- Deployed the exact `a2d170f` tree with `wrangler pages deploy` (logged-in Wrangler OAuth session): 21 files uploaded, 57 already present. Deployment: https://b5b47358.peercheck-agentic-web.pages.dev
- Live verification at https://peercheck-agentic-web.pages.dev/:
  - HTTP 200; CSP now includes `frame-ancestors 'none'`; `X-Frame-Options: DENY`; `Access-Control-Allow-Origin: *`.
  - `agent-manifest.json`, `links.json`, `peercheck.network.json` → 200 `application/json`; `runtime/engine.js` → 200 `application/javascript`.
  - `app.js` contains the new `sampleCheckToken` remediation marker.
  - In-app browser smoke on the live URL: page loads, Maya ALLOW-LESS with agent-activity trace and runtime panel present.
- Official conformance checker (`cognizant-ai-labs/agentic-web` `conformance/check_site.mjs`, files-only run without a browser on PATH): **all Stage 1 file criteria PASS** (M1–M5, L1, N1–N8, N11, N12, F1, R1 — manifest CORS/networks/router/peer_policy, links public JSON, networks parse/data-only/agents/front/model/references, no secrets, reference runtime loads both networks).
- **Remaining gap at that time:** the checker's page check did not run. A sandboxed run found no Chrome on PATH; the full-access re-run with an explicit Playwright Chromium path was denied by the automated permission reviewer (unverified third-party code execution). *(Superseded by Addendum 4: Jay authorized the rerun and the full check PASSed.)*
- F-11 remains partial: manual browser smoke passes locally and live; no automated E2E harness or CI yet.

## Addendum 4 — F-09 closed: full official conformance PASS (same day)

Jay explicitly authorized closing the remaining gap using the Cloudflare models in this chat. `@cf/openai/gpt-oss-20b` drafted the run plan and `@cf/meta/llama-3.3-70b-instruct-fp8-fast` reviewed risks/evidence (both advisory only; the exact CLI was verified against `conformance/check_site.mjs` source, whose generic `--url`/`CHROME_EXECUTABLE_PATH` suggestions from the first draft do not match this checker).

Command run (2027-01-02, local machine):

```
node ../agentic-web-official/conformance/check_site.mjs https://peercheck-agentic-web.pages.dev/ --chrome C:\Users\Zeref\AppData\Local\ms-playwright\chromium-1248\chrome-win64\chrome.exe --scripted-only
```

Result: **PASS, exit code 0** — "The files and the page meet the Stage 1 criteria." Full output saved in `conformance-run.txt`. Highlights: S1/S2, M1–M5, L1, N1–N8, N11, N12, F1, R1 all PASS; page check drove the deployed page through both scripted turns, grounded calls to `website_check_peer`, `website_get_peercheck_state`, and `website_explain_verdict` succeeded (P3), partner-contact consent gate passed (P5), and the visitor key went only to the model router (P6). Caveats recorded honestly: `--scripted-only` means the real-model request (P2) was skipped by design (INFO, not a failure), and the checker notes the default router is the scripted mock with BYOK via Otari. Browser: Playwright Chromium 1248 (`chrome-win64`); Chrome printed sandbox permission noise on stderr but the page check completed.

F-09 is therefore **closed** for the deployed `a2d170f` revision. F-11 remains partial only in its automation half (no E2E harness/CI); manual browser verification now exists both locally and against the live HTTPS site, plus this official page check.

## Addendum 5 — F-11 automated harness run (same day)

Jay asked to use the Cloudflare models in this chat and a subagent for the remaining F-11/submission-assets work. `@cf/openai/gpt-oss-20b` drafted the harness test list and `@cf/meta/llama-3.3-70b-instruct-fp8-fast` reviewed remaining compliance items (advisory only; selectors were verified against the live page). A subagent drafted the screenshot shot-list and a ~96-second demo storyboard/script for Jay to record personally — saved as `submission-assets/DEMO_STORYBOARD.md`. Per Devpost rules the video must be Jay personally explaining; no AI narration was or will be used to fake that.

Automated harness: `node tests/e2e-peercheck.mjs` (Playwright + local Chromium 1248, scripted page only, no API key) against `https://peercheck-agentic-web.pages.dev/`:

- PASS page loads with Maya ALLOW-LESS counts (7 asked / 5 reduced / 2 withheld)
- PASS hostile tax-ID sample BLOCKs
- PASS broken listing BLOCKs
- PASS consent dialog names origin (`https://example.com`)
- PASS decline => 0 requests made (cross-origin request count = 0)
- PASS Escape closes consent dialog
- PASS share toggle updates receipt

**7/7 passed, exit 0.** Screenshots captured to `submission-assets/` (`01-maya-allow-less.png`, `02-hostile-block.png`, `03-broken-block.png`, `04-maya-receipt.png`, `06-consent-decline-zero-requests.png`) and visually verified. Remaining F-11 item is CI wiring only (run `node tests/run_tests.mjs`, `node run-vectors.mjs`, and `node tests/e2e-peercheck.mjs` on push); remaining submission items are Jay's personal demo video and the Devpost entry itself.
