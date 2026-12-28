// PeerCheck peer fetching: the ONLY network code PeerCheck owns.
//
// Consent-scoped, bounded and fail-closed:
// - A typed external peer is fetched only when consent for that exact origin
//   is supplied by the caller. Missing/declined/mismatched consent returns
//   before any request is made (deny = zero contact).
// - At most 3 files (manifest, optional parent manifest, network), plain GET,
//   credentials omitted, no referrer, 8s per file, 20s total, 5MB per file.
// - https-only public targets. Literal private/loopback/link-local addresses
//   and local-only names are rejected before any request. The only http
//   exception is a localhost target while the PeerCheck page itself is being
//   served from localhost (local development), plus same-origin bundled
//   samples. DNS rebinding cannot be detected from a browser tab; that limit
//   is stated in the README rather than papered over.
// - A cross-origin redirect discards the body and signals re-consent for the
//   new origin. Browsers follow redirects before page code can intervene, so
//   consent copy discloses that one GET may reach the redirect target; the
//   redirected content is never used without fresh consent.
// - CORS blocks, unreachable peers, timeouts and oversize files become
//   findings for the checker, never crashes. No proxy, no no-cors tricks.
//
// fetch is injectable so tests can count requests and simulate redirects,
// CORS failures, timeouts and oversize bodies without a network.

import { SAMPLES } from "./checker.js";

export const FETCH_LIMITS = {
  maxFiles: 3,
  perFileTimeoutMs: 8000,
  totalTimeoutMs: 20000,
  maxBytes: 5 * 1024 * 1024,
};

const finding = (id, status, evidence, fix) => ({ id, status, evidence, fix });

function isPrivateIPv4(host) {
  const parts = host.split(".").map((p) => Number(p));
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return false;
  const [a, b] = parts;
  return a === 0 || a === 10 || a === 127 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224;
}

function isPrivateHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost")) return "loopback name";
  if (host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".lan") || host.endsWith(".home")) {
    return "local-only name";
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return isPrivateIPv4(host) ? "private/loopback IP address" : null;
  if (host.includes(":")) {
    // IPv6 literal: loopback, unspecified, link-local, unique-local, and
    // IPv4-mapped private addresses are rejected.
    if (host === "::1" || host === "::") return "loopback IP address";
    if (/^fe[89ab]/.test(host)) return "link-local IP address";
    if (/^f[cd]/.test(host)) return "private IP address";
    const mapped = host.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped && isPrivateIPv4(mapped[1])) return "private IP address";
    return null;
  }
  if (!host.includes(".")) return "single-label hostname (not a public site)";
  return null;
}

const isLocalhostHost = (hostname) =>
  ["localhost", "127.0.0.1", "[::1]", "::1"].includes(String(hostname).toLowerCase());

/**
 * Validate and normalise a visitor-typed peer URL without contacting it.
 * @param {string} input typed URL (site root, folder, manifest or network URL)
 * @param {object} [options] {pageOrigin} origin PeerCheck itself is served from
 * @returns {{ok:true, url:string, baseUrl:string, origin:string,
 *   networkHint:string|null} | {ok:false, reason:string}}
 */
