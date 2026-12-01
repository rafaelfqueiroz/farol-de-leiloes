// A `next` query parameter says where to go after signing in (SPEC-012: "Entrar para assinar"
// returns to /plans; SPEC-005 BR-005-03: the account prompt returns to the same search, filters
// included). It comes from the address bar, so only a path inside this site is followed: anything
// with a scheme, a host, a protocol-relative start, a backslash, whitespace or a control character
// would be an open redirect, and so would anything percent-encoded in the PATH, which a router may
// decode into one of those. The path is plain characters only, no `.`, `..` or empty segment, and never the BFF
// (`/api/…` is not a page to land on). The QUERY may carry `%XX` escapes (an accented city is
// `%C3%A9`), `,`, `+` and `*` (URLSearchParams writes it unescaped), because a filtered search
// needs them; a query cannot change where the browser goes, but an escaped control character
// (CR, LF, NUL) is still refused. `*` stays out of the path.
const QUERY_CHAR = String.raw`[\w\-.~=&+,*]|%[0-9A-Fa-f]{2}`;
const SAFE_PATH = new RegExp(String.raw`^\/(?![/\\])[\w\-./~]*(\?(?:${QUERY_CHAR})*)?$`);
const ESCAPED_CONTROL = /%(?:[01][0-9A-Fa-f]|7[Ff])/;
const API_PREFIX = /^\/api(?:[/?]|$)/i;
const MAX_PATH_LENGTH = 200;
const MAX_LENGTH = 1000;

/** The path to go to, or null when `raw` is absent or not a same-site page path. */
export function safeNextPath(raw: string | null): string | null {
  if (raw === null || raw.length > MAX_LENGTH) return null;
  if (!SAFE_PATH.test(raw) || API_PREFIX.test(raw)) return null;
  const [path = '', query = ''] = raw.split('?');
  if (path.length > MAX_PATH_LENGTH || ESCAPED_CONTROL.test(query)) return null;
  // `.` and `..` segments and empty ones (`//`) are refused, not resolved: a router or browser
  // would collapse them and could land on `/api/…` or a protocol-relative host (SC-10). Only a
  // trailing slash may end in an empty segment; a `.`-leading name such as `.well-known` is a name.
  const segments = path.slice(1).split('/');
  const last = segments.length - 1;
  const unsafe = segments.some(
    (segment, i) => segment === '.' || segment === '..' || (segment === '' && i !== last),
  );
  return unsafe ? null : raw;
}

/** `path` with `?next=` carrying `next`, or `path` alone when there is no safe `next`. */
export function withNext(path: string, next: string | null): string {
  const safe = safeNextPath(next);
  return safe === null ? path : `${path}?next=${encodeURIComponent(safe)}`;
}
