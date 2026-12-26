// DV-27: which `gh api` calls merge, move main, or change what protects it. Reads and every other
// write, such as a comment, an issue or a board field, are not among them.
import { parseArguments } from './shell.mjs';

const VALUED =
  '-X --method -H --header -f --raw-field -F --field --input -q --jq -t --template -p --preview ' +
  '--cache --hostname';
const FIELDS = ['-f', '--raw-field', '-F', '--field'];

/** Endpoints whose every write is one of those, whatever its body says. */
const GUARDED_ENDPOINTS = [
  /\/pulls\/[^/]+\/merge$/,
  /\/merges$/,
  /\/git\/refs\/heads\/main$/,
  /\/branches\/.+\/protection(?:\/|$)/,
  /\/rulesets(?:\/|$)/,
];
/** Writes a file with a commit, on main unless the body names another branch. */
const CONTENTS = /\/contents\//;
const GUARDED_MUTATIONS =
  /\b(?:mergePullRequest|enablePullRequestAutoMerge|mergeBranch|createCommitOnBranch|updateRefs?|deleteRef|(?:create|update|delete)(?:BranchProtectionRule|RepositoryRuleset))\b/;
const GRAPHQL_STRING = /"""[\s\S]*?"""|"(?:\\.|[^"\\])*"/g;

/** The path of an endpoint, without its host, its query string and its percent-encoding. */
function pathOf(endpoint) {
  const path = endpoint
    .replace(/^https?:\/\/[^/]+/, '')
    .replace(/[?#].*$/, '')
    .replace(/^\/*/, '/')
    .replace(/\/+$/, '');
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** A body given as JSON text. Empty for any other text. */
function jsonBody(text) {
  try {
    return Object(JSON.parse(text));
  } catch {
    return {};
  }
}

/** Whether `gh api <args>`, with `stdin` as its input, is one of the calls above. */
export function changesMain(args, stdin) {
  const { options, operands } = parseArguments(args, { valued: VALUED.split(' ') });
  // `-X=PUT` is `-X PUT`.
  const values = (...names) =>
    options
      .filter(({ name }) => names.includes(name))
      .map(({ value }) => (value ?? '').replace(/^=/, ''));

  const inputs = values('--input');
  const body = inputs.includes('-') ? jsonBody(stdin) : {};
  const pairs = values(...FIELDS);
  for (const pair of pairs) {
    const equals = pair.indexOf('=');
    const value = pair.slice(equals + 1);
    body[pair.slice(0, equals)] = value === '@-' ? stdin : value;
  }

  const path = pathOf(operands[0] ?? '');
  if (path === '/graphql') {
    return GUARDED_MUTATIONS.test(String(body.query ?? '').replace(GRAPHQL_STRING, '""'));
  }
  const method = values('-X', '--method').at(-1) ?? (pairs.length + inputs.length ? 'POST' : 'GET');
  if (['GET', 'HEAD'].includes(method.toUpperCase())) return false;
  if (CONTENTS.test(path)) {
    // A body in a file may name any branch.
    const isUnknown = inputs.some((input) => input !== '-');
    return !isUnknown && ['main', 'refs/heads/main'].includes(body.branch ?? 'main');
  }
  return GUARDED_ENDPOINTS.some((endpoint) => endpoint.test(path));
}