export function classifyTargetUrl(input, options = {}) {
  let url;
  try { url = new URL(String(input ?? "").trim()); }
  catch { return { ok: false, reason: "That is not a complete URL. Paste the full https:// address of the agent site." }; }
  if (url.username || url.password) {
    return { ok: false, reason: "URLs with embedded credentials are refused. Paste the plain site address." };
  }
  const pageIsLocalhost = options.pageOrigin ? isLocalhostHost(new URL(options.pageOrigin).hostname) : false;
  const targetIsLocalhost = isLocalhostHost(url.hostname);
  if (url.protocol === "http:") {
    if (!(pageIsLocalhost && targetIsLocalhost)) {
      return { ok: false, reason: "Only https agent sites can be checked. Plain http would expose the exchange and cannot be verified." };
    }
  } else if (url.protocol !== "https:") {
    return { ok: false, reason: "Only https agent sites can be checked." };
  }
  if (!targetIsLocalhost) {
    const privateReason = isPrivateHost(url.hostname);
    if (privateReason) {
      return { ok: false, reason: `Refused: ${url.hostname} is a ${privateReason}. PeerCheck only contacts public https sites.` };
    }
  } else if (!pageIsLocalhost) {
    return { ok: false, reason: "Refused: localhost peers are only allowed while PeerCheck itself is running locally for development." };
  }
  // Normalise to the folder that should hold agent-manifest.json. A trailing
  // segment that looks like a network name is kept as a hint: runtime peer
  // URLs are <base>/<network_name>.
  let path = url.pathname;
  let networkHint = null;
  if (path.endsWith("/agent-manifest.json")) path = path.slice(0, -"agent-manifest.json".length);
  else if (/\.network\.json$/.test(path)) path = path.slice(0, path.lastIndexOf("/") + 1);
  else if (!path.endsWith("/")) {
    const segment = path.split("/").filter(Boolean).pop() || "";
    if (/^[A-Za-z0-9_-]+$/.test(segment) && !segment.includes(".")) networkHint = segment;
    path = `${path}/`;
  }
  const baseUrl = `${url.origin}${path}`;
  return { ok: true, url: url.href, baseUrl, origin: url.origin, networkHint };
}

async function readBodyCapped(response, maxBytes) {
  const declared = Number(response.headers?.get?.("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return { tooLarge: true };
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch { /* already closed */ }
        return { tooLarge: true };
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return { text: new TextDecoder().decode(bytes) };
  }
  const text = await response.text();
  if (new TextEncoder().encode(text).byteLength > maxBytes) return { tooLarge: true };
  return { text };
}

/**
 * Fetch one file inside the consent scope. Returns a discriminated result;
 * cross-origin redirects are discarded, never returned as content.
 */
async function fetchOne(url, ctx) {
  const remaining = ctx.deadline - ctx.now();
  if (remaining <= 0) return { kind: "timeout", url };
  if (ctx.requests >= FETCH_LIMITS.maxFiles) return { kind: "budget", url };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.min(ctx.perFileTimeoutMs, remaining));
  ctx.requests += 1;
  let response;
  try {
    response = await ctx.fetchImpl(url, {
      method: "GET",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "follow",
      signal: controller.signal,
      headers: { accept: "application/json" },
    });
  } catch (error) {
    clearTimeout(timer);
    if (error?.name === "AbortError") return { kind: "timeout", url };
    // Browsers report CORS blocks and network failures identically; the
    // finding says so honestly instead of guessing.
    return { kind: "unreachable", url, errorName: error?.name || "Error" };
  }
  clearTimeout(timer);
  const finalUrl = response.url || url;
  let finalOrigin = null;
  try { finalOrigin = new URL(finalUrl).origin; } catch { /* keep null */ }
  const expectedOrigin = new URL(url).origin;
  if (finalOrigin && finalOrigin !== expectedOrigin) {
    try { await response.body?.cancel?.(); } catch { /* discard */ }
    return { kind: "redirect", url, finalUrl, finalOrigin };
  }
  if (!response.ok) return { kind: "http", url, status: response.status };
  const body = await readBodyCapped(response, ctx.maxBytes);
  if (body.tooLarge) return { kind: "too-large", url };
  return { kind: "ok", url, finalUrl, text: body.text };
}

function makeContext(options) {
  const now = options.now || (() => Date.now());
  return {
    fetchImpl: options.fetchImpl || globalThis.fetch?.bind(globalThis),
    now,
    deadline: now() + (options.totalTimeoutMs ?? FETCH_LIMITS.totalTimeoutMs),
    perFileTimeoutMs: options.perFileTimeoutMs ?? FETCH_LIMITS.perFileTimeoutMs,
    maxBytes: options.maxBytes ?? FETCH_LIMITS.maxBytes,
    requests: 0,
  };
}

