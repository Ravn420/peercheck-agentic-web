// Orchestration: fetch (peer-fetch.js, the only network code) then check
// (checker.js, pure). Callers bind the result into state.js themselves, so
// the page, site actions and bridge can each decide what a result means in
// their own context.

import { checkPeer, SAMPLES } from "./checker.js";
import { fetchPeerArtifacts, fetchSampleArtifacts, classifyTargetUrl } from "./peer-fetch.js";

const failedRun = (reason, extra = {}) => ({ ok: false, reason, contacted: false, ...extra });

/** Peer URL the runtime link slot expects: <base>/<network_name>.
 *  Defence in depth behind the checker's name whitelist: a network name
 *  outside ^[A-Za-z0-9_-]+$ (e.g. "//evil.example/x") must never resolve
 *  cross-origin, so fall back to the consented base URL itself. */
export function peerLinkUrl(baseUrl, networkName) {
  if (!baseUrl || !networkName) return baseUrl || null;
  if (!/^[A-Za-z0-9_-]+$/.test(networkName)) return baseUrl;
  const base = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  const url = new URL(networkName, base);
  return url.origin === new URL(base).origin ? url.href : baseUrl;
}

/**
 * Check a bundled synthetic sample peer. Same-origin only; contacts nothing
 * outside this site.
 */
export async function runSampleCheck(sampleId, options = {}) {
  const sample = SAMPLES[sampleId];
  if (!sample) return failedRun(`Unknown sample peer: ${sampleId}`);
  const fetched = await fetchSampleArtifacts(sampleId, options);
  if (!fetched.ok) return failedRun(fetched.reason);
  const peerUrl = peerLinkUrl(fetched.baseUrl, sample.network);
  const result = await checkPeer(fetched.artifacts, {
    label: sample.label,
    sample: sampleId,
    synthetic: true,
    peerUrl,
    origin: fetched.originsContacted[0],
  });
  return { ok: true, result, peerUrl, baseUrl: fetched.baseUrl, requests: fetched.requests, contacted: true };
}

/**
 * Check a visitor-typed external peer. Without recorded consent for the exact
 * origin this returns {ok:false} and makes zero requests. With consent, fetch
 * failures (CORS, unreachable, redirect, timeout) still produce a BLOCK
 * result with findings: unverified peers fail closed, honestly labelled.
 */
export async function runUrlCheck(input, options = {}) {
  const classified = options.classified || classifyTargetUrl(input, options);
  if (!classified.ok) return failedRun(classified.reason, { requests: 0 });
  const fetched = await fetchPeerArtifacts(input, { ...options, classified });
  if (!fetched.ok) {
    return failedRun(fetched.reason, {
      requests: 0, origin: classified.origin,
      baseUrl: classified.baseUrl, findings: fetched.findings,
    });
  }
  const networkName = fetched.artifacts?.networkName || classified.networkHint;
  const peerUrl = peerLinkUrl(fetched.baseUrl, networkName);
  const result = await checkPeer(fetched.artifacts, {
    label: classified.origin,
    peerUrl,
    origin: classified.origin,
  });
  return {
    ok: true, result, peerUrl, baseUrl: fetched.baseUrl,
    origin: classified.origin, requests: fetched.requests, contacted: true,
    needsReconsent: fetched.needsReconsent || null,
  };
}
