'use client';

import ChevronLeft from '@mui/icons-material/ChevronLeft';
import ChevronRight from '@mui/icons-material/ChevronRight';
import ImageOutlined from '@mui/icons-material/ImageOutlined';
import Box from '@mui/material/Box';
import ButtonBase from '@mui/material/ButtonBase';
import IconButton from '@mui/material/IconButton';
import type { Theme } from '@mui/material/styles';
import Typography from '@mui/material/Typography';
import { useTranslations } from 'next-intl';
import { useState, type KeyboardEvent, type ReactNode } from 'react';

export interface PhotoGalleryProps {
  /** The addresses of our public-bucket copies of the photos, in order (SC-18, BR-004-22); none = the placeholder. */
  photos: readonly string[];
  /** The property's title, for the main photo's text alternative. */
  title: string;
}

/** Thumbnails shown before "+N"; up to one more fits without an overflow button. */
const MAX_THUMBS = 4;

function Placeholder({ text }: { text: string }) {
  return (
    <Box
      sx={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 1,
        p: 1,
        textAlign: 'center',
        color: 'text.secondary',
      }}
    >
      <ImageOutlined aria-hidden fontSize="large" />
      <Typography variant="body2" color="text.secondary">
        {text}
      </Typography>
    </Box>
  );
}

/**
 * DS-17 (SPEC-005 frame): the main photo of a property with previous/next arrows, a "1 de 8"
 * counter in a polite live region, 44 px thumbnails and "+N" that shows the rest. Arrow keys move
 * between photos from anywhere inside it; every control is a button. A photo that fails to load is
 * replaced by the neutral placeholder (state, never DOM mutation), as is a property with no photo.
 * The photos are copies in our public bucket (SC-18, BR-004-22), shown as plain `<img>`: `next/image`
 * would route them through our optimizer and need the bucket's host configured.
 */
export default function PhotoGallery({ photos, title }: PhotoGalleryProps) {
  const t = useTranslations('auctionParts.gallery');
  const total = photos.length;
  const [selected, setSelected] = useState(0);
  const [expanded, setExpanded] = useState(false);
  // the addresses that failed to load: a gallery handed other photos tries them
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());

  if (total === 0) {
    return (
      <GalleryFrame>
        <Placeholder text={t('empty')} />
      </GalleryFrame>
    );
  }

  const index = Math.min(selected, total - 1);
  const current = photos[index];
  if (current === undefined) return null;
  const position = index + 1;
  const markFailed = (url: string) => setFailed((prev) => new Set(prev).add(url));
  const go = (to: number) => setSelected((to + total) % total);
  const collapsible = total > MAX_THUMBS + 1;
  const visible = collapsible && !expanded ? photos.slice(0, MAX_THUMBS) : photos;

  const onKeyDown = (event: KeyboardEvent) => {
    if (total < 2 || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      go(index - 1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      go(index + 1);
    }
  };

  return (
    <Box
      role="group"
      aria-label={t('label')}
      onKeyDown={onKeyDown}
      sx={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}
    >
      <GalleryFrame>
        {failed.has(current) ? (
          <Placeholder text={t('broken')} />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- our public-bucket copies, not run through the optimizer (SC-18)
          <img
            key={current}
            src={current}
            alt={t('photoAlt', { position, total, title })}
            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
            onError={() => markFailed(current)}
          />
        )}
        {total > 1 ? (
          <>
            <IconButton
              aria-label={t('previous')}
              onClick={() => go(index - 1)}
              sx={{ ...arrowSx, left: (theme) => theme.spacing(1.5) }}
            >
              <ChevronLeft aria-hidden />
            </IconButton>
            <IconButton
              aria-label={t('next')}
              onClick={() => go(index + 1)}
              sx={{ ...arrowSx, right: (theme) => theme.spacing(1.5) }}
            >
              <ChevronRight aria-hidden />
            </IconButton>
          </>
        ) : null}
        <Typography
          variant="caption"
          aria-live="polite"
          sx={{
            position: 'absolute',
            right: (theme) => theme.spacing(1.5),
            bottom: (theme) => theme.spacing(1.5),
            bgcolor: 'background.paper',
            color: 'text.primary',
            border: 1,
            borderColor: 'divider',
            borderRadius: (theme) => `${theme.shape.pillRadius}px`,
            px: 1.25,
            py: 0.25,
            fontWeight: 600,
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {t('counter', { position, total })}
        </Typography>
      </GalleryFrame>

      {total > 1 ? (
        <Box
          sx={(theme) => ({
            display: 'grid',
            gridTemplateColumns: `repeat(auto-fill, minmax(${theme.spacing(7)}, 1fr))`,
            gap: 1,
          })}
        >
          {visible.map((url, i) => (
            <ButtonBase
              key={`${url}-${i}`}
              aria-label={t('photoName', { position: i + 1, total })}
              aria-current={i === index ? 'true' : undefined}
              onClick={() => setSelected(i)}
              sx={thumbSx(i === index)}
            >
              {failed.has(url) ? (
                <ImageOutlined aria-hidden fontSize="small" color="disabled" />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element -- our public-bucket copies, not run through the optimizer (SC-18)
                <img
                  src={url}
                  alt={''}
                  loading="lazy"
                  style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                  onError={() => markFailed(url)}
                />
              )}
            </ButtonBase>
          ))}
          {collapsible ? (
            <ButtonBase
              aria-expanded={expanded}
              aria-label={
                expanded ? t('showFewer') : t('showAll', { total, count: total - MAX_THUMBS })
              }
              onClick={() => setExpanded((open) => !open)}
              sx={(theme) => ({
                ...thumbSx(false)(theme),
                bgcolor: 'background.paper',
                color: 'primary.main',
                ...theme.typography.caption,
                fontWeight: 600,
              })}
            >
              {expanded ? t('less') : t('more', { count: total - MAX_THUMBS })}
            </ButtonBase>
          ) : null}
        </Box>
      ) : null}
    </Box>
  );
}

function GalleryFrame({ children }: { children: ReactNode }) {
  return (
    <Box
      sx={{
        position: 'relative',
        aspectRatio: '16 / 10',
        overflow: 'hidden',
        bgcolor: 'background.muted',
        border: 1,
        borderColor: 'divider',
        borderRadius: 2,
      }}
    >
      {children}
    </Box>
  );
}

const arrowSx = {
  position: 'absolute',
  top: '50%',
  transform: 'translateY(-50%)',
  width: 44,
  height: 44,
  bgcolor: 'background.paper',
  color: 'text.primary',
  border: 1,
  borderColor: 'divider',
  '&:hover': { bgcolor: 'background.paper' },
} as const;

const thumbSx = (current: boolean) => (theme: Theme) => ({
  minWidth: 44,
  height: theme.spacing(7),
  overflow: 'hidden',
  borderRadius: 1,
  bgcolor: 'background.muted',
  border: current ? 2 : 1,
  borderStyle: 'solid',
  borderColor: current ? 'primary.main' : 'divider',
});