function fetchFailureFinding(result, what) {
  switch (result.kind) {
    case "timeout":
      return finding("peer_timeout", "fail",
        `${what} did not answer within the time limit, so the peer could not be verified.`,
        "Try again when the peer is responsive; unverified peers are blocked.");
    case "too-large":
      return finding("peer_too_large", "fail",
        `${what} is larger than the 5MB safety cap and was discarded unread.`,
        "Publish smaller agent files.");
    case "http":
      return finding(what.includes("manifest") ? "manifest_missing" : "network_fetch", "fail",
        `${what} returned HTTP ${result.status}.`,
        what.includes("manifest")
          ? "Publish agent-manifest.json at the site root."
          : "Serve the network file at the path the manifest declares.");
    case "unreachable":
      return finding("peer_unreachable", "fail",
        `${what} could not be read from this browser. That usually means the site sends no CORS header (Access-Control-Allow-Origin) or is unreachable; browsers do not say which. A browser agent cannot load such a peer, which is itself a conformance failure.`,
        "Serve agent files with Access-Control-Allow-Origin: * so other agent sites can read them.");
    case "budget":
      return finding("peer_fetch_budget", "fail",
        "PeerCheck's 3-file fetch budget was exhausted before the peer could be verified.",
        "Publish the manifest and network file at predictable paths.");
    default:
      return finding("peer_unreachable", "fail", `${what} could not be read.`, "Serve agent files publicly with CORS enabled.");
  }
}

/**
 * Fetch manifest + network for a base URL already inside consent scope.
 * Shared by external peers and bundled same-origin samples.
 */
async function fetchArtifactsFromBase(baseUrl, ctx, { networkHint = null } = {}) {
  const findings = [];
  const originsContacted = [new URL(baseUrl).origin];
  let manifestText = null, manifest = null, effectiveBase = baseUrl;

  let manifestResult = await fetchOne(new URL("agent-manifest.json", baseUrl).href, ctx);
  if (manifestResult.kind === "redirect") {
    findings.push(finding("redirect_cross_origin", "fail",
      `The manifest request redirected to a different origin (${manifestResult.finalOrigin}). The redirected content was discarded unread.`,
      "Ask for fresh consent for the new origin, or host the manifest without a cross-origin redirect."));
    return { findings, originsContacted, needsReconsent: { origin: manifestResult.finalOrigin, url: manifestResult.finalUrl }, artifacts: { fetchFindings: findings, originsContacted } };
  }
  if (manifestResult.kind === "http" && manifestResult.status === 404 && networkHint) {
    // Runtime peer URL shape <base>/<network_name>: try the parent folder.
    const parent = new URL("../", baseUrl).href;
    if (new URL(parent).origin === new URL(baseUrl).origin && parent !== baseUrl) {
      const parentResult = await fetchOne(new URL("agent-manifest.json", parent).href, ctx);
      if (parentResult.kind === "ok") { manifestResult = parentResult; effectiveBase = parent; }
      else if (parentResult.kind === "redirect") {
        findings.push(finding("redirect_cross_origin", "fail",
          `The manifest request redirected to a different origin (${parentResult.finalOrigin}). The redirected content was discarded unread.`,
          "Ask for fresh consent for the new origin."));
        return { findings, originsContacted, needsReconsent: { origin: parentResult.finalOrigin, url: parentResult.finalUrl }, artifacts: { fetchFindings: findings, originsContacted } };
      }
    }
  }
  if (manifestResult.kind !== "ok") {
    findings.push(fetchFailureFinding(manifestResult, "The peer's agent-manifest.json"));
    return { findings, originsContacted, artifacts: { fetchFindings: findings, originsContacted } };
  }
  manifestText = manifestResult.text;
  try { manifest = JSON.parse(manifestText); }
  catch {
    // Checker reports the parse failure from the raw text.
    return { findings, originsContacted, artifacts: { manifestText, fetchFindings: findings, originsContacted } };
  }

  const networks = Array.isArray(manifest?.networks) ? manifest.networks : [];
  const entry = networks.find((n) => n?.name === networkHint) || networks[0] || null;
  let networkText = null;
  if (entry && typeof entry.hocon === "string" && entry.hocon) {
    let networkUrl = null;
    try { networkUrl = new URL(entry.hocon, effectiveBase); } catch { /* checker flags the path */ }
    if (networkUrl && networkUrl.origin !== new URL(effectiveBase).origin) {
      findings.push(finding("hocon_cross_origin", "fail",
        `The network file is hosted on a different origin (${networkUrl.origin}) than the consented peer, so it was not fetched.`,
        "Host the network file on the same origin as the manifest, or consent to the other origin separately."));
      return {
        findings, originsContacted,
        needsReconsent: { origin: networkUrl.origin, url: networkUrl.href },
        artifacts: { manifestText, manifest, networkName: entry.name, fetchFindings: findings, originsContacted },
      };
    }
    if (networkUrl) {
      const networkResult = await fetchOne(networkUrl.href, ctx);
      if (networkResult.kind === "redirect") {
        findings.push(finding("redirect_cross_origin", "fail",
          `The network file request redirected to a different origin (${networkResult.finalOrigin}). The redirected content was discarded unread.`,
          "Ask for fresh consent for the new origin."));
        return {
          findings, originsContacted,
          needsReconsent: { origin: networkResult.finalOrigin, url: networkResult.finalUrl },
          artifacts: { manifestText, manifest, networkName: entry.name, fetchFindings: findings, originsContacted },
        };
      }
      if (networkResult.kind !== "ok") findings.push(fetchFailureFinding(networkResult, "The peer's network file"));
      else networkText = networkResult.text;
    }
  }
  return {
    findings, originsContacted, effectiveBase,
    artifacts: {
      manifestText, manifest, networkText,
      networkName: entry?.name || null,
      fetchFindings: findings, originsContacted,
    },
  };
}

