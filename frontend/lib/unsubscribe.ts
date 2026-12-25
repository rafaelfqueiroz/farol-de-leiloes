// SPEC-008 BR-008-12: what the unsubscribe page and its routes share. The token travels in the
// page's fragment, which a browser never sends to a server.

/** The page a link of an e-mail opens: `/avisos/cancelar#<token>`. */
export const UNSUBSCRIBE_PAGE = '/avisos/cancelar';

/** The shape a token may have (the API alone says whether it is good). */
const TOKEN = /^[A-Za-z0-9_-]{1,512}$/;

export function isUsableToken(token: string): boolean {
  return TOKEN.test(token);
}
