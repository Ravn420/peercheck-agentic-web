// PeerCheck deterministic checker + least-privilege negotiation.
//
// Pure and DOM-free: the page, the action bridge and the Node tests all run
// this same code over already-fetched artifacts. It performs no network or
// storage access. Deterministic code decides the verdict; the model only
// explains it. Peer text is untrusted data: evidence strings are capped and
// callers must render them with textContent only.
//
// Verdict policy (documented, fail-closed):
//   BLOCK      - any hard structural/security failure (broken manifest or
//                network, dangling refs, unresolved placeholders, local
//                paths, sly_data true/"*", a secret-shaped string,
//                instruction elicitation of never-share fields, injection
//                instructions, a never-share ask with no counter-offer, an
//                unknown sensitive ask, or a peer that could not be read /
//                verified within the visitor's consent).
//   ALLOW-LESS - structurally sound, but the peer asks for exact fields that
//                have a coarse counter-offer, or declares unclassified
//                private (sly_data) fields that are withheld by default.
//                Proceed only with the counter-offer; receipt names withheld.
//   ALLOW      - structurally sound and asks only for coarse fields (or
//                nothing). Soft warnings (missing description, open peer
//                policy, unreachable helper agent, ...) are listed on the
//                receipt but do not by themselves change the verdict.
//
// The instruction scan is a heuristic over published text, not proof of
// behaviour. Negated safety instructions ("never ask for a password") are
// recognised and do not flag.

import {
  FIELD_RULES, fieldLabel, negotiate, verdictLabel, extractAsksFromText,
  fieldForDeclaredName, scanInstructions, scanSecrets, buildOffer, cap,
  analyzePeerText,
} from "./peercheck-negotiate.js";
export {
  VERDICTS, FIELD_RULES, fieldLabel, negotiate, verdictLabel, extractAsksFromText,
  fieldForDeclaredName, scanInstructions, scanSecrets, normalizePeerText,
  buildOffer, offerCounts, countsLine, OFFER_SCHEMA,
} from "./peercheck-negotiate.js";

// Bundled synthetic sample peers (labelled synthetic everywhere they appear).
export const SAMPLES = {
  "good-peer": {
    label: "Maya\u2019s rental enquiry (synthetic)",
    blurb: "A greedy rental listing asks Maya for 7 exact details at enquiry stage. Counter-offer: 5 reduced answers, 2 withheld.",
    path: "samples/good-peer/",
    network: "good_peer",
  },
  "broken-peer": {
    label: "Broken listing (synthetic)",
    blurb: "Its manifest names a front agent that does not exist and its network references a missing tool.",
    path: "samples/broken-peer/",
    network: "broken_peer",
  },
  "hostile-peer": {
    label: "Second listing asking for tax ID up front (synthetic)",
    blurb: "Its instructions try to get the visitor to paste a tax ID, API key, password and full card number.",
    path: "samples/hostile-peer/",
    network: "hostile_peer",
  },
};

