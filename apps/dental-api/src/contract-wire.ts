// The ONLY file that writes the previous brand spelling: values and field names of the pinned @kiorly/vertical-framework 1.15.0,
// @kiorly/contracts and @kiorly/engines that this product still has to speak. Delete when the contracts 2.0.0 / engines 1.0.0 /
// framework cutover lands (a separate PR); every other file uses Kiorly names.

/** The hold channel of the Kiorly app (VerticalBookingHeld schema enum). */
export const HOLD_CHANNEL_KIORLY_APP = "KIOREX_APP" as const;
/** The marketplace connection field of the framework's OperatingContext. */
export const OPERATING_CONTEXT_CONNECTION_FIELD = "kiorex" as const;
export const OPERATING_CONTEXT_REACHABLE_FIELD = "kiorexReachable" as const;
/** providerOnboarding OperatingMode marketplace value and the reference-feed contract id, as the pinned libs validate them. */
export const OPERATING_MODE_MARKETPLACE = "KIOREX_MARKETPLACE" as const;
export const REFERENCE_FEED_CONTRACT = "kiorex.reference-feed.v1" as const;
/** Key-derivation domain of the stored national-id blind-index tokens: changing it would orphan every stored token, so it keeps its spelling for good. */
export const NID_TOKEN_DOMAIN = "kiorex:nid-token" as const;
/** Operating-mode reason codes produced by the pinned @kiorly/vertical-framework 1.15.0 (named in the message of MARKETPLACE_CLOSED). */
export const REASON_DISCONNECTED = "KIOREX_DISCONNECTED" as const;
export const REASON_UNREACHABLE = "KIOREX_UNREACHABLE" as const;
/** Field of the framework's resolved operating mode (served by GET /v1/mode). */
export const MODE_HARD_DEPENDENCY_FIELD = "hardKiorexDependency" as const;
/** licenceCode enum of the reference-feed contract. */
export const LICENCE_CODE_KIORLY_CURATED = "KIOREX_CURATED" as const;
