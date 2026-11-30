// Structural specs that walk the whole of src/ several times parse each file once and share the tree
// (#202). Parsing is what costs: under V8 coverage (`test:cov`, so CI) it is about six times slower,
// and a test that parsed every file twice passed Vitest's 5 s default. The cause is fixed here, not the
// timeout (TS-31); what the gates detect is unchanged (AR-30, BR-002-27).
import * as ts from 'typescript';

const parsed = new Map<string, ts.SourceFile>();

/**
 * The syntax tree of `source`, with parent nodes set. The same file name and text give the same
 * tree, so callers only read it; a different text under a name already seen is parsed again.
 */
export function parse(file: string, source: string): ts.SourceFile {
  const cached = parsed.get(file);
  if (cached?.text === source) return cached;
  const syntax = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  parsed.set(file, syntax);
  return syntax;
}