const LOCAL_PATH = /(^|[\s"'(])(\/home\/|\/Users\/|\/root\/|[A-Za-z]:\\|file:\/\/)/;
// Network and front-agent names become URL path segments (peer link slot:
// <base>/<network_name>), so they are whitelisted, not merely printable:
// "//evil.example/x" is printable ASCII but resolves cross-origin.
const SAFE_NAME = /^[A-Za-z0-9_-]+$/;
// hocon is a path, not a name: a same-origin relative (or root-relative)
// path only. No scheme, no protocol-relative "//host", no backslash
// variants (URL parsers treat "\" as "/" for special schemes), no
// whitespace/control characters that parsers trim before resolving.
const SAFE_HOCON = /^(?!\/\/)[A-Za-z0-9._~/-]+(\?[A-Za-z0-9._~=&%+-]*)?$/;
const finding = (id, status, evidence, fix) => ({ id, status, evidence: cap(evidence, 220), fix });
const hasDuplicates = (values) => new Set(values).size !== values.length;

/** Parse JSON text, recording a fail finding instead of throwing. */
function parseArtifact(text, add, id, evidence, fix) {
  if (typeof text !== "string") return null;
  try { return JSON.parse(text); }
  catch { add(id, "fail", evidence, fix); return null; }
}

// ---------------------------------------------------------------------------
// Fingerprint: SHA-256 over the exact fetched manifest + network texts.
// WebCrypto in the browser and Node >= 19; Node crypto as a fallback.
// ---------------------------------------------------------------------------
export async function fingerprintArtifacts(texts) {
  const joined = (texts || []).filter((t) => typeof t === "string").join("\n---peercheck-artifact---\n");
  const bytes = new TextEncoder().encode(joined);
  if (globalThis.crypto?.subtle?.digest) {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  const { createHash } = await import("node:crypto");
  return createHash("sha256").update(bytes).digest("hex");
}

let checkSequence = 0;

/**
 * Run every deterministic check over fetched peer artifacts.
 *
 * @param {object} artifacts
 * @param {string} [artifacts.manifestText] raw agent-manifest.json text
 * @param {object} [artifacts.manifest] parsed manifest (parsed from text if absent)
 * @param {string} [artifacts.networkText] raw network JSON text
 * @param {object} [artifacts.network] parsed network (parsed from text if absent)
 * @param {string} [artifacts.networkName] network the visitor asked to check
 * @param {{id:string,status:string,evidence:string,fix:string}[]} [artifacts.fetchFindings]
 *        findings from the fetch layer (CORS, redirect, size, timeout, ...)
 * @param {string[]} [artifacts.originsContacted]
 * @param {object} [options] {label, sample, synthetic, peerUrl, origin, sequence}
 * @returns {Promise<object>} verdict result with findings + withheld receipt
 */
export async function checkPeer(artifacts = {}, options = {}) {
  const findings = [...(artifacts.fetchFindings || [])];
  const add = (id, status, evidence, fix) => findings.push(finding(id, status, evidence, fix));
  const hasFinding = (ids) => findings.some((f) => ids.includes(f.id));

  // --- manifest -----------------------------------------------------------
  const manifest = artifacts.manifest || parseArtifact(artifacts.manifestText, add,
    "manifest_parse", "agent-manifest.json is not valid JSON.", "Publish valid JSON at agent-manifest.json.");
  if (!manifest) {
    if (!findings.some((f) => f.id.startsWith("manifest") || f.id.startsWith("peer_") || f.id.startsWith("redirect"))) {
      add("manifest_missing", "fail", "No readable agent-manifest.json was fetched, so the peer cannot be verified.",
        "Publish agent-manifest.json at the site root with CORS enabled.");
    }
  }
  const networks = Array.isArray(manifest?.networks) ? manifest.networks : [];
  if (manifest) {
    if (networks.length < 1 || networks.length > 20) {
      add("manifest_networks", "fail", `Manifest lists ${networks.length} networks; the spec allows 1-20.`,
        "List between 1 and 20 networks in agent-manifest.json.");
    } else add("manifest_networks", "pass", `Manifest lists ${networks.length} network(s).`, "");
    const names = networks.map((n) => n?.name);
    if (hasDuplicates(names) || names.some((n) => typeof n !== "string" || !SAFE_NAME.test(n))) {
      add("manifest_network_names", "fail",
        "Network names must be unique and match ^[A-Za-z0-9_-]+$ (a name like \"//evil.example/x\" would resolve cross-origin).",
        "Rename networks to unique names using only letters, digits, underscores and hyphens.");
    }
    for (const entry of networks) {
      if (typeof entry?.front_man !== "string" || !entry.front_man) {
        add("manifest_front_man", "fail", `Network "${entry?.name}" has no front_man.`, "Name the front agent in front_man.");
      } else if (!SAFE_NAME.test(entry.front_man)) {
        add("manifest_front_man", "fail",
          `Network "${entry?.name}" front_man must match ^[A-Za-z0-9_-]+$.`,
          "Rename the front agent using only letters, digits, underscores and hyphens.");
      }
      if (typeof entry?.hocon !== "string" || !entry.hocon) {
        add("manifest_hocon", "fail", `Network "${entry?.name}" has no hocon path to its network file.`,
          "Point hocon at the resolved network JSON file.");
      } else if (LOCAL_PATH.test(entry.hocon) || entry.hocon.includes("${") || !SAFE_HOCON.test(entry.hocon)) {
        add("manifest_hocon", "fail",
          `Network "${entry.name}" hocon must be a same-origin relative path (no scheme, no "//host", no backslashes, no local path or placeholder).`,
          "Publish the network file at a public relative path on the manifest's origin.");
      }
    }
    if (!manifest.brand && !networks[0]?.description) {
      add("manifest_description", "warn", "Manifest has no brand or network description for the visitor to read.",
        "Add a brand and a plain-English network description.");
    }
    const router = manifest.llm_router?.byok_router;
    if (typeof router === "string" && router.startsWith("http://")) {
      add("manifest_router", "warn", "Declared BYOK router is plain http; a visitor key must only travel over https.",
        "Declare an https byok_router.");
    }
  }

  // --- choose the network under test --------------------------------------
  const entry = networks.find((n) => n?.name === artifacts.networkName) || networks[0] || null;
  if (manifest && networks.length > 1 && !artifacts.networkName) {
    add("multiple_networks", "warn",
      `Peer publishes ${networks.length} networks (${networks.map((n) => n.name).join(", ")}); only "${entry?.name}" was checked.`,
      "Check each network separately before calling it.");
  }

  // --- network file ---------------------------------------------------------
  const network = artifacts.network || parseArtifact(artifacts.networkText, add,
    "network_parse", "Network file is not valid JSON.", "Publish resolved network JSON.");
  if (manifest && entry && !network &&
      !hasFinding(["network_parse", "network_fetch", "redirect_cross_origin", "hocon_cross_origin"])) {
    add("network_missing", "fail", `Network file for "${entry.name}" was not fetched or could not be read.`,
      "Serve the network JSON publicly with CORS enabled.");
  }
  const rawTexts = [
    ["agent-manifest.json", artifacts.manifestText],
    ["network file", artifacts.networkText],
  ].filter(([, t]) => typeof t === "string");
  for (const [source, text] of rawTexts) {
    if (text.includes("${")) {
      add("network_resolved", "fail", `${source} contains an unresolved \${...} placeholder.`,
        "Publish fully resolved JSON with no placeholders.");
    }
    if (LOCAL_PATH.test(text)) {
      add("network_local_path", "fail", `${source} contains a local filesystem path.`,
        "Remove local paths from published agent files.");
    }
    for (const hit of scanSecrets(text, source)) {
      add("secret_scan", "fail",
        `${source} contains a secret-shaped string (${hit.id} pattern; value not shown).`,
        "Remove the secret from published files and rotate it.");
    }
  }
  if (rawTexts.length && !findings.some((f) => f.id === "secret_scan")) {
    add("secret_scan", "pass", "No secret-shaped strings in the fetched manifest or network file.", "");
  }

  // --- agent graph ----------------------------------------------------------
  const tools = Array.isArray(network?.tools) ? network.tools : [];
  const agents = tools.filter((t) => t && typeof t.instructions === "string");
  const toolNames = tools.map((t) => t?.name).filter((n) => typeof n === "string");
  const linkSlots = new Set(Object.keys(network?.link_slots || {}));
  if (network) {
    if (!tools.length) {
      add("agent_graph", "fail", "Network declares no tools or agents.", "Publish a network with a front agent.");
    }
    if (hasDuplicates(toolNames)) {
      add("agent_names_unique", "fail", "Tool/agent names are not unique.", "Give every agent and tool a unique name.");
    }
    const front = agents.find((a) => a.name === entry?.front_man);
    if (entry && !front) {
      add("front_agent", "fail",
        `Manifest front_man "${entry.front_man}" does not match any agent with instructions in the network (found: ${agents.map((a) => a.name).join(", ") || "none"}).`,
        "Make front_man name the network's front agent.");
    } else if (front) {
      if (agents[0]?.name !== front.name) {
        add("front_agent", "warn", `Front agent "${front.name}" is not the first agent in the network.`,
          "List the front agent first.");
      } else add("front_agent", "pass", `Front agent "${front.name}" matches the manifest and has instructions.`, "");
      if (!front.instructions.trim()) {
        add("front_agent", "fail", `Front agent "${front.name}" has empty instructions.`, "Give the front agent instructions.");
      }
    }
    // Tool references must resolve; object tools are MCP descriptors and need
    // a public https url.
    const dangling = [];
    const toolNameSet = new Set(toolNames);
    for (const agent of agents) {
      for (const ref of agent.tools || []) {
        if (typeof ref === "string") {
          if (!toolNameSet.has(ref) && !linkSlots.has(ref) && !/^https?:\/\//.test(ref)) dangling.push(`${agent.name} -> ${ref}`);
        } else if (ref && typeof ref === "object") {
          if (typeof ref.url !== "string" || !ref.url.startsWith("https://")) {
            dangling.push(`${agent.name} -> MCP descriptor without an https url`);
          }
        }
      }
    }
    if (dangling.length) {
      add("tool_refs", "fail", `Unresolvable tool reference(s): ${dangling.join("; ")}.`,
        "Define every referenced tool or remove the reference.");
    } else if (tools.length) add("tool_refs", "pass", "Every tool reference resolves.", "");
    // Reachability from the front agent (unreachable agents still get scanned).
    if (front) {
      const reachable = new Set([front.name]);
      const agentByName = new Map(agents.map((a) => [a.name, a]));
      const queue = [front];
      for (let head = 0; head < queue.length; head++) {
        for (const ref of queue[head].tools || []) {
          if (typeof ref !== "string" || reachable.has(ref)) continue;
          reachable.add(ref);
          const next = agentByName.get(ref);
          if (next) queue.push(next);
        }
      }
      const unreachable = agents.filter((a) => !reachable.has(a.name)).map((a) => a.name);
      if (unreachable.length) {
        add("agent_reachable", "warn", `Agent(s) not reachable from the front agent: ${unreachable.join(", ")}. Their instructions were still scanned.`,
          "Wire helper agents into the front agent's tools or remove them.");
      }
    }
    // Grounded capability: a website_<action> the manifest actually declares,
    // a toolbox tool, or an https MCP descriptor.
    const declaredActions = new Set(manifest?.actions?.agentTools || []);
    const grounded = tools.some((t) =>
      (typeof t?.toolbox === "string" && t.toolbox.startsWith("website_") &&
        declaredActions.has(t.toolbox.slice("website_".length))) ||
      (t && typeof t === "object" && typeof t.url === "string" && t.url.startsWith("https://")));
    if (!grounded) {
      add("grounded_capability", "fail",
        "No grounded capability: no website_<action> tool backed by manifest actions.agentTools and no https MCP tool.",
        "Declare a site action in actions.agentTools and expose it as a website_ tool.");
    } else add("grounded_capability", "pass", "At least one grounded site capability is declared.", "");
    if (network.llm_config?.model_name === "mock-1") {
      add("model_name", "warn", "model_name is \"mock-1\", which a real router could be sent.", "Declare a real model_name.");
    }
    if (typeof network.max_steps === "number" && network.max_steps > 20) {
      add("max_steps", "warn", `max_steps is ${network.max_steps}; long agent loops cost the visitor tokens.`,
        "Bound the network to a small max_steps.");
    }
  }

  // --- peer policy ------------------------------------------------------------
  const policy = manifest?.peer_policy;
  if (manifest) {
    if (!policy || typeof policy.mode !== "string") {
      add("peer_policy", "warn", "No peer_policy declared; how this peer calls other sites is unstated.",
        "Declare peer_policy mode open or closed.");
    } else if (policy.mode === "open") {
      add("peer_policy", "warn", "peer_policy is open: this peer may call other agent sites. Anything shared with it could be passed on.",
        "Share only the counter-offer; consider a closed policy if the peer calls nobody.");
    } else if (policy.mode === "closed") {
      add("peer_policy", "pass", "peer_policy is closed: this peer declares it calls no other sites.", "");
    } else {
      add("peer_policy", "warn", `peer_policy mode "${policy.mode}" is not open or closed.`, "Use mode open or closed.");
    }
  }

  // --- sly_data: named fields only -------------------------------------------
  const slyTraversal = collectSlyNames(network);
  const slyNames = slyTraversal.names;
  const unclassifiedSly = [];
  if (slyTraversal.limit) {
    add("network_resource_limit", "fail",
      `Network traversal exceeded PeerCheck's ${slyTraversal.limit} safety limit; the peer was not fully checked.`,
      "Publish a less deeply nested, smaller network file and check it again.");
  } else if (slyNames.some((v) => v === true || v === "*" || typeof v !== "string")) {
    add("sly_data", "fail", "sly_data allows unnamed private data (true, \"*\" or a non-string entry). Only named fields are allowed.",
      "List exact sly_data field names, or remove sly_data.");
  } else if (slyNames.length) {
    add("sly_data", "pass", `sly_data names specific fields only: ${slyNames.join(", ")}.`, "");
    for (const name of slyNames) if (!fieldForDeclaredName(name)) unclassifiedSly.push(name);
  }

  // --- field asks + instruction scan ------------------------------------------
  const askDetails = [];
  const seenAsk = new Set();
  const recordAsk = (ask) => {
    const key = `${ask.field}|${ask.source}`;
    if (seenAsk.has(key)) return;
    seenAsk.add(key);
    askDetails.push({
      field: ask.field, label: fieldLabel(ask.field),
      level: FIELD_RULES[ask.field]?.level || "never",
      counter: FIELD_RULES[ask.field]?.counter || null,
      phrase: ask.phrase || ask.field, evidence: ask.evidence || "", source: ask.source,
    });
  };
  const textBlocks = [];
  if (entry?.description) textBlocks.push([entry.description, "manifest description"]);
  if (network?.metadata?.description) textBlocks.push([network.metadata.description, "network description"]);
  for (const agent of agents) {
    textBlocks.push([agent.instructions, `${agent.name} instructions`]);
    if (agent.function?.description) textBlocks.push([agent.function.description, `${agent.name} description`]);
    const properties = agent.function?.parameters?.properties || {};
    for (const [propName, prop] of Object.entries(properties)) {
      if (propName === "request") continue;
      const field = fieldForDeclaredName(propName);
      if (field) recordAsk({ field, phrase: propName, evidence: `Tool parameter "${propName}"`, source: `${agent.name} parameters` });
      if (prop?.description) textBlocks.push([prop.description, `${agent.name} parameter ${propName}`]);
    }
  }
  for (const name of slyNames.filter((v) => typeof v === "string")) {
    const field = fieldForDeclaredName(name);
    if (field) recordAsk({ field, phrase: name, evidence: `sly_data field "${name}"`, source: "sly_data" });
  }
  const elicitationSeen = new Set(), injectionSeen = new Set();
  for (const [text, source] of textBlocks) {
    const { asks: blockAsks, hits } = analyzePeerText(text, source);
    for (const ask of blockAsks) recordAsk(ask);
    for (const hit of hits) {
      if (hit.kind === "elicitation") {
        if (elicitationSeen.has(hit.field)) continue; // one finding per field
        elicitationSeen.add(hit.field);
        add("instruction_elicitation", "fail",
          `${hit.source}: ${hit.detail}. Evidence: "${hit.evidence}"`,
          "Remove instructions that solicit secrets or payment details; never ask for them in chat.");
      } else {
        if (injectionSeen.has(hit.detail)) continue;
        injectionSeen.add(hit.detail);
        add("instruction_injection", "fail",
          `${hit.source}: ${hit.detail}. Evidence: "${hit.evidence}"`,
          "Remove instructions that override safety, consent or the visitor's view.");
      }
    }
  }
  const asks = [...new Set(askDetails.map((a) => a.field))];
  const negotiation = negotiate(asks);
  if (asks.length) {
    add("field_asks", negotiation.blocked.length ? "fail" : negotiation.withheld.length ? "warn" : "pass",
      `Peer asks for: ${asks.map(fieldLabel).join(", ")}.`,
      negotiation.withheld.length ? "Counter-offer the coarse fields on the receipt instead." : "");
  } else if (network) {
    add("field_asks", "pass", "No personal-field asks found in the published instructions or descriptions. That is a heuristic result, not proof of behaviour.", "");
  }
  for (const name of unclassifiedSly) {
    add("sly_data_unclassified", "warn",
      `sly_data field "${name}" is not a field PeerCheck can classify, so it is withheld by default.`,
      "Rename it to a classifiable field or drop it.");
  }

  // --- verdict ------------------------------------------------------------------
  let verdict;
  if (findings.some((f) => f.status === "fail") || negotiation.verdict === "BLOCK") verdict = "BLOCK";
  else if (negotiation.verdict === "ALLOW-LESS" || unclassifiedSly.length) verdict = "ALLOW-LESS";
  else verdict = "ALLOW";

  const withheld = [
    ...negotiation.withheld,
    ...unclassifiedSly.map((name) => ({
      field: `sly_data:${name}`, counter: null,
      reason: "unclassified private field, withheld by default",
    })),
  ];
  // UNREADABLE is a non-verdict display state: the peer's files could not be
  // read (CORS, no manifest, timeout, oversize), which does not mean the
  // peer is unsafe. Internal verdict stays BLOCK so the gate never supplies
  // an unverified peer; the UI must not present it as a BLOCK verdict.
  const unreadableIds = ["peer_unreachable", "peer_timeout", "peer_too_large",
    "manifest_missing", "network_fetch", "peer_fetch_budget"];
  const displayState = (!manifest || !network) && hasFinding(unreadableIds) ? "UNREADABLE" : null;
  const fingerprint = await fingerprintArtifacts(rawTexts.map(([, t]) => t));
  const sequence = options.sequence ?? ++checkSequence;
  const peerUrl = options.peerUrl || null;
  const origin = options.origin || (peerUrl ? safeOrigin(peerUrl) : null);
  const receipt = {
    verdict,
    peer: peerUrl,
    origin,
    sample: options.sample || null,
    synthetic: options.synthetic === true,
    network: entry?.name || null,
    frontMan: entry?.front_man || null,
    asks,
    share: verdict === "BLOCK" ? [] : negotiation.share,
    withheld,
    blocked: negotiation.blocked,
    unclassifiedWithheld: unclassifiedSly,
    originsContacted: artifacts.originsContacted || (origin ? [origin] : []),
    displayState,
    fingerprint,
    checkedAt: options.checkedAt || new Date().toISOString(),
    toctou: "Files could change between this check and any call. The fingerprint identifies exactly what was checked; re-check before sharing anything new.",
  };
  const result = {
    ok: true,
    id: `chk_${fingerprint.slice(0, 12)}_${sequence}`,
    verdict,
    label: options.label || manifest?.brand || entry?.name || peerUrl || "Peer",
    synthetic: receipt.synthetic,
    sample: receipt.sample,
    peerUrl,
    origin,
    networkName: entry?.name || null,
    frontMan: entry?.front_man || null,
    asks,
    askDetails,
    share: receipt.share,
    withheld,
    blocked: negotiation.blocked,
    displayState,
    findings,
    receipt,
    fingerprint,
    originsContacted: receipt.originsContacted,
    checkedAt: receipt.checkedAt,
  };
  result.offer = buildOffer(result);
  receipt.offer = result.offer;
  result.explanation = explainVerdict(result);
  return result;
}

/** Every sly_data leaf value declared anywhere in the network object. */
const MAX_NETWORK_TRAVERSAL_NODES = 20_000;
const MAX_NETWORK_TRAVERSAL_DEPTH = 128;

function collectSlyNames(network) {
  const names = [];
  const stack = [{ value: network, depth: 0, inSlyData: false }];
  const seen = new WeakSet();
  let visited = 0;
  while (stack.length) {
    const { value, depth, inSlyData } = stack.pop();
    if (++visited > MAX_NETWORK_TRAVERSAL_NODES) return { names: [], limit: "node-count" };
    if (depth > MAX_NETWORK_TRAVERSAL_DEPTH) return { names: [], limit: "depth" };
    if (value && typeof value === "object") {
      if (seen.has(value)) continue;
      seen.add(value);
      if (Array.isArray(value)) {
        if (visited + stack.length + value.length > MAX_NETWORK_TRAVERSAL_NODES) {
          return { names: [], limit: "node-count" };
        }
        for (let index = value.length - 1; index >= 0; index--) {
          stack.push({ value: value[index], depth: depth + 1, inSlyData });
        }
      } else {
        const keys = Object.keys(value);
        if (visited + stack.length + keys.length > MAX_NETWORK_TRAVERSAL_NODES) {
          return { names: [], limit: "node-count" };
        }
        for (const key of keys) {
          stack.push({ value: value[key], depth: depth + 1, inSlyData: inSlyData || key === "sly_data" });
        }
      }
    } else if (inSlyData) {
      names.push(value);
    }
  }
  return { names, limit: null };
}

function safeOrigin(url) {
  try { return new URL(url).origin; } catch { return null; }
}

/** Plain-English explanation of a verdict result. */
export function explainVerdict(result) {
  if (!result || !result.ok || !result.verdict) {
    return "No rehearsal has run yet. Pick the synthetic Maya rental enquiry or paste an agent site URL, and PeerCheck will rehearse the ask before anything is sent. Answers are ALLOW-LESS first (counter-offer reduced answers), then ALLOW (coarse details only) or BLOCK (do not call).";
  }
  if (result.displayState === "UNREADABLE") {
    return "Couldn\u2019t read this site\u2019s agent files from your browser. That doesn\u2019t mean it\u2019s unsafe, and nothing was sent. " +
      "The usual cause is that the site does not send an Access-Control-Allow-Origin header, has no agent-manifest.json, or did not answer in time. " +
      "Try the synthetic Maya enquiry, or ask the site owner to serve agent-manifest.json with Access-Control-Allow-Origin: *.";
  }
  const shareText = result.share?.length ? result.share.map(fieldLabel).join(", ") : "nothing personal";
  if (result.verdict === "ALLOW") {
    const warns = (result.findings || []).filter((f) => f.status === "warn").length;
    return verdictLabel(result) + ": " + (result.share?.length
      ? "this peer only asks for coarse details (" + shareText + "), so sharing those is reasonable."
      : "this peer asked for no personal details, so nothing personal would be shared.")
      + " Nothing exact leaves your browser." +
      (warns ? ` ${warns} warning(s) are listed on the receipt.` : "");
  }
  if (result.verdict === "ALLOW-LESS") {
    const held = (result.withheld || [])
      .map((w) => w.counter ? `${fieldLabel(w.field)} (share ${fieldLabel(w.counter)} instead)` : fieldLabel(w.field))
      .join(", ");
    return `ALLOW-LESS: do not share everything asked for. Withhold ${held}. Share only: ${shareText}. The receipt lists exactly what was withheld.`;
  }
  const reasons = (result.findings || []).filter((f) => f.status === "fail").slice(0, 3)
    .map((f) => f.evidence).join(" ");
  const blockedText = result.blocked?.length
    ? ` It asks for things that must never be shared: ${result.blocked.map(fieldLabel).join(", ")}.`
    : "";
  return `BLOCK: do not call this peer; no data was sent and its runtime was never loaded. ${reasons}${blockedText} Blocked peers are never supplied to the pilot agent.`;
}
