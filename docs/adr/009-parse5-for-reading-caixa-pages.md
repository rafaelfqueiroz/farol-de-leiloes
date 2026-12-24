# ADR-009 — parse5 reads Caixa pages

**Status:** Accepted (2026-12-24), owner decision
**Date:** 2026-12-24
**Related:** SPEC-004, BR-004-20, BR-004-21, SC-19, SC-24, DV-31, #330

## Context

Caixa's pages were read with `cheerio`. Its dependency tree carries the advisories GHSA-42h4-gpjh-8xhf and GHSA-67qx-9g9r-35qr in `domutils`, with no release of it compatible with `cheerio`, so the dependency audit gate could not pass while `cheerio` stayed.

The product needs a few reads of an untrusted page: its elements, their text and attributes, and the markup of one box. `parse5`, the parser that follows the browsers' own parsing algorithm, was already doing the parsing underneath `cheerio`.

## Options

1. **`parse5` directly** (chosen). Already the parser in use, and its only dependency is `entities`. The product writes the few tree reads it needs (`backend/src/common/html/html-tree.ts`).
2. **`htmlparser2`.** Depends on `domutils`, and does not follow the browser parsing algorithm.
3. **`node-html-parser` or `linkedom`.** Both reach `domutils` through `css-select`.
4. **`jsdom` or `happy-dom`.** Much larger dependency trees, for a browser environment the product does not need.
5. **A waiver on the audit gate.** Keeps the advisories in the dependency tree.

## Decision

Option 1: `parse5` replaces `cheerio` for reading Caixa pages.

The reader also has robustness limits (SC-24, BR-004-21):

| Limit per page | Value | Largest Caixa test fixture |
|---|---|---|
| Elements and comments | 50,000 | 574 |
| Elements open inside one another | 512 | 15 |
| Characters of attribute names and values | 2 MiB | 17,901 |

Past a limit the page is unrecognised: a failed fetch of that one property (BR-004-21). The challenge check still looks at what such a page loads, within the first 256 KiB it reads (BR-004-20).

## Consequences

- One parsing dependency, plus `entities`, on the path that reads untrusted pages.
- The tree reads are the product's own code to maintain and test; there are no CSS selectors.
- The challenge check's second reading depends on two `parse5` internals, so the version is pinned exactly and `backend/package.json` names the tests to run on an upgrade.
- A real page that grows past a limit is reported as unrecognised until the limit is raised (runbook [caixa-import](../runbooks/caixa-import.md)).
