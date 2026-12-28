// Synthetic sample peer read action.
export const registerActions = (actions) => {
  actions.register({
    name: "get_sample_state",
    description: "Read this synthetic sample peer's public offer and the details it asks for.",
    effect: "read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: () => ({ synthetic: true, brand: "Maya's Rental Listing (synthetic)", note: "Synthetic quoting peer that asks for exact date of birth and street address \u2014 PeerCheck counter-offers an age band and suburb (ALLOW-LESS)." }),
  });
};
