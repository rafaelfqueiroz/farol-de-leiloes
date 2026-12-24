// SC-15 (SPEC-008, #8): a URL path can hold a capability, the token of a one-click unsubscribe link
// (RFC 8058 posts to it). Every place that writes a path to a log or to Sentry passes it through
// here. The API's own routes under /unsubscribe are short words; a token is 56 characters.
const UNSUBSCRIBE_TOKEN = /(\/unsubscribe\/)[^/?#\s"']{24,}/gi;

export function redactCapabilities(text: string): string {
  return text.replace(UNSUBSCRIBE_TOKEN, '$1[redacted]');
}
