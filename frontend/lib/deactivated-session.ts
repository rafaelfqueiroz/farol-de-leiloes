// SPEC-009 BR-009-20 (point 9 of the approved frames): where a person whose live session is refused
// because the account was deactivated ends up: the sign-in page, which says so. It is a full-page
// load on purpose, so nothing of the ended session stays in memory and no guard's own redirect to
// /login can overtake it.

/** The sign-in page showing "Sua conta está desativada" (the Google return uses the same address). */
export const DEACTIVATED_SIGN_IN_PATH = '/login?error=ACCOUNT_DEACTIVATED';

/**
 * Leaves for the sign-in page with the message. False, doing nothing, when the browser is already
 * there, so a cookie that could not be cleared never reloads the page for ever.
 */
export function goToDeactivatedSignIn(location: Location = window.location): boolean {
  if (`${location.pathname}${location.search}` === DEACTIVATED_SIGN_IN_PATH) return false;
  location.replace(DEACTIVATED_SIGN_IN_PATH);
  return true;
}
