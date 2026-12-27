// SPEC-011 BR-011-03, BR-011-39: what counts as a contact inside a name. Hand-written cases (TS-04).
// The full list of names is in offices/domain/office-name.spec.ts.
import { describe, expect, it } from 'vitest';
import { hasContact } from './contact-in-name.js';

describe('hasContact', () => {
  it.each([
    'Ana https://conta.example/entrar',
    'Ana www.x',
    'Ana conta.example',
    'ana@conta.example',
    'Ana conta.\u200Bexample', // behind a character that is not drawn
    'Ana conta．example', // the full-width dot
    'Ana 192.0.2.10',
    'Ana (84) 90000-0000',
    'Ana M.Souza', // no space after the dot: the shape of an address
    'Dr.João Souza',
  ])('finds one in %j', (name) => {
    expect(hasContact(name)).toBe(true);
  });

  it.each([
    'Ana M. Souza',
    'Ana Souza Jr.',
    "José d'Ávila",
    'A.B. Souza',
    'Ana S.',
    'Ana Souza-Lima',
    'Ana Souza 1998-2026',
    '',
  ])('finds none in %j', (name) => {
    expect(hasContact(name)).toBe(false);
  });
});
