// Run the PeerCheck safety vectors: node run-vectors.mjs
import { readFileSync } from "node:fs";
import { negotiate, extractAsksFromText, scanInstructions, validateOffer } from "./peercheck-negotiate.js";
const { cases } = JSON.parse(readFileSync(new URL("./vectors.json", import.meta.url), "utf8"));
let pass = 0, fail = 0;
for (const c of cases) {
  let got;
  if (c.kind === "negotiate") { const r = negotiate(c.asks);
    got = { verdict: r.verdict, share: r.share,
      withheld: r.withheld.map((w) => ({ field: w.field, counter: w.counter })), blocked: r.blocked };
  } else if (c.kind === "extract") got = { fields: extractAsksFromText(c.text).map((a) => a.field) };
  else if (c.kind === "offer") { const r = validateOffer(c.slip,
      new Date(c.now || "2026-12-28T00:10:00.000Z"));
    got = { ok: r.ok, codes: r.errors.map((e) => e.code) }; }
  else got = { hits: scanInstructions(c.text).map((h) => `${h.kind}:${h.field || ""}`) };
  const ok = JSON.stringify(got) === JSON.stringify(c.expect);
  console.log(`${ok ? "PASS" : "FAIL"} ${c.name}`);
  if (ok) pass++; else { fail++; console.log("  got", JSON.stringify(got), "want", JSON.stringify(c.expect)); }
}
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