/**
 * Fetch a visitor-typed external peer. Consent for the exact origin is
 * mandatory: without it this returns before any request (deny = zero contact).
 * @param {string} input typed peer URL
 * @param {object} options {consent:{origin:string, allowed:boolean},
 *   fetchImpl, pageOrigin, perFileTimeoutMs, totalTimeoutMs, maxBytes, now}
 */
export async function fetchPeerArtifacts(input, options = {}) {
  const classified = classifyTargetUrl(input, options);
  if (!classified.ok) {
    return { ok: false, reason: classified.reason, requests: 0, originsContacted: [], findings: [], artifacts: null };
  }
  const consent = options.consent;
  if (!consent || consent.allowed !== true || consent.origin !== classified.origin) {
    return {
      ok: false, reason: "consent-required", requests: 0, originsContacted: [],
      origin: classified.origin, baseUrl: classified.baseUrl,
      findings: [finding("consent_required", "fail",
        `No consent is recorded for ${classified.origin}, so nothing was contacted.`,
        "Ask the visitor to allow the check for this exact origin first.")],
      artifacts: null,
    };
  }
  const ctx = makeContext(options);
  if (typeof ctx.fetchImpl !== "function") {
    return { ok: false, reason: "fetch-unavailable", requests: 0, originsContacted: [], findings: [], artifacts: null };
  }
  const fetched = await fetchArtifactsFromBase(classified.baseUrl, ctx, { networkHint: classified.networkHint });
  return {
    ok: true,
    origin: classified.origin,
    baseUrl: fetched.effectiveBase || classified.baseUrl,
    networkHint: classified.networkHint,
    requests: ctx.requests,
    originsContacted: fetched.originsContacted,
    needsReconsent: fetched.needsReconsent || null,
    findings: fetched.findings,
    artifacts: fetched.artifacts,
  };
}

/**
 * Fetch a bundled synthetic sample peer from this same site. No external
 * contact and no consent needed; the same caps and timeouts apply.
 */
export async function fetchSampleArtifacts(sampleId, options = {}) {
  const sample = SAMPLES[sampleId];
  if (!sample) return { ok: false, reason: `Unknown sample peer: ${sampleId}`, requests: 0, artifacts: null, findings: [] };
  const baseUrl = options.baseUrl || new URL(sample.path, import.meta.url).href;
  const ctx = makeContext(options);
  if (typeof ctx.fetchImpl !== "function") {
    return { ok: false, reason: "fetch-unavailable", requests: 0, artifacts: null, findings: [] };
  }
  const fetched = await fetchArtifactsFromBase(baseUrl, ctx, { networkHint: sample.network });
  return {
    ok: true, sample: sampleId, baseUrl,
    requests: ctx.requests,
    originsContacted: fetched.originsContacted,
    needsReconsent: null,
    findings: fetched.findings,
    artifacts: fetched.artifacts,
  };
}
