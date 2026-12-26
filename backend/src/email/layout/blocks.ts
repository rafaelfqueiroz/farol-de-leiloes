// SPEC-008 part L: what an e-mail says, as data. A template returns this, never markup.

/** A block in one part only; unmarked, it is in both. */
export type Part = 'html' | 'text';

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
      readonly fields: readonly { readonly label: string; readonly value: string }[];
    }
  | {
      readonly type: 'box';
      readonly intro?: string;
      /** The intro as a bold label above the box. */
      readonly strongIntro?: boolean;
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
);

export interface EmailContent {
  readonly subject: string;
  readonly heading: string;
  readonly tone?: 'alert';
  readonly blocks: readonly Block[];
  readonly footer: readonly string[];
}
