// Features that can be left out of a build. The switches are in .env, and an
// environment variable of the same name overrides them for one run.

/** Graph codes: the Code tab and the context menu's Set as code input. */
export const GRAPH_CODES = import.meta.env.VITE_GRAPH_CODES === "true";

/** Loss decoding: the Loss tab and per-qubit transmissions. Needs a code to decode. */
export const LOSS_DECODING = GRAPH_CODES && import.meta.env.VITE_LOSS_DECODING === "true";
