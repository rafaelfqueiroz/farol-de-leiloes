// The few reads the product makes of an HTML page, over parse5's tree (the parser that follows the
// browsers' own rules for broken markup). Untrusted input (SC-24): every walk here is iterative, so
// the depth of a page cannot exhaust the stack, and each read is one pass over the parsed tree. A
// question about every element's ancestors or whole text is therefore answered for all of them at
// once, never one at a time.
//
// A <template>'s content hangs off `content`, not `childNodes`. A walk down the tree goes into it;
// a walk up stops at it, because what is in a template is not inside the elements around it.
import * as parse5 from 'parse5';
import type { DefaultTreeAdapterTypes as Tree } from 'parse5';

export type HtmlElement = Tree.Element;

export function parseHtml(html: string): Tree.Document {
  return parse5.parse(html);
}

/** The markup inside an element, serialised again from the parsed tree. */
export function innerHtmlOf(element: HtmlElement): string {
  return parse5.serialize(element);
}

function isElement(node: Tree.Node): node is HtmlElement {
  return 'tagName' in node;
}

function childrenOf(node: Tree.Node): readonly Tree.Node[] {
  if ('content' in node) return [node.content];
  return 'childNodes' in node ? node.childNodes : [];
}

/** Every node under `root` in document order, leaving out `skip` and all it holds. */
function* descendantsOf(root: Tree.Node, skip?: Tree.Node): Generator<Tree.Node> {
  const pending = [...childrenOf(root)].reverse();
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node === skip) continue;
    yield node;
    const children = childrenOf(node);
    for (let i = children.length - 1; i >= 0; i--) pending.push(children[i] as Tree.Node);
  }
}

/** Every element under `root`, in document order. */
export function elementsOf(root: Tree.Node): HtmlElement[] {
  const elements: HtmlElement[] = [];
  for (const node of descendantsOf(root)) if (isElement(node)) elements.push(node);
  return elements;
}

/** The text under a node, comments left out; `skip` is an element whose text is not wanted. */
export function textOf(root: Tree.Node, skip?: HtmlElement): string {
  let text = '';
  for (const node of descendantsOf(root, skip))
    if (node.nodeName === '#text') text += valueOf(node);
  return text;
}

/**
 * The elements that have the class or sit in one that has it. `elements` must be in document order,
 * as `elementsOf` gives them: a parent is then decided before its children.
 */
export function elementsWithin(
  elements: readonly HtmlElement[],
  className: string,
): Set<HtmlElement> {
  const within = new Set<HtmlElement>();
  for (const element of elements) {
    const parent = parentElementOf(element);
    if (hasClass(element, className) || (parent !== null && within.has(parent))) {
      within.add(element);
    }
  }
  return within;
}

/**
 * The first element in document order, among those `accepts` takes, whose text once trimmed is
 * `wanted` (which holds no white space). The tree's text is laid out once and each element is a
 * range of it, so elements nested in each other do not read the same text again.
 */
export function firstElementWithText(
  root: Tree.Node,
  wanted: string,
  accepts: (element: HtmlElement) => boolean,
): HtmlElement | undefined {
  let text = '';
  const ranges: { element: HtmlElement; start: number; end: number }[] = [];
  // A function on the stack marks where the element opened before it ends.
  const pending: (Tree.Node | (() => void))[] = [root];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (typeof next === 'function') {
      next();
      continue;
    }
    if (next.nodeName === '#text') text += valueOf(next);
    if (isElement(next) && accepts(next)) {
      const range = { element: next, start: text.length, end: text.length };
      ranges.push(range);
      pending.push(() => {
        range.end = text.length;
      });
    }
    const children = childrenOf(next);
    for (let i = children.length - 1; i >= 0; i--) pending.push(children[i] as Tree.Node);
  }

  // Where the first character that is not white space stands, at or after each position.
  const nextInk = new Int32Array(text.length + 1);
  nextInk[text.length] = text.length;
  for (let i = text.length - 1; i >= 0; i--) {
    nextInk[i] = /\s/.test(text.charAt(i)) ? (nextInk[i + 1] as number) : i;
  }
  return ranges.find(({ start, end }) => {
    const from = nextInk[start] as number;
    const to = from + wanted.length;
    return to <= end && text.startsWith(wanted, from) && (nextInk[to] as number) >= end;
  })?.element;
}

/** The text an element holds itself, not through a child element. */
export function ownTextOf(element: HtmlElement): string {
  return childrenOf(element)
    .filter((node) => node.nodeName === '#text')
    .map(valueOf)
    .join('');
}

function valueOf(node: Tree.Node): string {
  return (node as Tree.TextNode).value;
}

export function childElementsOf(element: HtmlElement): HtmlElement[] {
  return childrenOf(element).filter(isElement);
}

/** The element an element sits directly in; null at the top of the page or of a template. */
export function parentElementOf(element: HtmlElement): HtmlElement | null {
  const parent = element.parentNode;
  return parent !== null && isElement(parent) ? parent : null;
}

/**
 * An attribute by its name without a namespace prefix, so `xlink:href` in an SVG is an `href`; the
 * last one of that name wins.
 */
export function attributeOf(element: HtmlElement, name: string): string | undefined {
  let value: string | undefined;
  for (const attribute of element.attrs) if (attribute.name === name) value = attribute.value;
  return value;
}

export function hasClass(element: HtmlElement, name: string): boolean {
  return (attributeOf(element, 'class') ?? '').split(/\s/).includes(name);
}
