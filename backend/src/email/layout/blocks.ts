// SPEC-008 part L: what an e-mail says, as data. A template returns this, never markup.

/** A block in one part only; unmarked, it is in both. */
export type Part = 'html' | 'text';

export type Block = { readonly only?: Part } & (
  | { readonly type: 'paragraph'; readonly text: string }
  | {
      readonly type: 'fields';
      readonly fields: readonly { readonly label: string; readonly value: string }[];
    }
  | {
      readonly type: 'box';
      readonly intro?: string;
      readonly text: string;
      readonly keepLineBreaks?: boolean;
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
