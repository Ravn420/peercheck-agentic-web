// Synthetic sample peer read action.
export const registerActions = (actions) => {
  actions.register({
    name: "get_sample_state",
    description: "Read this synthetic sample peer's public offer and the details it asks for.",
    effect: "read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: () => ({ synthetic: true, brand: "Broken Sample Peer", note: "Synthetic broken peer: front_man mismatch and dangling tool reference \u2014 PeerCheck must BLOCK it." }),
  });
};
