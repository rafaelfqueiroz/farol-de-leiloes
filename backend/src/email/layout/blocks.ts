// SPEC-008 part L: what an e-mail says, as data. A template returns this, never markup.

/** A block in one part only; unmarked, it is in both. */
export type Part = 'html' | 'text';

export interface Field {
  readonly label: string;
  readonly value: string;
}

/**
 * A page of the site named by a phrase (in the footer, or after the "Mostrando" line): in the html
 * the phrase is the link, in the text the address follows it.
 */
export interface PageLink {
  readonly label: string;
  readonly url: string;
}

export type Block = {
  readonly only?: Part;
  /** In the text part, on the next line of the block before it, with no blank line between. */
  readonly attached?: boolean;
} & (
  | {
      readonly type: 'paragraph';
      readonly text: string;
      /** The value of each `{name}` of `text` it fills, bold in the html. */
      readonly strong?: Readonly<Record<string, string>>;
    }
  | {
      readonly type: 'fields';
      readonly fields: readonly Field[];
    }
  | {
      /** One grey box about a property: its name, larger, over its "label: value" lines. */
      readonly type: 'property-card';
      readonly name: string;
      readonly details: readonly Field[];
    }
  | {
      readonly type: 'box';
      readonly intro?: string;
      /** The intro as a bold label above the box. */
      readonly strongIntro?: boolean;
      /** A bold label inside the box, over its text; in the text part it starts the text's line. */
      readonly label?: string;
      readonly text: string;
      readonly keepLineBreaks?: boolean;
      /**
       * In the text part, every line of `text` starts with "> ", as mail programs quote text. The
       * html is the same with or without.
       */
      readonly quoted?: boolean;
    }
  | {
      readonly type: 'button';
      readonly label: string;
      readonly url: string;
      readonly textForm: 'labelled' | 'url';
    }
  | { readonly type: 'copy-link'; readonly intro: string; readonly url: string }
  | { readonly type: 'deadline'; readonly text: string }
  /** The heading of a part of the message, over a line (board E1). */
  | { readonly type: 'section'; readonly title: string }
  /**
   * One property of a section: its name, the link to its page, what changed and why it is told.
   * The items that follow one another are one list, with a line between them.
   */
  | {
      readonly type: 'property-item';
      /** A pill before the name; in the text, before it with a colon. */
      readonly badge?: string;
      readonly name: string;
      readonly url: string;
      readonly changes: readonly string[];
      readonly reason: string;
    }
  /** Under a list that was cut: how much of it is shown, and the link to the rest. */
  | { readonly type: 'showing'; readonly text: string; readonly link: PageLink }
);

export interface EmailContent {
  readonly subject: string;
  readonly heading: string;
  readonly tone?: 'alert';
  readonly blocks: readonly Block[];
  readonly footer: readonly (string | PageLink)[];
}
