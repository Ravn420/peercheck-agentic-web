// Shared read for the good synthetic sample peer. Public facts only.
export const registerActions = (actions) => {
  actions.register({
    name: "get_sample_state",
    description: "Read this synthetic sample peer's public offer and the details it asks for.",
    effect: "read", availability: "bridge", callerOrigins: ["*"],
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: () => ({ synthetic: true, brand: "Good Sample Quotes", note: "Synthetic quoting peer that asks for exact date of birth and street address \u2014 PeerCheck counter-offers an age band and suburb (ALLOW-LESS)." }),
  });
};
