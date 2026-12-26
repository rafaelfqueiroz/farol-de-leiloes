// SPEC-008 part L, DS-01: the site's colours an e-mail uses, light and dark (board E0). A mail
// program reads no theme, so this is a copy of the frontend's design tokens, under the same names;
// test/structural/email-colours.spec.ts fails when the two differ.

export const EMAIL_COLOURS = {
  bg: { light: '#F5F7FA', dark: '#0B1422' },
  surface: { light: '#FFFFFF', dark: '#111D2E' },
  'surface-muted': { light: '#EDF1F5', dark: '#1B2B40' },
  ink: { light: '#0F1B2B', dark: '#E6EDF5' },
  'ink-muted': { light: '#4A5A70', dark: '#A9B6C7' },
  line: { light: '#E3E8EF', dark: '#24344A' },
  primary: { light: '#1D3B63', dark: '#8DB4E8' },
  'primary-soft': { light: '#E8EEF6', dark: '#1B3050' },
  'on-primary': { light: '#FFFFFF', dark: '#0B1422' },
  accent: { light: '#E5A50A', dark: '#F2BE3D' },
  warning: { light: '#A04A05', dark: '#F5B76B' },
  error: { light: '#B42318', dark: '#F28B82' },
} as const;

export type EmailColour = keyof typeof EMAIL_COLOURS;
