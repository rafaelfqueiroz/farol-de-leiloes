'use client';

import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import Typography from '@mui/material/Typography';
import FavoriteIcon from '@mui/icons-material/Favorite';
import SearchOffOutlined from '@mui/icons-material/SearchOffOutlined';
import { useTranslations } from 'next-intl';

interface MissingFavoriteCardProps {
  code: string;
  onRemove: () => void;
}

/**
 * SPEC-007 BR-007-05, DL-007-01 (frame "Lista de favoritos"): the favourite of a property the
 * base has no record of (a property is never deleted, BR-004-17, and `POST /api/favorites` refuses an
 * unknown code, so such a row can only be older data). Only its number is known, so the card says that and offers the
 * one thing left to do. The button is named for the property (its visible "Remover" stays inside
 * the name, WCAG 2.5.3).
 */
export default function MissingFavoriteCard({ code, onRemove }: MissingFavoriteCardProps) {
  const t = useTranslations('favorites.missing');
  return (
    <Card
      component="article"
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
        minWidth: 0,
        p: 2,
        bgcolor: 'background.muted',
      }}
    >
      <Box
        aria-hidden
        sx={(theme) => ({
          width: theme.spacing(6),
          height: theme.spacing(6),
          borderRadius: '50%',
          display: 'grid',
          placeItems: 'center',
          bgcolor: 'background.paper',
          color: 'text.secondary',
        })}
      >
        <SearchOffOutlined />
      </Box>
      <Box>
        <Typography variant="h5" component="h3" sx={{ overflowWrap: 'anywhere' }}>
          {t('title', { code })}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {t('hint')}
        </Typography>
      </Box>
      <Button
        variant="outlined"
        onClick={onRemove}
        startIcon={<FavoriteIcon aria-hidden />}
        aria-label={t('removeLabel', { code })}
        sx={{ alignSelf: 'flex-start', mt: 'auto' }}
      >
        {t('remove')}
      </Button>
    </Card>
  );
}
