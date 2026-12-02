import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axe, renderWithProviders } from '@/test/render';
import DocumentRow from './DocumentRow';

describe('DocumentRow', () => {
  it.each(['light', 'dark'] as const)(
    'shows the name, the copy date and a public link and passes axe (%s)',
    async (scheme) => {
      const { container } = renderWithProviders(
        <DocumentRow
          name="Edital"
          retrievedAt="2026-11-28T13:00:00.000Z"
          href="https://caixa.example/edital.pdf"
        />,
        { scheme },
      );

      expect(screen.getByText('Edital')).toBeVisible();
      expect(screen.getByText('28/11/2026')).toBeVisible();
      expect(screen.getByText(/Copiado em/)).toBeVisible();
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('opens the public link in a new tab, safely, and says so to screen readers', () => {
    renderWithProviders(<DocumentRow name="Edital" href="https://caixa.example/edital.pdf" />);

    const link = screen.getByRole('link', { name: 'Abrir edital (abre em nova aba)' });
    expect(link).toHaveAttribute('href', 'https://caixa.example/edital.pdf');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(link.getAttribute('rel')).toContain('noreferrer');
  });

  it('refuses a link that is not http(s)', () => {
    renderWithProviders(<DocumentRow name="Edital" href="javascript:alert(1)" />);

    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('puts the action slot (the matrícula button) at the end and the hint under the name', () => {
    renderWithProviders(
      <DocumentRow
        name="Matrícula"
        hint="Para abrir a matrícula, entre na sua conta."
        href="https://caixa.example/x"
        action={<button type="button">Abrir matrícula</button>}
      />,
    );

    expect(screen.getByRole('button', { name: 'Abrir matrícula' })).toBeVisible();
    expect(screen.getByText('Para abrir a matrícula, entre na sua conta.')).toBeVisible();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('shows only the name when there is nothing to open', () => {
    renderWithProviders(
      <DocumentRow name="Matrícula" hint="A Caixa não publicou a matrícula deste imóvel" />,
    );

    expect(screen.getByText('Matrícula')).toBeVisible();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it("says in the name's place that Caixa published none, with no action (BR-005-21)", async () => {
    const { container } = renderWithProviders(
      <DocumentRow
        name="Matrícula"
        retrievedAt="2026-11-28T13:00:00Z"
        missing="A Caixa não publicou a matrícula deste imóvel"
        href="https://caixa.example/x"
      />,
    );

    expect(screen.getByText('Matrícula')).toBeVisible();
    expect(screen.getByText('A Caixa não publicou a matrícula deste imóvel')).toBeVisible();
    expect(screen.queryByText(/Copiado em/)).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });
});
