// The one way a value goes into a sentence of email-text.ts (SPEC-008 BR-008-34).

/** Puts each value in its `{name}`, in one pass: a value is never read for placeholders. */
export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (placeholder, name: string) => values[name] ?? placeholder);
}
