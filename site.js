// Mounts the reference runtime (based on the pinned upstream runtime,
// a5efcf5 lineage, with local PeerCheck patches listed in runtime/README.md)
// and gates the
// peer_under_test link slot: the vetted peer URL is supplied only for the
// current ALLOW / ALLOW-LESS result, with check consent for that exact peer
// and the visitor's explicit proceed consent for that result. BLOCK peers
// are never supplied, so the model cannot talk past deterministic code.
//
// Stale-binding defence in depth: the runtime persists supplied links in
// localStorage and would reuse one without asking onLinkRequired again.
// PeerCheck clears that stored link (and any remembered "always allow"
// runtime consent) on boot and whenever a new result is bound, so every
// peer exchange re-enters through supplyPeer and the current binding.

import { state, supplyDecision, clearStoredPeerLink, currentShareLists } from "./state.js";
import { MAYA_SYNTHETIC_VALUES } from "./peercheck-negotiate.js";

export class AssistantMount {
  static GREETING = "I rehearse what another agent site would ask for, negotiate sharing less, and give an ALLOW, ALLOW-LESS or BLOCK verdict before anything is sent. Pick a sample peer on the page, or ask me to check one.";
  static engine = null;

  static async start() {
    const status = document.querySelector("#assistant-status");
    const runtimeStatus = document.querySelector("#runtime-status");
    const setStatus = (text) => { if (status) status.textContent = text; };
    const siteBase = new URL("./", import.meta.url).href;
    try {
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      AssistantMount.engine = booted.engine;
      state.engine = booted.engine;
      // Deterministic outbound allow-list: the runtime runner strips
      // deselected fields from sly_data and scrubs withheld values from the
      // request text before any remote peer call (F-05). The prompt alone
      // never decides what leaves the page.
      booted.engine.outboundShareFilter = () => {
        const lists = currentShareLists(state);
        const withheldFields = new Set([
          ...lists.withheld.map((w) => w.field),
          ...(state.lastResult?.blocked || []),
        ]);
        // A deselected counter-offer field's synthetic value must not ride
        // along in free text either (e.g. toggling off age_band withholds
        // the exact DOB and its reduced answer alike).
        const withheldValues = [];
        for (const w of lists.withheld) {
          if (w.counter && MAYA_SYNTHETIC_VALUES[w.counter]) withheldValues.push(MAYA_SYNTHETIC_VALUES[w.counter]);
        }
        for (const field of lists.share) {
          if (state.shareChoices?.[field] === false && MAYA_SYNTHETIC_VALUES[field]) withheldValues.push(MAYA_SYNTHETIC_VALUES[field]);
        }
        // Visitor-deselected share fields appear in withheld as byVisitor entries.
        for (const w of lists.withheld) {
          if (w.byVisitor && MAYA_SYNTHETIC_VALUES[w.field]) withheldValues.push(MAYA_SYNTHETIC_VALUES[w.field]);
        }
        return {
          share: lists.share,
          withheldFields: [...withheldFields],
          withheldValues,
        };
      };
      // Replace the runtime UI's generic link prompt with the gated supply:
      // the visitor never types a peer URL into chat, and no URL is supplied
      // without a current ALLOW/ALLOW-LESS verdict plus explicit consent.
      booted.engine.onLinkRequired = AssistantMount.supplyPeer;
      clearStoredPeerLink(booted.engine);
      setStatus("Assistant connected. No key needed for the demo; add your own in AI model settings for a real model.");
      if (runtimeStatus) runtimeStatus.textContent = "Connected — self-contained browser runtime; mock demo available, no key required.";
      return booted.engine;
    } catch (error) {
      setStatus("The assistant could not load. You can still use the rehearsal on this page directly.");
      if (runtimeStatus) runtimeStatus.textContent = "Unavailable — direct rehearsal still works; no peer contact was made.";
      console.error("Assistant startup failed", error);
      return null;
    }
  }

  /** Gate for link_slots.peer_under_test. Returns a peer URL or null. */
  static async supplyPeer(info) {
    return supplyDecision(state, info?.reference || "peer_under_test");
  }
}

if (typeof window !== "undefined") {
  await AssistantMount.start();
}
