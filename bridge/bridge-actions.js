// Reads shared with other agent sites through the action bridge, so the
// callable peercheck_peer network can actually vet: a calling site can read
// PeerCheck's summary, run the deterministic checker over the bundled
// synthetic samples, and get the verdict vocabulary explained. Public facts
// only, so callerOrigins is ["*"]. No writes, ever.
//
// A typed external URL is never fetched from the bridge: consent belongs to
// the visitor on the PeerCheck page, and no consent is recorded in this
// bridge context, so check_peer with a URL returns {ok:false} and contacts
// nothing. That keeps other sites from using a visitor's browser as a fetch
// proxy.

import { explainVerdict, SAMPLES } from "../checker.js";
import { runSampleCheck } from "../check-runner.js";
import { summariseResult } from "../site-actions.js";

export const VETTING_SUMMARY = {
  site: "PeerCheck",
  purpose: "Consent rehearsal and least-privilege negotiation before calling another agent site. Deterministic code decides ALLOW, ALLOW-LESS or BLOCK; the model only explains.",
  verdicts: {
    ALLOW: "Peer asks only for coarse details; sharing those is reasonable.",
    "ALLOW-LESS": "Peer asks for exact fields; proceed only with the coarse counter-offer (exact date of birth -> age band, street address -> suburb, full card -> last 4 digits, email -> relay/alias, phone -> in-app message, full name -> first name) and withhold the exact values.",
    BLOCK: "Hard structural or security failure, a never-share ask, or a peer that could not be verified. Do not call; blocked peers are never supplied to the pilot agent.",
  },
  checks: [
    "manifest shape, networks, front_man and hocon path",
    "network parse and resolved JSON (no placeholders, no local paths)",
    "agent graph: unique names, front agent, reachability",
    "tool references resolve; grounded site capability declared",
    "peer_policy declared; sly_data named fields only",
    "secret-shaped string scan (values never shown)",
    "instruction elicitation and injection scan, negation-aware (heuristic, not proof)",
    "field-ask extraction mapped to exact/coarse/never with counter-offers; unknown sensitive asks fail closed",
    "SHA-256 fingerprint of the exact manifest and network texts checked",
  ],
  samples: ["good-peer", "broken-peer", "hostile-peer"],
  limits: "Checks read only published manifest and network files, fetched with visitor consent for external peers. The instruction scan is a heuristic, not proof of behaviour. Files could change after a check; the fingerprint identifies what was checked. No key is needed for the demo and PeerCheck has no server or key-handling code.",
};

class BridgeActions {
  static registerActions(actions) {
    actions.register({
      name: "get_peercheck_state",
      description: "Read PeerCheck's public vetting summary: purpose, ALLOW/ALLOW-LESS/BLOCK vocabulary, the deterministic checks performed, counter-offer table and limits. Changes nothing, contacts nothing.",
      effect: "read", availability: "bridge", callerOrigins: ["*"],
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => VETTING_SUMMARY,
    });
    actions.register({
      name: "check_peer",
      description: "Run PeerCheck's deterministic checker over a bundled synthetic sample peer (good-peer, broken-peer or hostile-peer) and return the verdict, asks, counter-offer share list, withheld fields, findings and fingerprint. External URLs are never fetched from the bridge: consent belongs to the visitor on the PeerCheck page, so a URL returns ok false and contacts nothing.",
      effect: "read", availability: "bridge", callerOrigins: ["*"],
      inputSchema: {
        type: "object", additionalProperties: false,
        properties: {
          sample: { type: "string", enum: ["good-peer", "broken-peer", "hostile-peer"], description: "Bundled synthetic sample peer id." },
          url: { type: "string", description: "Not fetched from the bridge; see description." },
        },
      },
      execute: async (args) => {
        if (args?.url) {
          return {
            ok: false, contacted: false,
            reason: "External peers are only fetched after the visitor consents on the PeerCheck page. Nothing was contacted. Send the visitor to PeerCheck to rehearse this peer.",
          };
        }
        const id = args?.sample || "good-peer";
        if (!SAMPLES[id]) return { ok: false, contacted: false, reason: `Unknown sample peer: ${id}` };
        const run = await runSampleCheck(id);
        if (!run.ok) return { ok: false, contacted: false, reason: run.reason };
        return summariseResult(run.result);
      },
    });
    actions.register({
      name: "explain_verdict",
      description: "Explain PeerCheck's ALLOW, ALLOW-LESS and BLOCK verdict vocabulary in plain English for a calling agent site. Contacts nothing.",
      effect: "read", availability: "bridge", callerOrigins: ["*"],
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => ({ ok: true, explanation: explainVerdict(null), verdicts: VETTING_SUMMARY.verdicts }),
    });
  }
}
export const registerActions = BridgeActions.registerActions;
