import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axe, renderWithProviders } from '@/test/render';
import CaixaText from './CaixaText';

describe('CaixaText', () => {
  it.each(['light', 'dark'] as const)(
    'shows the published text with its caption and passes axe (%s)',
    async (scheme) => {
      const { container } = renderWithProviders(
        <CaixaText label="Condomínio" text="Sob responsabilidade do comprador." />,
        { scheme },
      );

      expect(screen.getByText('Condomínio')).toBeVisible();
      expect(screen.getByText('Sob responsabilidade do comprador.')).toBeVisible();
      expect(screen.getByText('Texto publicado pela Caixa.')).toBeVisible();
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it.each([
    ['null', null],
    ['empty', ''],
    ['blank', '  \n '],
  ])('says "Não informado" when Caixa published %s', async (_name, text) => {
    const { container } = renderWithProviders(<CaixaText label="Tributos (IPTU)" text={text} />);

    expect(screen.getByText('Não informado')).toBeVisible();
    expect(screen.getByText('A Caixa não publicou esta informação.')).toBeVisible();
    expect(screen.queryByText('Texto publicado pela Caixa.')).not.toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('passes axe in the dark scheme without text', async () => {
    const { container } = renderWithProviders(<CaixaText text={null} />, { scheme: 'dark' });

    expect(await axe(container)).toHaveNoViolations();
  });

  it('renders markup as characters, never as HTML (SC-17, SC-24)', () => {
    const { container } = renderWithProviders(
      <CaixaText text={'Pago <b>pelo</b> comprador <img src=x onerror=alert(1)>\nSegunda linha'} />,
    );

    expect(container.querySelector('b')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(
      screen.getByText(/Pago <b>pelo<\/b> comprador <img src=x onerror=alert\(1\)>/),
    ).toBeVisible();
  });

  it('keeps the line breaks Caixa wrote', () => {
    renderWithProviders(<CaixaText text={'Linha um\nLinha dois'} />);

    expect(getComputedStyle(screen.getByText(/Linha um/)).whiteSpace).toBe('pre-wrap');
  });

  it('leaves the caption out when the page states it once', () => {
    renderWithProviders(<CaixaText text="Texto" caption={false} />);

    expect(screen.queryByText('Texto publicado pela Caixa.')).not.toBeInTheDocument();
  });
});
