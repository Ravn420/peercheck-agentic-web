# PeerCheck demo — storyboard, script, and shot-list

Prepared for Jay to record personally (Devpost requires the entrant explaining the
project on camera/in person — NOT AI-generated narration). Target runtime ~96s.

## Screenshot shot-list (captured 2027-01-02 from the live site)

1. `01-maya-allow-less.png` — Maya ALLOW-LESS result (harness capture).
2. `02-hostile-block.png` — hostile tax-ID sample BLOCK (harness capture).
3. `03-broken-block.png` — broken listing BLOCK (harness capture).
4. `04-maya-receipt.png` — Maya receipt after share toggle (harness capture).
5. `06-consent-decline-zero-requests.png` — "Contact this peer?" consent dialog (in-app browser capture).
6. Still to capture at higher quality if wanted: landing/problem setup and the offer-slip toggles close-up.

## Storyboard + spoken script (Jay speaks; clicks shown)

### 0:00–0:08 — Establish the problem
On screen: landing page, Maya summary visible. No clicks yet; point to the demo button.
Jay says: "I'm Jay, and this is PeerCheck. The problem is simple: an agent is about to overshare at the first step of a rental enquiry. Maya's agent is being asked for seven exact details before an inspection, including her date of birth, street address, email, phone, full name, live location and exact income."

### 0:08–0:22 — Rehearse Maya before anything moves
Click "Try the 60-second demo"; wait for the Maya result.
Jay says: "I rehearse the ask first. This is a labelled synthetic sample, so nothing outside this site is contacted. PeerCheck reads the declared request and applies deterministic rules before any agent call."

### 0:22–0:39 — ALLOW-LESS counter-offer
On screen: Maya ALLOW-LESS result; scroll to the offer slip. Do not click Proceed.
Jay says: "The result is ALLOW-LESS, not a blanket yes. Seven details were asked for; five get reduced answers, and two stay withheld. So the counter-offer can provide an age band instead of an exact date of birth, a suburb instead of a street address, a relay address instead of direct contact, a first name instead of a full name, and an income band instead of exact income. The two exact values that have no safe counter-offer remain private."

### 0:39–0:52 — Visitor control and receipt
Toggle one share checkbox off and back on; scroll to the final sharing receipt.
Jay says: "The visitor still controls the reduced share list. If I toggle a field, the offer slip and receipt update, and PeerCheck resets any previous proceed approval. The receipt records what would be shared, what is withheld, and that zero exact values were sent as asked."

### 0:52–1:04 — Human approval gate
Point to Proceed / Decline. Click Decline for the recorded run.
Jay says: "Nothing proceeds automatically. The final step is an explicit human choice. I can proceed with reduced answers only, or decline and send nothing. For this demo, I'm declining, so no peer is released to the pilot."

### 1:04–1:17 — Hostile BLOCK sample
Select "Second listing asking for tax ID up front (synthetic)"; wait for the result.
Jay says: "Now I'll switch to a hostile sample. This listing tries to elicit a tax ID, API key, password and full card number up front. PeerCheck returns BLOCK. There is no counter-offer, no approval step, and no runtime loaded: nothing is sent."

### 1:17–1:29 — Consent-before-contact decline
Paste an authorized rehearsal URL; click "2. Rehearse before sharing"; click "Decline — 0 requests".
Jay says: "For an external site, PeerCheck asks for consent before making the limited check. I'm declining at this gate. The visible result is zero requests made: the site was not contacted."

### 1:29–1:36 — Closing line
Leave the zero-request status visible, or return to the Maya result/receipt.
Jay says: "PeerCheck is not a trust verdict and it does not send data on my behalf. It gives the agent and the person a practical counter-offer: share less, keep the exact values private, and ask before contact."

## Must not be faked

- Jay must personally narrate and ideally appear on camera; no AI narration, text-to-speech, or voice cloning claiming to be Jay.
- Do not fabricate verdicts, request counts, screenshots, or network results; capture only states the live site visibly produces.
- Keep "synthetic" labels visible; do not present samples as real people/businesses or adoption evidence.
- Do not click Proceed to an external contact in the recording unless separately authorized and clearly labelled synthetic/bounded; the safe cut stops at decline/no-data.
- The deterministic checker decides ALLOW / ALLOW-LESS / BLOCK; the model only explains.
