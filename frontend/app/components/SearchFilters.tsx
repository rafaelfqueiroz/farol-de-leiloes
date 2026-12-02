'use client';

import { useState, useEffect, type SyntheticEvent } from 'react';
import { useTranslations } from 'next-intl';
import ErrorState from '@/app/components/patterns/ErrorState';
import {
  Box,
  Drawer,
  TextField,
  MenuItem,
  Button,
  Typography,
  Slider,
  Checkbox,
  FormControlLabel,
  FormGroup,
  IconButton,
  Divider,
  Autocomplete,
  CircularProgress,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Alert,
  Snackbar,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import ClearIcon from '@mui/icons-material/Clear';
import FilterListIcon from '@mui/icons-material/FilterList';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import SaveIcon from '@mui/icons-material/Save';
import DeleteIcon from '@mui/icons-material/Delete';
import BookmarkIcon from '@mui/icons-material/Bookmark';
import LockIcon from '@mui/icons-material/Lock';
import { useSavedFilters } from '../contexts/SavedFiltersContext';
import { useAuth } from '../contexts/AuthContext';
import { hasMinimumPlan } from './RequireRole';
import type { AuctionRecord } from '@/lib/auction';
import { formatMoney, formatMoneyCompact, moneyFromSlider, moneyToSlider } from '@/lib/money';
import { publicEnv } from '@/lib/env';
import { reportClientError } from '@/lib/report-client-error';
import { readApiError, useApiErrorMessage } from '@/lib/api-error';
import type { Paginated } from '@/lib/pagination';

interface SearchFiltersProps {
  onSearch: (filters: AuctionFilters) => void;
  onAISearchResults?: (results: Paginated<AuctionRecord>) => void;
  isLoading?: boolean;
  initialFilters?: AuctionFilters;
}

export interface AuctionFilters {
  state?: string;
  city?: string[];
  neighborhood?: string[];
  modality?: string[];
  // BRL price bounds (not percentages) as money strings, e.g. "50000.00" (AR-17)
  minPrice?: string;
  maxPrice?: string;
}

const BRAZILIAN_STATES = [
  { code: 'AC', name: 'Acre' },
  { code: 'AL', name: 'Alagoas' },
  { code: 'AP', name: 'Amapá' },
  { code: 'AM', name: 'Amazonas' },
  { code: 'BA', name: 'Bahia' },
  { code: 'CE', name: 'Ceará' },
  { code: 'DF', name: 'Distrito Federal' },
  { code: 'ES', name: 'Espírito Santo' },
  { code: 'GO', name: 'Goiás' },
  { code: 'MA', name: 'Maranhão' },
  { code: 'MT', name: 'Mato Grosso' },
  { code: 'MS', name: 'Mato Grosso do Sul' },
  { code: 'MG', name: 'Minas Gerais' },
  { code: 'PA', name: 'Pará' },
  { code: 'PB', name: 'Paraíba' },
  { code: 'PR', name: 'Paraná' },
  { code: 'PE', name: 'Pernambuco' },
  { code: 'PI', name: 'Piauí' },
  { code: 'RJ', name: 'Rio de Janeiro' },
  { code: 'RN', name: 'Rio Grande do Norte' },
  { code: 'RS', name: 'Rio Grande do Sul' },
  { code: 'RO', name: 'Rondônia' },
  { code: 'RR', name: 'Roraima' },
  { code: 'SC', name: 'Santa Catarina' },
  { code: 'SP', name: 'São Paulo' },
  { code: 'SE', name: 'Sergipe' },
  { code: 'TO', name: 'Tocantins' },
];

// The labels come from the catalogue (`auctionCard.modality.<value>`), one wording per modalidade (DS-28)
const MODALITIES = ['SFI_AUCTION', 'OPEN_BIDDING', 'DIRECT_ONLINE_SALES', 'ONLINE_SALES'] as const;

const MAX_SAVED_FILTERS = 10;

// Brazilian cities organized by state (major cities)
const CITIES_BY_STATE: Record<string, string[]> = {
  AC: ['Rio Branco', 'Cruzeiro do Sul', 'Sena Madureira', 'Tarauacá', 'Feijó'],
  AL: ['Maceió', 'Arapiraca', 'Palmeira dos Índios', 'Rio Largo', 'Penedo'],
  AP: ['Macapá', 'Santana', 'Laranjal do Jari', 'Oiapoque', 'Mazagão'],
  AM: ['Manaus', 'Parintins', 'Itacoatiara', 'Manacapuru', 'Coari'],
  BA: [
    'Salvador',
    'Feira de Santana',
    'Vitória da Conquista',
    'Camaçari',
    'Itabuna',
    'Juazeiro',
    'Lauro de Freitas',
    'Ilhéus',
    'Jequié',
    'Teixeira de Freitas',
  ],
  CE: [
    'Fortaleza',
    'Caucaia',
    'Juazeiro do Norte',
    'Maracanaú',
    'Sobral',
    'Crato',
    'Itapipoca',
    'Maranguape',
    'Iguatu',
    'Quixadá',
  ],
  DF: ['Brasília', 'Taguatinga', 'Ceilândia', 'Samambaia', 'Planaltina'],
  ES: [
    'Vitória',
    'Vila Velha',
    'Serra',
    'Cariacica',
    'Cachoeiro de Itapemirim',
    'Linhares',
    'Colatina',
    'Guarapari',
    'São Mateus',
    'Aracruz',
  ],
  GO: [
    'Goiânia',
    'Aparecida de Goiânia',
    'Anápolis',
    'Rio Verde',
    'Luziânia',
    'Águas Lindas de Goiás',
    'Valparaíso de Goiás',
    'Trindade',
    'Formosa',
    'Novo Gama',
  ],
  MA: [
    'São Luís',
    'Imperatriz',
    'São José de Ribamar',
    'Timon',
    'Caxias',
    'Codó',
    'Paço do Lumiar',
    'Açailândia',
    'Bacabal',
    'Balsas',
  ],
  MT: [
    'Cuiabá',
    'Várzea Grande',
    'Rondonópolis',
    'Sinop',
    'Tangará da Serra',
    'Cáceres',
    'Sorriso',
    'Lucas do Rio Verde',
    'Barra do Garças',
    'Primavera do Leste',
  ],
  MS: [
    'Campo Grande',
    'Dourados',
    'Três Lagoas',
    'Corumbá',
    'Ponta Porã',
    'Sidrolândia',
    'Aquidauana',
    'Naviraí',
    'Nova Andradina',
    'Paranaíba',
  ],
  MG: [
    'Belo Horizonte',
    'Uberlândia',
    'Contagem',
    'Juiz de Fora',
    'Betim',
    'Montes Claros',
    'Ribeirão das Neves',
    'Uberaba',
    'Governador Valadares',
    'Ipatinga',
    'Sete Lagoas',
    'Divinópolis',
    'Santa Luzia',
    'Ibirité',
    'Poços de Caldas',
  ],
  PA: [
    'Belém',
    'Ananindeua',
    'Santarém',
    'Marabá',
    'Castanhal',
    'Parauapebas',
    'Itaituba',
    'Cametá',
    'Bragança',
    'Abaetetuba',
  ],
  PB: [
    'João Pessoa',
    'Campina Grande',
    'Santa Rita',
    'Patos',
    'Bayeux',
    'Sousa',
    'Cajazeiras',
    'Guarabira',
    'Mamanguape',
    'Cabedelo',
  ],
  PR: [
    'Curitiba',
    'Londrina',
    'Maringá',
    'Ponta Grossa',
    'Cascavel',
    'São José dos Pinhais',
    'Foz do Iguaçu',
    'Colombo',
    'Guarapuava',
    'Paranaguá',
    'Araucária',
    'Toledo',
    'Apucarana',
    'Pinhais',
    'Campo Largo',
  ],
  PE: [
    'Recife',
    'Jaboatão dos Guararapes',
    'Olinda',
    'Caruaru',
    'Petrolina',
    'Paulista',
    'Cabo de Santo Agostinho',
    'Camaragibe',
    'Garanhuns',
    'Vitória de Santo Antão',
  ],
  PI: [
    'Teresina',
    'Parnaíba',
    'Picos',
    'Piripiri',
    'Floriano',
    'Campo Maior',
    'Barras',
    'Altos',
    'Esperantina',
    'Pedro II',
  ],
  RJ: [
    'Rio de Janeiro',
    'São Gonçalo',
    'Duque de Caxias',
    'Nova Iguaçu',
    'Niterói',
    'Belford Roxo',
    'Campos dos Goytacazes',
    'São João de Meriti',
    'Petrópolis',
    'Volta Redonda',
    'Magé',
    'Itaboraí',
    'Mesquita',
    'Nova Friburgo',
    'Macaé',
  ],
  RN: [
    'Natal',
    'Mossoró',
    'Parnamirim',
    'São Gonçalo do Amarante',
    'Macaíba',
    'Ceará-Mirim',
    'Caicó',
    'Assu',
    'Currais Novos',
    'Touros',
  ],
  RS: [
    'Porto Alegre',
    'Caxias do Sul',
    'Pelotas',
    'Canoas',
    'Santa Maria',
    'Gravataí',
    'Viamão',
    'Novo Hamburgo',
    'São Leopoldo',
    'Rio Grande',
    'Alvorada',
    'Passo Fundo',
    'Sapucaia do Sul',
    'Uruguaiana',
    'Santa Cruz do Sul',
  ],
  RO: [
    'Porto Velho',
    'Ji-Paraná',
    'Ariquemes',
    'Vilhena',
    'Cacoal',
    'Jaru',
    'Rolim de Moura',
    'Guajará-Mirim',
    'Pimenta Bueno',
    'Espigão do Oeste',
  ],
  RR: ['Boa Vista', 'Rorainópolis', 'Caracaraí', 'Mucajaí', 'São João da Baliza'],
  SC: [
    'Florianópolis',
    'Joinville',
    'Blumenau',
    'São José',
    'Criciúma',
    'Chapecó',
    'Itajaí',
    'Jaraguá do Sul',
    'Lages',
    'Palhoça',
    'Balneário Camboriú',
    'Brusque',
    'Tubarão',
    'São Bento do Sul',
    'Caçador',
  ],
  SP: [
    'São Paulo',
    'Guarulhos',
    'Campinas',
    'São Bernardo do Campo',
    'Santo André',
    'Osasco',
    'São José dos Campos',
    'Ribeirão Preto',
    'Sorocaba',
    'Mauá',
    'São José do Rio Preto',
    'Santos',
    'Diadema',
    'Carapicuíba',
    'Piracicaba',
    'Bauru',
    'Itaquaquecetuba',
    'Mogi das Cruzes',
    'Jundiaí',
    'Franca',
  ],
  SE: [
    'Aracaju',
    'Nossa Senhora do Socorro',
    'Lagarto',
    'Itabaiana',
    'Estância',
    'São Cristóvão',
    'Simão Dias',
    'Propriá',
    'Tobias Barreto',
    'Laranjeiras',
  ],
  TO: [
    'Palmas',
    'Araguaína',
    'Gurupi',
    'Porto Nacional',
    'Paraíso do Tocantins',
    'Colinas do Tocantins',
    'Guaraí',
    'Miracema do Tocantins',
    'Formoso do Araguaia',
    'Tocantinópolis',
  ],
};

// The slider thumbs are whole reais held as JS numbers: that is the Slider's API, not money. The
// range crosses to the API as money strings only through `filtersFromRange` below (AR-17), and
// comes back from the URL, saved filters and AI search through `rangeFromFilters`.
const PRICE_MAX = 2_000_000;

const PRICE_MARKS = [0, 500_000, 1_000_000, PRICE_MAX].map((value) => ({
  value,
  label: formatMoneyCompact(moneyFromSlider(value)),
}));

const DRAWER_WIDTH = 380;

type PriceRange = [min: number, max: number];

// What the save dialog shows under the name field: derived at render, so the text is never held in state
type SaveError = { kind: 'nameRequired' } | { kind: 'api'; error: unknown };

function formatPriceLabel(value: number): string {
  return formatMoneyCompact(moneyFromSlider(value));
}

// The full amount for assistive technology, which has room for it (the visible labels are compact)
function priceValueText(value: number): string {
  return formatMoney(moneyFromSlider(value));
}

function rangeFromFilters(minPrice?: string, maxPrice?: string): PriceRange {
  return [
    minPrice ? Math.min(moneyToSlider(minPrice), PRICE_MAX) : 0,
    maxPrice ? Math.min(moneyToSlider(maxPrice), PRICE_MAX) : PRICE_MAX,
  ];
}

// A bound left at the end of the slider means "no bound": it is not sent.
function filtersFromRange([min, max]: PriceRange): Pick<AuctionFilters, 'minPrice' | 'maxPrice'> {
  return {
    minPrice: min > 0 ? moneyFromSlider(min) : undefined,
    maxPrice: max < PRICE_MAX ? moneyFromSlider(max) : undefined,
  };
}

export default function SearchFilters({
  onSearch,
  onAISearchResults,
  isLoading = false,
  initialFilters = {},
}: SearchFiltersProps) {
  const [filters, setFilters] = useState<AuctionFilters>(initialFilters);
  const [priceRange, setPriceRange] = useState<PriceRange>(
    rangeFromFilters(initialFilters.minPrice, initialFilters.maxPrice),
  );
  const [drawerOpen, setDrawerOpen] = useState(true);

  // #42: the search page's filters follow the URL (Back/Forward, the AppShell links), so the form
  // follows them too instead of keeping the values it mounted with
  const initialFiltersKey = JSON.stringify(initialFilters);
  const [syncedFiltersKey, setSyncedFiltersKey] = useState(initialFiltersKey);
  if (syncedFiltersKey !== initialFiltersKey) {
    setSyncedFiltersKey(initialFiltersKey);
    setFilters(initialFilters);
    setPriceRange(rangeFromFilters(initialFilters.minPrice, initialFilters.maxPrice));
  }
  const [aiSearchInput, setAiSearchInput] = useState('');
  const [aiSearchLoading, setAiSearchLoading] = useState(false);
  const [availableNeighborhoods, setAvailableNeighborhoods] = useState<string[]>([]);
  const [loadingNeighborhoods, setLoadingNeighborhoods] = useState(false);

  // Auth state for feature gating
  const { role, personas } = useAuth();
  const apiErrorMessage = useApiErrorMessage();
  const t = useTranslations('searchFilters');
  const tAuction = useTranslations('auctionCard');
  const tCommon = useTranslations('common');
  const tLoadFailed = useTranslations('loadFailed.savedFilters');
  // #220, D-64, SPEC-006 BR-006-01: the AI search is for members of an office with the advisor plan,
  // which /api/auth/me reports as the advisor persona (SPEC-002 BR-002-14); the legacy plan tier and
  // the admin capability grant nothing (BR-002-23). UX only (AR-51): the backend refuses everyone else.
  const canUseAISearch = personas.includes('advisor');
  const canUseSavedFilters = hasMinimumPlan(role, 'standard');

  // Saved filters state
  const {
    savedFilters,
    isAuthenticated,
    saveFilter,
    deleteFilter,
    loading: savedFiltersLoading,
    loadFailed: savedFiltersLoadFailed,
    refreshFilters,
  } = useSavedFilters();
  const [selectedSavedFilterId, setSelectedSavedFilterId] = useState<string>('');
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [newFilterName, setNewFilterName] = useState('');
  const [saveError, setSaveError] = useState<SaveError | null>(null);
  const [savingFilter, setSavingFilter] = useState(false);
  const [snackbarOpen, setSnackbarOpen] = useState(false);
  const [snackbarMessage, setSnackbarMessage] = useState<'saved' | 'removed'>('saved');

  // Fetch neighborhoods when city selection changes
  useEffect(() => {
    const fetchNeighborhoods = async () => {
      // Clear neighborhoods if no state or city selected
      if (!filters.state || !filters.city || filters.city.length === 0) {
        setAvailableNeighborhoods([]);
        return;
      }

      setLoadingNeighborhoods(true);
      try {
        const cityParams = filters.city.map((c) => `city=${encodeURIComponent(c)}`).join('&');
        const response = await fetch(
          `${publicEnv.apiUrl}/api/auctions/neighborhoods?state=${filters.state}&${cityParams}`,
        );
        if (response.ok) {
          const data = await response.json();
          setAvailableNeighborhoods(data.neighborhoods || []);
        } else {
          reportClientError(
            new Error(`Fetching neighborhoods failed with HTTP ${response.status}`),
            {
              where: 'SearchFilters.neighborhoods',
            },
          );
          setAvailableNeighborhoods([]);
        }
      } catch (error) {
        reportClientError(error, { where: 'SearchFilters.neighborhoods' });
        setAvailableNeighborhoods([]);
      } finally {
        setLoadingNeighborhoods(false);
      }
    };

    void fetchNeighborhoods();
  }, [filters.state, filters.city]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSearch({
      ...filters,
      ...filtersFromRange(priceRange),
    });
  };

  const handleReset = () => {
    setFilters({});
    setPriceRange([0, PRICE_MAX]);
  };

  const handleCityChange = (_: SyntheticEvent, newValue: string[]) => {
    setFilters({
      ...filters,
      city: newValue.length > 0 ? newValue : undefined,
      // Clear neighborhood selection when cities change
      neighborhood: undefined,
    });
  };

  const handleNeighborhoodChange = (_: SyntheticEvent, newValue: string[]) => {
    setFilters({
      ...filters,
      neighborhood: newValue.length > 0 ? newValue : undefined,
    });
  };

  const handleModalityChange = (modality: string) => {
    const currentModalities = filters.modality || [];
    const newModalities = currentModalities.includes(modality)
      ? currentModalities.filter((m) => m !== modality)
      : [...currentModalities, modality];
    setFilters({
      ...filters,
      modality: newModalities.length > 0 ? newModalities : undefined,
    });
  };

  const handlePriceChange = (_: Event, newValue: number | number[]) => {
    // a range Slider always reports [min, max]; a lone number is not a range and is ignored
    if (!Array.isArray(newValue)) return;
    const [min, max] = newValue;
    if (min === undefined || max === undefined) return;
    setPriceRange([min, max]);
  };

  // Get available cities based on selected state
  const getAvailableCities = (): string[] => {
    if (!filters.state) {
      // If no state selected, show all cities from all states
      return Object.values(CITIES_BY_STATE).flat().sort();
    }
    // Return cities for selected state, sorted alphabetically
    return (CITIES_BY_STATE[filters.state] || []).sort();
  };

  const handleStateChange = (newState: string) => {
    setFilters({
      ...filters,
      state: newState || undefined,
      // Clear city and neighborhood selections when state changes
      city: undefined,
      neighborhood: undefined,
    });
  };

  const handleAISearch = async () => {
    if (!aiSearchInput.trim() || !onAISearchResults) return;

    setAiSearchLoading(true);
    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: aiSearchInput }),
      });

      if (!response.ok) {
        throw await readApiError(response);
      }

      const results = await response.json();
      onAISearchResults(results);
    } catch (error) {
      reportClientError(error, { where: 'SearchFilters.aiSearch' });
    } finally {
      setAiSearchLoading(false);
    }
  };

  // Saved filters handlers
  const handleSelectSavedFilter = (filterId: string) => {
    setSelectedSavedFilterId(filterId);
    if (!filterId) return;

    const selectedFilter = savedFilters.find((f) => f._id === filterId);
    if (selectedFilter) {
      const savedFilterData = selectedFilter.filters;
      setFilters({
        state: savedFilterData.state,
        city: savedFilterData.city,
        neighborhood: savedFilterData.neighborhood,
        modality: savedFilterData.modality,
      });
      setPriceRange(rangeFromFilters(savedFilterData.minPrice, savedFilterData.maxPrice));
    }
  };

  const handleOpenSaveDialog = () => {
    setNewFilterName('');
    setSaveError(null);
    setSaveDialogOpen(true);
  };

  const handleCloseSaveDialog = () => {
    setSaveDialogOpen(false);
    setNewFilterName('');
    setSaveError(null);
  };

  const handleSaveFilter = async () => {
    if (!newFilterName.trim()) {
      setSaveError({ kind: 'nameRequired' });
      return;
    }

    setSavingFilter(true);
    setSaveError(null);

    try {
      const filterData = {
        state: filters.state,
        city: filters.city,
        neighborhood: filters.neighborhood,
        modality: filters.modality,
        ...filtersFromRange(priceRange),
      };

      await saveFilter(newFilterName.trim(), filterData);
      handleCloseSaveDialog();
      setSnackbarMessage('saved');
      setSnackbarOpen(true);
    } catch (error: unknown) {
      setSaveError({ kind: 'api', error });
    } finally {
      setSavingFilter(false);
    }
  };

  const handleDeleteSavedFilter = async (e: React.MouseEvent, filterId: string) => {
    e.stopPropagation();
    const success = await deleteFilter(filterId);
    if (success) {
      if (selectedSavedFilterId === filterId) {
        setSelectedSavedFilterId('');
      }
      setSnackbarMessage('removed');
      setSnackbarOpen(true);
    }
  };

  const handleCloseSnackbar = () => {
    setSnackbarOpen(false);
  };

  const saveErrorText = saveError
    ? saveError.kind === 'nameRequired'
      ? t('saveDialog.nameRequired')
      : apiErrorMessage(saveError.error)
    : null;

  const noCitySelected = !filters.city || filters.city.length === 0;
  const cityPlaceholder =
    filters.city && filters.city.length > 0 ? undefined : t('location.cityPlaceholder');
  const neighborhoodPlaceholder = noCitySelected
    ? t('location.selectCityFirst')
    : filters.neighborhood && filters.neighborhood.length > 0
      ? undefined
      : t('location.neighborhoodPlaceholder');
  const neighborhoodNoOptions = loadingNeighborhoods
    ? tCommon('loading')
    : noCitySelected
      ? t('location.selectCityFirst')
      : t('location.noNeighborhoods');
  const savedLimitReached = savedFilters.length >= MAX_SAVED_FILTERS;

  return (
    <>
      {/* Center Content - AI Search */}
      <Box sx={{ position: 'relative' }}>
        <Typography variant="h5" component="h2" sx={{ mb: 2 }}>
          {t('ai.title')}
        </Typography>
        {canUseAISearch ? (
          <TextField
            fullWidth
            value={aiSearchInput}
            onChange={(e) => setAiSearchInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleAISearch()}
            placeholder={t('ai.placeholder')}
            disabled={aiSearchLoading}
            slotProps={{
              input: {
                endAdornment: (
                  <Button
                    variant="contained"
                    color="primary"
                    startIcon={
                      aiSearchLoading ? (
                        <CircularProgress size={20} color="inherit" />
                      ) : (
                        <SearchIcon />
                      )
                    }
                    onClick={handleAISearch}
                    disabled={aiSearchLoading || !aiSearchInput.trim()}
                    sx={{ ml: 1 }}
                  >
                    {aiSearchLoading ? t('ai.searching') : tCommon('search')}
                  </Button>
                ),
              },
            }}
            sx={{
              '& .MuiOutlinedInput-root': {
                pr: 1,
              },
            }}
          />
        ) : (
          <Box
            sx={{
              p: 3,
              borderRadius: 2,
              textAlign: 'center',
              backgroundColor: 'background.muted',
            }}
          >
            <LockIcon sx={(theme) => ({ fontSize: theme.spacing(6), mb: 1, opacity: 0.7 })} />
            <Typography variant="subtitle1" component="p" sx={{ mb: 1, color: 'text.primary' }}>
              {t('ai.locked.title')}
            </Typography>
            <Typography variant="body2" sx={{ mb: 2, color: 'text.secondary' }}>
              {t('ai.locked.description')}
            </Typography>
            <Button variant="contained" href="/plans" size="small">
              {t('ai.locked.action')}
            </Button>
          </Box>
        )}
      </Box>

      {/* Toggle Button for Filter Panel */}
      {!drawerOpen && (
        <IconButton
          aria-label={t('toggle.open')}
          onClick={() => setDrawerOpen(true)}
          sx={{
            position: 'fixed',
            right: 0,
            top: '50%',
            transform: 'translateY(-50%)',
            backgroundColor: 'primary.main',
            color: 'primary.contrastText',
            borderTopLeftRadius: 1,
            borderBottomLeftRadius: 1,
            '&:hover': {
              backgroundColor: 'primary.dark',
            },
            zIndex: 1200,
            px: 1,
            py: 2,
          }}
        >
          <FilterListIcon />
        </IconButton>
      )}

      {/* Right Panel - Filters */}
      <Drawer
        anchor="right"
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        variant="persistent"
        sx={(theme) => ({
          width: DRAWER_WIDTH,
          flexShrink: 0,
          '& .MuiDrawer-paper': {
            width: DRAWER_WIDTH,
            boxSizing: 'border-box',
            // #42, DS-04: sits right under the AppShell top bar (its border is inside its height):
            // 56px below md, 64px from md, from theme.layout rather than a literal
            top: theme.layout.topbarCompactHeight,
            height: `calc(100dvh - ${theme.layout.topbarCompactHeight}px)`,
            [theme.breakpoints.up('md')]: {
              top: theme.layout.topbarHeight,
              height: `calc(100dvh - ${theme.layout.topbarHeight}px)`,
            },
            borderLeft: 1,
            borderColor: 'divider',
            backgroundColor: 'background.paper',
          },
        })}
      >
        <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
          {/* Header */}
          <Box
            sx={{
              p: 2,
              borderBottom: 1,
              borderColor: 'divider',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <Typography variant="h6" component="h2">
              {t('panelTitle')}
            </Typography>
            <IconButton
              size="small"
              aria-label={t('toggle.close')}
              onClick={() => setDrawerOpen(false)}
              sx={{
                color: 'text.secondary',
              }}
            >
              <ChevronRightIcon />
            </IconButton>
          </Box>

          {/* Scrollable Content */}
          <Box component="form" onSubmit={handleSubmit} sx={{ flex: 1, overflowY: 'auto', p: 2 }}>
            {/* Saved Filters Section - Only shown for Standard+ users */}
            {isAuthenticated && canUseSavedFilters && (
              <Box sx={{ mb: 3 }}>
                <Typography variant="h6" component="h3" color="primary.main" sx={{ mb: 2 }}>
                  <BookmarkIcon fontSize="inherit" sx={{ mr: 0.5, verticalAlign: 'text-bottom' }} />
                  {t('saved.title')}
                </Typography>

                {savedFiltersLoadFailed && (
                  <ErrorState
                    title={tLoadFailed('title')}
                    message={tLoadFailed('message')}
                    onRetry={() => void refreshFilters()}
                    titleComponent="h3"
                  />
                )}

                <TextField
                  select
                  fullWidth
                  label={t('saved.select')}
                  value={selectedSavedFilterId}
                  onChange={(e) => handleSelectSavedFilter(e.target.value)}
                  size="small"
                  sx={{ mb: 1.5 }}
                  disabled={savedFiltersLoading}
                >
                  <MenuItem value="">
                    <em>{t('saved.none')}</em>
                  </MenuItem>
                  {savedFilters.map((filter) => (
                    <MenuItem
                      key={filter._id}
                      value={filter._id}
                      sx={{ display: 'flex', justifyContent: 'space-between' }}
                    >
                      <Box
                        sx={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          width: '100%',
                        }}
                      >
                        <Typography variant="body2" noWrap sx={{ flex: 1 }}>
                          {filter.name}
                        </Typography>
                        <IconButton
                          size="small"
                          aria-label={t('saved.delete', { name: filter.name })}
                          onClick={(e) => handleDeleteSavedFilter(e, filter._id)}
                          sx={{ ml: 1, p: 0.5 }}
                        >
                          <DeleteIcon fontSize="small" sx={{ color: 'destructive.main' }} />
                        </IconButton>
                      </Box>
                    </MenuItem>
                  ))}
                </TextField>

                <Button
                  variant="outlined"
                  size="small"
                  fullWidth
                  startIcon={<SaveIcon />}
                  onClick={handleOpenSaveDialog}
                  disabled={savedLimitReached}
                >
                  {savedLimitReached
                    ? t('saved.limitReached', { max: MAX_SAVED_FILTERS })
                    : t('saved.saveCurrent')}
                </Button>

                <Divider sx={{ my: 3 }} />
              </Box>
            )}

            {/* Location Section */}
            <Box sx={{ mb: 3 }}>
              <Typography variant="h6" component="h3" color="primary.main" sx={{ mb: 2 }}>
                {t('location.title')}
              </Typography>

              <TextField
                select
                fullWidth
                label={t('location.state')}
                value={filters.state || ''}
                onChange={(e) => handleStateChange(e.target.value)}
                size="small"
                sx={{ mb: 2 }}
              >
                <MenuItem value="">{t('location.allStates')}</MenuItem>
                {BRAZILIAN_STATES.map((state) => (
                  <MenuItem key={state.code} value={state.code}>
                    {state.name}
                  </MenuItem>
                ))}
              </TextField>

              <Autocomplete
                multiple
                options={getAvailableCities()}
                value={filters.city || []}
                onChange={handleCityChange}
                disableCloseOnSelect
                renderInput={(params) => (
                  <TextField
                    {...params}
                    label={t('location.city')}
                    placeholder={cityPlaceholder}
                    size="small"
                  />
                )}
                renderOption={(props, option, { selected }) => {
                  const { key, ...otherProps } = props;
                  return (
                    <li key={key} {...otherProps}>
                      <Checkbox checked={selected} size="small" sx={{ mr: 1 }} />
                      {option}
                    </li>
                  );
                }}
                sx={{ mb: 2 }}
                noOptionsText={t('location.noCities')}
                ListboxProps={{
                  style: { maxHeight: 250 },
                }}
              />

              <Autocomplete
                multiple
                options={availableNeighborhoods}
                value={filters.neighborhood || []}
                onChange={handleNeighborhoodChange}
                disabled={!filters.city || filters.city.length === 0}
                loading={loadingNeighborhoods}
                disableCloseOnSelect
                renderInput={(params) => (
                  <TextField
                    {...params}
                    label={t('location.neighborhood')}
                    placeholder={neighborhoodPlaceholder}
                    size="small"
                    slotProps={{
                      input: {
                        ...params.InputProps,
                        endAdornment: (
                          <>
                            {loadingNeighborhoods ? (
                              <CircularProgress color="inherit" size={20} />
                            ) : null}
                            {params.InputProps.endAdornment}
                          </>
                        ),
                      },
                    }}
                  />
                )}
                renderOption={(props, option, { selected }) => {
                  const { key, ...otherProps } = props;
                  return (
                    <li key={key} {...otherProps}>
                      <Checkbox checked={selected} size="small" sx={{ mr: 1 }} />
                      {option}
                    </li>
                  );
                }}
                noOptionsText={neighborhoodNoOptions}
                ListboxProps={{
                  style: { maxHeight: 250 },
                }}
              />
            </Box>

            <Divider sx={{ my: 3 }} />

            {/* Modality Section */}
            <Box sx={{ mb: 3 }}>
              <Typography variant="h6" component="h3" color="primary.main" sx={{ mb: 2 }}>
                {t('modality.title')}
              </Typography>

              <Box
                sx={{
                  borderRadius: 1,
                  p: 1.5,
                }}
              >
                <FormGroup>
                  {MODALITIES.map((modality) => (
                    <FormControlLabel
                      key={modality}
                      control={
                        <Checkbox
                          checked={filters.modality?.includes(modality) || false}
                          onChange={() => handleModalityChange(modality)}
                          size="small"
                        />
                      }
                      label={
                        <Typography variant="body2">{tAuction(`modality.${modality}`)}</Typography>
                      }
                    />
                  ))}
                </FormGroup>
              </Box>
            </Box>

            <Divider sx={{ my: 3 }} />

            {/* Price Range Section */}
            <Box sx={{ mb: 3 }}>
              <Typography variant="h6" component="h3" color="primary.main" sx={{ mb: 2 }}>
                {t('price.title')}
              </Typography>

              <Box sx={{ px: 1 }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 2 }}>
                  <Typography variant="body2" color="text.secondary">
                    {t('price.range')}
                  </Typography>
                  <Typography variant="subtitle2" component="p">
                    {t('price.rangeValue', {
                      min: formatPriceLabel(priceRange[0]),
                      max: formatPriceLabel(priceRange[1]),
                    })}
                  </Typography>
                </Box>
                <Slider
                  value={priceRange}
                  onChange={handlePriceChange}
                  valueLabelDisplay="auto"
                  valueLabelFormat={formatPriceLabel}
                  getAriaLabel={(index) => t(index === 0 ? 'price.minThumb' : 'price.maxThumb')}
                  getAriaValueText={priceValueText}
                  min={0}
                  max={PRICE_MAX}
                  step={50000}
                  marks={PRICE_MARKS}
                  sx={(theme) => ({
                    '& .MuiSlider-markLabel': { ...theme.typography.caption },
                  })}
                />
              </Box>
            </Box>
          </Box>

          {/* Fixed Action Buttons */}
          <Box
            sx={{
              p: 2,
              borderTop: 1,
              borderColor: 'divider',
              backgroundColor: 'background.paper',
              display: 'flex',
              flexDirection: 'column',
              gap: 1,
            }}
          >
            <Button
              type="submit"
              variant="contained"
              color="primary"
              fullWidth
              startIcon={<SearchIcon />}
              disabled={isLoading}
              onClick={handleSubmit}
            >
              {isLoading ? t('actions.searching') : t('actions.search')}
            </Button>
            <Button
              type="button"
              variant="outlined"
              fullWidth
              startIcon={<ClearIcon />}
              onClick={handleReset}
              disabled={isLoading}
              sx={{}}
            >
              {t('actions.reset')}
            </Button>
          </Box>
        </Box>
      </Drawer>

      {/* Save Filter Dialog */}
      <Dialog open={saveDialogOpen} onClose={handleCloseSaveDialog} maxWidth="xs" fullWidth>
        <DialogTitle>{t('saveDialog.title')}</DialogTitle>
        <DialogContent>
          <TextField
            // eslint-disable-next-line jsx-a11y/no-autofocus -- focus moves to the name field when this modal dialog opens (DS-21)
            autoFocus
            margin="dense"
            label={t('saveDialog.name')}
            fullWidth
            value={newFilterName}
            onChange={(e) => setNewFilterName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleSaveFilter()}
            error={!!saveError}
            helperText={saveErrorText}
            disabled={savingFilter}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={handleCloseSaveDialog} disabled={savingFilter}>
            {tCommon('cancel')}
          </Button>
          <Button
            onClick={handleSaveFilter}
            variant="contained"
            disabled={savingFilter || !newFilterName.trim()}
            startIcon={savingFilter ? <CircularProgress size={16} /> : <SaveIcon />}
          >
            {savingFilter ? t('saveDialog.saving') : tCommon('save')}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Success/Error Snackbar */}
      <Snackbar
        open={snackbarOpen}
        autoHideDuration={3000}
        onClose={handleCloseSnackbar}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert onClose={handleCloseSnackbar} severity="success" sx={{ width: '100%' }}>
          {t(`snackbar.${snackbarMessage}`)}
        </Alert>
      </Snackbar>
    </>
  );
}
