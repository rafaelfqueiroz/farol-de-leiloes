// SPEC-008 part L: the check of every url of a block (`button`, `copy-link`, `property-item`,
// `showing`) and of footer links: http or https, no user name or password in it, and our own site
// only. Nothing else in a message is checked. Pure (AR-05 spirit): no framework, no I/O.

/** SC-15: an address may carry a token, so the refusal says nothing of it. */
const REFUSED = 'An e-mail link that is not a page of the site was refused';

/** `url` as the e-mail writes it, or a throw: a message with a foreign link is never sent. */
export function siteLink(url: string, siteUrl: string): string {
  const parsed = URL.parse(url);
  if (
    parsed === null ||
    (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.origin !== new URL(siteUrl).origin
  ) {
    throw new Error(REFUSED);
  }
  return parsed.href;
}
