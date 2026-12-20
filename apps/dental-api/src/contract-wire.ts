/** Key-derivation domain of the stored national-id blind-index tokens: changing it would orphan every stored token, so it keeps its spelling for good. */
export const NID_TOKEN_DOMAIN = "kiorex:nid-token" as const;
