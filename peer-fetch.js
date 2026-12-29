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
const originOf = (url) => { try { return new URL(url).origin; } catch { return null; } };
const LOCAL_ONLY_SUFFIXES = [".local", ".internal", ".lan", ".home"];
const IPV4_RE = /^\d+\.\d+\.\d+\.\d+$/;
const IPV6_LINK_LOCAL_RE = /^fe[89ab]/;
const IPV6_ULA_RE = /^f[cd]/;
const sharedDecoder = new TextDecoder();
const sharedEncoder = new TextEncoder();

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

function ipv6Groups(host) {
  let text = host.toLowerCase();
  if (text.includes(".")) {
    const lastColon = text.lastIndexOf(":");
    if (lastColon < 0) return null;
    const octets = text.slice(lastColon + 1).split(".").map(Number);
    if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    const high = ((octets[0] << 8) | octets[1]).toString(16);
    const low = ((octets[2] << 8) | octets[3]).toString(16);
    text = `${text.slice(0, lastColon + 1)}${high}:${low}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const zeros = halves.length === 2 ? 8 - left.length - right.length : 0;
  if ((halves.length === 2 && zeros < 1) || (halves.length === 1 && left.length !== 8)) return null;
  const parts = [...left, ...Array(zeros).fill("0"), ...right];
  if (parts.length !== 8 || parts.some((part) => !/^[0-9a-f]{1,4}$/.test(part))) return null;
  return parts.map((part) => parseInt(part, 16));
}

function isPrivateMappedIPv6(host) {
  const groups = ipv6Groups(host);
  if (!groups || groups.slice(0, 5).some((part) => part !== 0) || groups[5] !== 0xffff) return false;
  const ipv4 = [groups[6] >> 8, groups[6] & 255, groups[7] >> 8, groups[7] & 255].join(".");
  return isPrivateIPv4(ipv4);
}

function isPrivateHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost")) return "loopback name";
  if (LOCAL_ONLY_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    return "local-only name";
  }
  if (IPV4_RE.test(host)) return isPrivateIPv4(host) ? "private/loopback IP address" : null;
  if (host.includes(":")) {
    // IPv6 literal: loopback, unspecified, link-local, unique-local, and
    // IPv4-mapped private addresses are rejected.
    if (host === "::1" || host === "::") return "loopback IP address";
    if (IPV6_LINK_LOCAL_RE.test(host)) return "link-local IP address";
    if (IPV6_ULA_RE.test(host)) return "private IP address";
    if (isPrivateMappedIPv6(host)) return "private IP address";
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

async function readBodyCapped(response, maxBytes, signal) {
  const declared = Number(response.headers?.get?.("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return { tooLarge: true };
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    const cancelOnAbort = () => { reader.cancel().catch(() => {}); };
    signal?.addEventListener("abort", cancelOnAbort, { once: true });
    const chunks = [];
    let total = 0;
    try {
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
    } finally {
      signal?.removeEventListener("abort", cancelOnAbort);
    }
    if (chunks.length === 1) return { text: sharedDecoder.decode(chunks[0]) }; // no copy
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return { text: sharedDecoder.decode(bytes) };
  }
  const text = await response.text();
  if (sharedEncoder.encode(text).byteLength > maxBytes) return { tooLarge: true };
  return { text };
}

/**
 * Fetch one file inside the consent scope. Returns a discriminated result;
 * cross-origin redirects are discarded, never returned as content.
 */
async function fetchOne(url, ctx, expectedOrigin = originOf(url)) {
  const remaining = ctx.deadline - ctx.now();
  if (remaining <= 0) return { kind: "timeout", url };
  if (ctx.requests >= FETCH_LIMITS.maxFiles) return { kind: "budget", url };
  const controller = new AbortController();
  let rejectTimeout;
  const timeoutPromise = new Promise((_, reject) => { rejectTimeout = reject; });
  const timer = setTimeout(() => {
    controller.abort();
    rejectTimeout(Object.assign(new Error("peer fetch timed out"), { name: "AbortError" }));
  }, Math.min(ctx.perFileTimeoutMs, remaining));
  ctx.requests += 1;
  let response;
  try {
    response = await Promise.race([ctx.fetchImpl(url, {
      method: "GET",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "follow",
      signal: controller.signal,
      headers: { accept: "application/json" },
    }), timeoutPromise]);
    const finalUrl = response.url || url;
    const finalOrigin = finalUrl === url ? expectedOrigin : originOf(finalUrl);
    if (finalOrigin && finalOrigin !== expectedOrigin) {
      try { await response.body?.cancel?.(); } catch { /* discard */ }
      return { kind: "redirect", url, finalUrl, finalOrigin };
    }
    if (!response.ok) return { kind: "http", url, status: response.status };
    const body = await Promise.race([readBodyCapped(response, ctx.maxBytes, controller.signal), timeoutPromise]);
    if (body.tooLarge) return { kind: "too-large", url };
    return { kind: "ok", url, finalUrl, text: body.text };
  } catch (error) {
    try { await response?.body?.cancel?.(); } catch { /* body may be locked or closed */ }
    if (error?.name === "AbortError") return { kind: "timeout", url };
    // Browsers report CORS blocks and network failures identically; the
    // finding says so honestly instead of guessing.
    return { kind: "unreachable", url, errorName: error?.name || "Error" };
  } finally {
    clearTimeout(timer);
  }
}

const fetchUnavailable = (extra = {}) =>
  ({ ok: false, reason: "fetch-unavailable", requests: 0, findings: [], artifacts: null, ...extra });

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

/** Cross-origin redirect: body already discarded in fetchOne; signal re-consent. */
function redirectOutcome(result, what, originsContacted, artifactsExtra = {}, fixSuffix = "") {
  const findings = [finding("redirect_cross_origin", "fail",
    `The ${what} request redirected to a different origin (${result.finalOrigin}). The redirected content was discarded unread.`,
    `Ask for fresh consent for the new origin${fixSuffix}.`)];
  return {
    findings, originsContacted,
    needsReconsent: { origin: result.finalOrigin, url: result.finalUrl },
    artifacts: { ...artifactsExtra, fetchFindings: findings, originsContacted },
  };
}

/**
 * Fetch manifest + network for a base URL already inside consent scope.
 * Shared by external peers and bundled same-origin samples.
 */
async function fetchArtifactsFromBase(baseUrl, ctx, { networkHint = null } = {}) {
  const findings = [];
  const baseOrigin = new URL(baseUrl).origin;
  const originsContacted = [baseOrigin];
  let manifestText = null, manifest = null, effectiveBase = baseUrl;

  let manifestResult = await fetchOne(new URL("agent-manifest.json", baseUrl).href, ctx, baseOrigin);
  if (manifestResult.kind === "redirect") {
    return redirectOutcome(manifestResult, "manifest", originsContacted, {},
      ", or host the manifest without a cross-origin redirect");
  }
  if (manifestResult.kind === "http" && manifestResult.status === 404 && networkHint) {
    // Runtime peer URL shape <base>/<network_name>: try the parent folder.
    const parent = new URL("../", baseUrl).href;
    if (new URL(parent).origin === baseOrigin && parent !== baseUrl) {
      const parentResult = await fetchOne(new URL("agent-manifest.json", parent).href, ctx, baseOrigin);
      if (parentResult.kind === "ok") { manifestResult = parentResult; effectiveBase = parent; }
      else if (parentResult.kind === "redirect") {
        return redirectOutcome(parentResult, "manifest", originsContacted);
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
    if (networkUrl && networkUrl.origin !== baseOrigin) {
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
      const networkResult = await fetchOne(networkUrl.href, ctx, baseOrigin);
      if (networkResult.kind === "redirect") {
        return redirectOutcome(networkResult, "network file", originsContacted,
          { manifestText, manifest, networkName: entry.name });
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
  // Callers that already classified (check-runner/site-actions) pass it in
  // to avoid re-parsing/re-validating the same URL up to three times.
  const classified = options.classified || classifyTargetUrl(input, options);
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
    return fetchUnavailable({ originsContacted: [] });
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
    return fetchUnavailable();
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
