// model-picker.js — searchable OpenRouter model catalog for AI model settings.
//
// The catalog endpoint is public: no API key is sent, so picking a model never
// exposes the visitor's key. Model names/ids are untrusted remote text; callers
// must render them with textContent only (ui.js does). Selecting a model only
// fills the same Model field manual entry uses — saving/applying is unchanged,
// the default stays openrouter/free, and nothing here adds a paid fallback.

import { normalizeModelName } from "./model.js";

export const OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models";

// True when a Provider URL points at OpenRouter (any path on the host).
export function isOpenRouterRouter(router) {
  try {
    return new URL(String(router || "")).hostname.toLowerCase() === "openrouter.ai";
  } catch {
    return false;
  }
}

// Free means the :free variant, the free-models router itself, or zero
// prompt AND completion pricing. Missing/unparseable pricing is not free.
export function isFreeOpenRouterModel(item) {
  const id = normalizeModelName(item?.id);
  if (id === "openrouter/free" || id.endsWith(":free")) return true;
  const prompt = Number.parseFloat(item?.pricing?.prompt);
  const completion = Number.parseFloat(item?.pricing?.completion);
  return Number.isFinite(prompt) && Number.isFinite(completion)
    && prompt === 0 && completion === 0;
}

// Parse a /models payload into [{id, name, free}], deduped by id, free models
// first then alphabetical by name. Entries without a usable id are dropped.
export function parseOpenRouterModels(body) {
  const seen = new Set();
  const models = [];
  for (const item of Array.isArray(body?.data) ? body.data : []) {
    const id = normalizeModelName(item?.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const name = String(item?.name || "").trim() || id;
    models.push({ id, name, free: isFreeOpenRouterModel(item) });
  }
  models.sort((a, b) => Number(b.free) - Number(a.free)
    || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return models;
}

// Case-insensitive substring search over name and id; blank query = all.
export function filterOpenRouterModels(models, query) {
  const needle = String(query || "").trim().toLowerCase();
  if (!needle) return [...(models || [])];
  return (models || []).filter((m) =>
    (needle === "free" && m.free) ||
    m.name.toLowerCase().includes(needle) || m.id.toLowerCase().includes(needle));
}

// One catalog load per loader, cached in memory for the session. A failed load
// is not cached, so reopening settings retries; the manual Model field stays
// usable either way. fetchFn is injectable for tests; no key is ever sent.
export function createOpenRouterModelLoader(fetchFn = (...args) => fetch(...args)) {
  let cached = null;
  return {
    load() {
      if (!cached) {
        cached = (async () => {
          const response = await fetchFn(OPENROUTER_MODELS_URL, { cache: "no-store" });
          if (!response?.ok) throw new Error(`model list HTTP ${response?.status || "?"}`);
          const models = parseOpenRouterModels(await response.json());
          if (!models.length) throw new Error("model list was empty");
          return models;
        })();
        cached.catch(() => { cached = null; });
      }
      return cached;
    },
  };
}

// Write a picked model into the Model field exactly as manual entry would,
// then fire input so existing listeners (profile name, hints) run.
export function applyModelSelection(modelField, id) {
  const model = normalizeModelName(id);
  if (!modelField || !model) return "";
  modelField.value = model;
  if (typeof modelField.dispatchEvent === "function" && typeof Event === "function") {
    modelField.dispatchEvent(new Event("input", { bubbles: true }));
  }
  return model;
}
