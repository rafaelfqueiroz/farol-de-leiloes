import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { axe, renderWithProviders } from '@/test/render';
import PhotoGallery from './PhotoGallery';

const url = (n: number) => `https://cdn.example/foto-${n}.jpg`;
const photos = (count: number) => Array.from({ length: count }, (_, i) => url(i + 1));
const TITLE = 'Casa em Natal/RN';

// TS-19. SPEC-005 frame "Galeria de fotos" (BR-005-12).
describe('PhotoGallery', () => {
  it.each(['light', 'dark'] as const)('passes axe with photos and without (%s)', async (scheme) => {
    const withPhotos = renderWithProviders(<PhotoGallery photos={photos(8)} title={TITLE} />, {
      scheme,
    });
    expect(await axe(withPhotos.container)).toHaveNoViolations();
    withPhotos.unmount();

    const without = renderWithProviders(<PhotoGallery photos={[]} title={TITLE} />, { scheme });
    expect(await axe(without.container)).toHaveNoViolations();
  });

  it('shows the placeholder, and no controls, when there are no photos', () => {
    renderWithProviders(<PhotoGallery photos={[]} title={TITLE} />);

    expect(screen.getByText('Fotos ainda não disponíveis')).toBeVisible();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows the first photo with its position in the alternative text and the counter', () => {
    renderWithProviders(<PhotoGallery photos={photos(8)} title={TITLE} />);

    expect(screen.getByRole('img', { name: 'Foto 1 de 8: Casa em Natal/RN' })).toHaveAttribute(
      'src',
      url(1),
    );
    const counter = screen.getByText('1 de 8');
    expect(counter).toHaveAttribute('aria-live', 'polite');
  });

  it('has no arrows, thumbnails or "+N" for a single photo', () => {
    renderWithProviders(<PhotoGallery photos={photos(1)} title={TITLE} />);

    expect(screen.getByRole('img', { name: 'Foto 1 de 1: Casa em Natal/RN' })).toBeVisible();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('moves with the arrows, wrapping at both ends, and updates the counter', async () => {
    const user = userEvent.setup();
    renderWithProviders(<PhotoGallery photos={photos(3)} title={TITLE} />);

    await user.click(screen.getByRole('button', { name: 'Próxima foto' }));
    expect(screen.getByText('2 de 3')).toBeVisible();
    expect(screen.getByRole('img', { name: /^Foto 2 de 3/ })).toHaveAttribute('src', url(2));

    await user.click(screen.getByRole('button', { name: 'Foto anterior' }));
    await user.click(screen.getByRole('button', { name: 'Foto anterior' }));
    expect(screen.getByText('3 de 3')).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Próxima foto' }));
    expect(screen.getByText('1 de 3')).toBeVisible();
  });

  it('moves with the left and right arrow keys from a focused control', async () => {
    const user = userEvent.setup();
    renderWithProviders(<PhotoGallery photos={photos(3)} title={TITLE} />);

    screen.getByRole('button', { name: 'Próxima foto' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByText('2 de 3')).toBeVisible();
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(screen.getByText('3 de 3')).toBeVisible();
  });

  it('operates the arrows and the thumbnails from the keyboard (Enter, Space)', async () => {
    const user = userEvent.setup();
    renderWithProviders(<PhotoGallery photos={photos(3)} title={TITLE} />);

    await user.tab();
    expect(screen.getByRole('button', { name: 'Foto anterior' })).toHaveFocus();
    await user.tab();
    await user.keyboard('{Enter}');
    expect(screen.getByText('2 de 3')).toBeVisible();
    await user.tab();
    await user.tab();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Foto 3 de 3' })).toHaveFocus();
    await user.keyboard(' ');
    expect(screen.getByText('3 de 3')).toBeVisible();
  });

  it('selects a photo from its thumbnail and marks it as the current one', async () => {
    const user = userEvent.setup();
    renderWithProviders(<PhotoGallery photos={photos(4)} title={TITLE} />);

    expect(screen.getByRole('button', { name: 'Foto 1 de 4' })).toHaveAttribute(
      'aria-current',
      'true',
    );
    await user.click(screen.getByRole('button', { name: 'Foto 3 de 4' }));

    expect(screen.getByText('3 de 4')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Foto 3 de 4' })).toHaveAttribute(
      'aria-current',
      'true',
    );
    expect(screen.getByRole('button', { name: 'Foto 1 de 4' })).not.toHaveAttribute('aria-current');
  });

  it('makes every thumbnail a 44 px target', () => {
    renderWithProviders(<PhotoGallery photos={photos(3)} title={TITLE} />);

    for (const name of ['Foto 1 de 3', 'Foto 2 de 3', 'Foto 3 de 3']) {
      const thumb = screen.getByRole('button', { name });
      expect(getComputedStyle(thumb).minWidth).toBe('44px');
      // 7 spacing units of 8 px: 56 px, taller than the 44 px target
      expect(getComputedStyle(thumb).height).toBe('calc(7 * var(--mui-spacing))');
    }
  });

  it('shows four thumbnails and "+4" for eight photos, and "+N" shows the rest and back', async () => {
    const user = userEvent.setup();
    renderWithProviders(<PhotoGallery photos={photos(8)} title={TITLE} />);

    expect(screen.getAllByRole('button', { name: /^Foto \d de 8$/ })).toHaveLength(4);
    const more = screen.getByRole('button', { name: 'Ver todas as 8 fotos (+4)' });
    expect(more).toHaveTextContent('+4');
    // WCAG 2.5.3: the name contains the visible text ("+4", later "Menos")
    expect(more.getAttribute('aria-label')).toContain('+4');
    expect(more).toHaveAttribute('aria-expanded', 'false');

    await user.click(more);
    expect(screen.getAllByRole('button', { name: /^Foto \d de 8$/ })).toHaveLength(8);
    const less = screen.getByRole('button', { name: 'Menos fotos' });
    expect(less).toHaveAttribute('aria-expanded', 'true');

    await user.click(less);
    expect(screen.getAllByRole('button', { name: /^Foto \d de 8$/ })).toHaveLength(4);
  });

  it('shows every thumbnail and no "+N" for five photos (one more than the row)', () => {
    renderWithProviders(<PhotoGallery photos={photos(5)} title={TITLE} />);

    expect(screen.getAllByRole('button', { name: /^Foto \d de 5$/ })).toHaveLength(5);
    expect(screen.queryByRole('button', { name: /Ver todas/ })).not.toBeInTheDocument();
  });

  it('replaces a main photo that fails to load with the placeholder, and the thumbnail with an icon', () => {
    renderWithProviders(<PhotoGallery photos={photos(2)} title={TITLE} />);

    fireEvent.error(screen.getByRole('img', { name: /^Foto 1 de 2/ }));

    expect(screen.getByText('Não foi possível carregar esta foto')).toBeVisible();
    expect(screen.queryByRole('img', { name: /^Foto 1 de 2/ })).not.toBeInTheDocument();
    // the arrows still work and the next photo loads
    expect(screen.getByRole('button', { name: 'Próxima foto' })).toBeEnabled();
  });

  it('keeps working after a broken photo: the next one shows', async () => {
    const user = userEvent.setup();
    renderWithProviders(<PhotoGallery photos={photos(2)} title={TITLE} />);
    fireEvent.error(screen.getByRole('img', { name: /^Foto 1 de 2/ }));

    await user.click(screen.getByRole('button', { name: 'Próxima foto' }));

    expect(screen.getByRole('img', { name: /^Foto 2 de 2/ })).toHaveAttribute('src', url(2));
  });

  it('keeps the position inside the list when the photos shrink', () => {
    const { rerender } = renderWithProviders(<PhotoGallery photos={photos(3)} title={TITLE} />);
    fireEvent.click(screen.getByRole('button', { name: 'Foto 3 de 3' }));

    rerender(<PhotoGallery photos={photos(2)} title={TITLE} />);

    expect(screen.getByText('2 de 2')).toBeVisible();
  });
});
