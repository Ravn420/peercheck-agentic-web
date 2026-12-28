// Synthetic partner read action (static files only; no runtime on this origin).
export const registerActions = (actions) => {
  actions.register({
    name: "get_partner_state",
    description: "Read this synthetic partner's enquiry-stage purpose checklist.",
    effect: "read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: () => ({ synthetic: true, stage: "pre-application enquiry",
      note: "Accept less: reduced answers are enough for an inspection enquiry." }),
  });
};
