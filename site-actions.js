// Site actions registered with the runtime. Read-only; no irreversible
// actions, so the mock auto-calling every tool in order is safe: state and
// explain contact nothing, and check_peer defaults to a bundled same-origin
// sample. A typed external URL is fetched only when the visitor already
// recorded check consent for that exact origin on the page; otherwise
// check_peer returns {ok:false} and contacts nothing. Consent is never
// granted from chat, and proceeding to call a peer needs the page's explicit
// proceed button, not a model decision.

import { explainVerdict, SAMPLES } from "./checker.js";
import { runSampleCheck, runUrlCheck } from "./check-runner.js";
import { classifyTargetUrl } from "./peer-fetch.js";
import { state, snapshot, recordResult, consentFor, clearStoredPeerLink, currentShareLists, verdictLabel } from "./state.js";

/** Compact, capped result for tool output: peer text stays data, never markup. */
export function summariseResult(result) {
  if (!result) return { ok: false, reason: "No check has run yet." };
  // Agent-facing share/withheld reflect the visitor's live toggles for the
  // bound result, not the checker's original offer.
  const lists = result === state.lastResult ? currentShareLists(state) : { share: result.share, withheld: result.withheld };
  return {
    ok: true,
    verdict: result.verdict,
    verdictLabel: verdictLabel(result),
    label: result.label,
    synthetic: result.synthetic,
    sample: result.sample,
    peer: result.peerUrl,
    asks: result.asks,
    share: lists.share,
    withheld: lists.withheld,
    blocked: result.blocked,
    findings: result.findings.map((f) => ({ id: f.id, status: f.status, evidence: f.evidence, fix: f.fix })),
    fingerprint: result.fingerprint,
    originsContacted: result.originsContacted,
    explanation: result.explanation,
    receipt: result.receipt,
    nextStep: result.verdict === "BLOCK"
      ? "Do not call this peer. Blocked peers are never supplied to the pilot agent."
      : "Show the visitor the receipt. To call the peer once, read-only, the visitor must press the proceed button on the page first; chat alone cannot grant that consent.",
  };
}

/** Bind a fresh result and drop any stored peer link, then summarise. */
function bindAndSummarise(run, meta) {
  recordResult(run.result, meta);
  clearStoredPeerLink();
  return summariseResult(run.result);
}

export async function checkPeerAction(args = {}, options = {}) {
  const pageOrigin = options.pageOrigin ||
    (typeof location !== "undefined" ? location.origin : undefined);
  // A peer already released by the visitor's proceed consent must not be
  // silently replaced by a default sample re-check from chat: that would
  // wipe proceed consent and strand the pilot. Return the released result.
  const released = state.binding?.proceedConsent === true && state.lastResult &&
    state.binding.resultId === state.lastResult.id;
  // Any chat re-check (sample or URL) while released would wipe proceed
  // consent and strand the pilot: always return the released result.
  if (released) {
    return {
      ...summariseResult(state.lastResult),
      proceedConsent: true,
      peerSuppliable: true,
      nextStep: "This peer is already checked and released by the visitor's proceed consent. Do not re-check a sample. The pilot may call this peer once, read-only, sharing only the current share list.",
    };
  }
  if (args?.url) {
    const classified = classifyTargetUrl(args.url, { pageOrigin });
    if (!classified.ok) return { ok: false, contacted: false, reason: classified.reason };
    if (consentFor(classified.origin) !== "allowed") {
      return {
        ok: false, contacted: false, origin: classified.origin,
        reason: `No consent is recorded for ${classified.origin}, so nothing was contacted. Ask the visitor to paste the URL into the rehearsal on the page and allow the check there first.`,
      };
    }
    const run = await runUrlCheck(args.url, {
      ...options, pageOrigin, classified,
      consent: { origin: classified.origin, allowed: true },
    });
    if (!run.ok) return { ok: false, contacted: false, reason: run.reason, origin: classified.origin };
    const summary = bindAndSummarise(run,
      { peerUrl: run.peerUrl, origin: run.origin, checkConsent: "allowed" });
    if (run.needsReconsent) {
      summary.needsReconsent = run.needsReconsent;
      summary.nextStep = `The peer declares its network file on ${run.needsReconsent.origin}; nothing was fetched from that origin. The visitor must consent to that origin on the page before any re-check.`;
    }
    return summary;
  }
  const id = args?.sample || state.pickedSample;
  if (!SAMPLES[id]) return { ok: false, contacted: false, reason: `Unknown sample peer: ${id}` };
  const run = await runSampleCheck(id, options);
  if (!run.ok) return { ok: false, contacted: false, reason: run.reason };
  state.pickedSample = id;
  return bindAndSummarise(run,
    { peerUrl: run.peerUrl, sample: id, origin: run.result.origin, checkConsent: "sample" });
}

class SiteActions {
  static registerActions(actions) {
    const readAction = (action) => actions.register({
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      ...action,
    });
    readAction({
      name: "get_peercheck_state",
      description: "Read PeerCheck's current page state: purpose, verdict vocabulary, sample peers, what the visitor picked, the last verdict with asks/share/withheld, and consent state. Call this first. Contacts nothing.",
      execute: () => snapshot(),
    });
    readAction({
      name: "check_peer",
      description: "Run PeerCheck's deterministic checks. Give a bundled synthetic sample id (good-peer, broken-peer or hostile-peer; same-origin, contacts nothing outside this site), or a typed external URL only if the visitor already allowed that exact origin on the page — otherwise it returns ok false and contacts nothing. Returns ALLOW, ALLOW-LESS or BLOCK with asks, counter-offer share list, withheld fields, findings and fingerprint. Code decides; never invent a verdict.",
      inputSchema: {
        type: "object", additionalProperties: false,
        properties: {
          sample: { type: "string", enum: ["good-peer", "broken-peer", "hostile-peer"], description: "Bundled synthetic sample peer id." },
          url: { type: "string", description: "External agent site URL the visitor already consented to on the page." },
        },
      },
      execute: (args) => checkPeerAction(args),
    });
    readAction({
      name: "explain_verdict",
      description: "Explain the last PeerCheck verdict in plain English, including what was withheld and the receipt fingerprint. Call after check_peer (exposed to agents as website_check_peer). Contacts nothing.",
      execute: () => ({
        ok: true,
        explanation: explainVerdict(state.lastResult),
        verdict: state.lastResult?.verdict ?? null,
        receipt: state.lastResult?.receipt ?? null,
      }),
    });
  }
}
export const registerActions = SiteActions.registerActions;
