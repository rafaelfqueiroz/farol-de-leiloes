// SPEC-010 BR-010-27: the WhatsApp consent is a log of answers; the current state is the latest
// one. Pure (AR-05).

export const WHATSAPP_ACTIONS = ['granted', 'withdrawn', 'declined'] as const;
export type WhatsappAction = (typeof WHATSAPP_ACTIONS)[number];

/**
 * `signup` is the sign-up's own record (none is written while the channel does not exist,
 * BR-010-27); the other two are the account's own answers.
 */
export const WHATSAPP_METHODS = ['signup', 'existing_account_prompt', 'privacy_page'] as const;
export type WhatsappMethod = (typeof WHATSAPP_METHODS)[number];

/** The methods an authenticated answer may carry (POST /privacy/whatsapp-consent). */
export const WHATSAPP_ANSWER_METHODS = ['existing_account_prompt', 'privacy_page'] as const;

/**
 * Version of the consent text the person saw (BR-010-27: the choice and the text version it refers
 * to are recorded). No screen shows a text while the WhatsApp channel does not exist; SPEC-025 puts
 * one back under a new version, and changing the text means changing this version in the same
 * change. Placeholder until the lawyer's review (Q-21).
 */
export const WHATSAPP_CONSENT_TEXT_VERSION = '0.1';

export type WhatsappConsentState = 'none' | WhatsappAction;

/** The state after the latest answer; `none` when the account never answered. */
export function consentState(latest: WhatsappAction | null): WhatsappConsentState {
  return latest ?? 'none';
}

/** Only a latest answer of `granted` is a consent: a withdrawal or a refusal is not (BR-010-27). */
export function hasConsent(latest: WhatsappAction | null): boolean {
  return latest === 'granted';
}

/** The sign-up checkbox is unticked by default; leaving it so is a recorded refusal (SC-29). */
export function signupAction(ticked: boolean): WhatsappAction {
  return ticked ? 'granted' : 'declined';
}

/**
 * Answering what the latest answer already says changes nothing, so it is not recorded again (the
 * log is the proof of each choice, not a counter of clicks). `null` (never answered) repeats nothing.
 */
export function repeatsLatest(latest: WhatsappAction | null, action: WhatsappAction): boolean {
  return latest === action;
}
