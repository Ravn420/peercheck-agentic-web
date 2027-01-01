// remote.js — the RemoteNetworkLoader intrinsic: fetch a peer origin's published
// Changed by agentic-web. See README.md in this folder for what changed.
// agent network (manifest + HOCON + coded-tool bundle) and make it runnable
// locally. This is the "fetch-and-run-locally" cross-origin composition model:
// there is no agent server — the caller's browser runs the peer's published files.

export async function fetchArtifact(url, options = {}) {
  const requestedOrigin = new URL(url).origin;
  const resp = await fetch(url, { ...options, credentials: "omit", redirect: "error" });
  const finalUrl = resp.url || url;
  if (new URL(finalUrl).origin !== requestedOrigin) {
    throw new Error(`cross-origin redirect refused for ${url}`);
  }
  return resp;
}

export async function fetchManifest(originUrl) {
  const base = originUrl.replace(/\/$/, "");
  const url = `${base}/agent-manifest.json`;
  const resp = await fetchArtifact(url); // public file: send no cookies; redirects fail closed
  if (!resp.ok) throw new Error(`manifest fetch ${resp.status} for ${url}`);
  const manifest = await resp.json();
  return { manifest, base, url };
}

export async function fetchText(url) {
  const resp = await fetchArtifact(url); // public file: send no cookies; redirects fail closed
  if (!resp.ok) throw new Error(`fetch ${resp.status} for ${url}`);
  return resp.text();
}

// Resolve a relative path against an origin base.
export function resolveUrl(base, path) {
  if (/^https?:\/\//i.test(path)) return path;
  return base.replace(/\/$/, "") + (path.startsWith("/") ? path : "/" + path);
}

// Artifacts declared by a peer must stay on the exact origin the visitor
// approved. Redirect rejection in fetchArtifact is separate: it cannot stop
// an untrusted manifest from naming another origin directly.
export function assertPeerArtifactUrl(url, peerBase, label = "peer artifact") {
  let target;
  let peerOrigin;
  try {
    target = new URL(url, peerBase);
    peerOrigin = new URL(peerBase).origin;
  } catch {
    throw new Error(`${label} URL is invalid; refusing to fetch it.`);
  }
  if (!["http:", "https:"].includes(target.protocol) || target.username || target.password) {
    throw new Error(`${label} URL must be a credential-free HTTP(S) URL.`);
  }
  if (target.origin !== peerOrigin) {
    throw new Error(`${label} origin ${target.origin} differs from approved peer origin ${peerOrigin}; refusing to contact it.`);
  }
  return target.href;
}

// Caches compiled peer sessions and enforces cycle + depth limits across hops.
export class RemoteRegistry {
  constructor({ maxDepth = 5, trace } = {}) {
    this.maxDepth = maxDepth;
    this.trace = trace;
    this.cache = new Map(); // key: `${origin}::${agentName}` -> Session
  }

  /**
   * Build the key for one network: the folder it is served from, then its name. The
   * cache, the cycle check and the engine's call chain all use this key.
   *
   * :param folder: The folder that holds the network's agent-manifest.json, with no "/"
   *     at the end.
   * :param name: The network name.
   * :return: The key.
   */
  static keyOf(folder, name) {
    return `${folder}::${name}`;
  }

  /**
   * Find the network that a partner address points to. A relative address, such as
   * "/other_network", is read the way a browser reads a link on the site of the network
   * that lists it. So in a partner network, it points to the partner's site.
   *
   * :param ref: The address, such as https://partner.example/tours/tours_network.
   * :param base: The folder of the network that lists ref, with no "/" at the end.
   * :return: The network's folder, its name (the last path segment, decoded) and its key.
   * :raises TypeError: When ref and base do not make a valid URL.
   */
  static peerOf(ref, base) {
    const target = new URL(ref, `${base}/`);
    const folder = new URL("./", target).href.replace(/\/$/, "");
    const name = RemoteRegistry.decodedSegment(target.pathname.split("/").filter(Boolean).pop());
    return {
      folder: folder,
      name: name,
      key: RemoteRegistry.keyOf(folder, name),
    };
  }

  /**
   * Undo the URL's percent-encoding of a path segment. The URL parser turns "my net" into
   * "my%20net", but the manifest lists the network as "my net".
   *
   * :param segment: The path segment, or undefined when the path has none.
   * :return: The decoded segment. A segment that is not valid encoding, such as "100%",
   *     and undefined come back unchanged.
   */
  static decodedSegment(segment) {
    if (segment === undefined) return segment;
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  }

  cacheKey(origin, agentName) {
    return RemoteRegistry.keyOf(origin, agentName);
  }

  get(origin, agentName) {
    return this.cache.get(this.cacheKey(origin, agentName));
  }

  set(origin, agentName, session) {
    this.cache.set(this.cacheKey(origin, agentName), session);
  }

  checkCycle(chain, origin, agentName) {
    const key = this.cacheKey(origin, agentName);
    if (chain.includes(key)) {
      const error = new Error(`composition cycle detected: ${[...chain, key].join(" -> ")}`);
      error.code = "COMPOSITION_CYCLE";
      throw error;
    }
    if (chain.length >= this.maxDepth) {
      const error = new Error(`composition depth limit (${this.maxDepth}) exceeded`);
      error.code = "COMPOSITION_DEPTH";
      throw error;
    }
  }
}
