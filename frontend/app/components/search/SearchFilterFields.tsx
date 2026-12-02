'use client';

import Box from '@mui/material/Box';
import Checkbox from '@mui/material/Checkbox';
import FormControlLabel from '@mui/material/FormControlLabel';
import FormHelperText from '@mui/material/FormHelperText';
import Radio from '@mui/material/Radio';
import RadioGroup from '@mui/material/RadioGroup';
import TextField from '@mui/material/TextField';
import { useTranslations } from 'next-intl';
import { useId, type ReactNode } from 'react';
import { useAuctionLabels } from '@/app/components/auction/labels';
import MoneyRangeField from '@/app/components/patterns/MoneyRangeField';
import MultiSelectField from '@/app/components/patterns/MultiSelectField';
import { BRAZILIAN_STATES } from '@/lib/brazilian-states';
import {
  MIN_DISCOUNT_STEPS,
  MODALITIES,
  OCCUPANCIES,
  PAYMENT_METHODS,
  type SearchState,
} from '@/lib/search-query';
import {
  changeWithNeighborhoods,
  citiesRequest,
  neighborhoodsRequest,
  onLatest,
  useLatest,
  propertyTypesRequest,
  useOptions,
  type OptionsLookup,
} from './search-options';

interface ChoiceGroupProps {
  legend: string;
  help?: string;
  children: ReactNode;
}

/** A group of choices under one legend (DS-21): the help is read with the group. */
function ChoiceGroup({ legend, help, children }: ChoiceGroupProps) {
  const helpId = useId();
  return (
    <Box
      component="fieldset"
      aria-describedby={help === undefined ? undefined : helpId}
      sx={{ border: 0, m: 0, p: 0, minWidth: 0 }}
    >
      <Box component="legend" sx={(theme) => ({ ...theme.typography.subtitle2, p: 0, mb: 0.5 })}>
        {legend}
      </Box>
      {children}
      {help === undefined ? null : (
        <FormHelperText id={helpId} sx={{ mx: 0 }}>
          {help}
        </FormHelperText>
      )}
    </Box>
  );
}

/** One row of a check or radio group: the row is the 44 px target (DS-16). */
const rowSx = { minHeight: 44, m: 0, mr: 0 } as const;

/** What is chosen is always listed, even when the API no longer offers it (a typed URL). */
function withChosen(options: readonly string[], chosen: readonly string[]): string[] {
  return [...options, ...chosen.filter((value) => !options.includes(value))];
}

function toggled<T extends string>(list: readonly T[], value: T, on: boolean): T[] {
  return on ? [...list, value] : list.filter((v) => v !== value);
}

export interface SearchFilterFieldsProps {
  /** The filters shown: the applied search on the desktop, the draft in the phone dialog. */
  value: SearchState;
  /** Every change, already complete: the new state with its dependents resolved (BR-005-09). */
  onChange: (next: SearchState) => void;
  /** "blur" in the column, "change" in the phone dialog (`FilterPanel` says which). */
  commitOn: 'blur' | 'change';
  lookup: OptionsLookup;
}

/**
 * SPEC-005 frame, "Filtros": state, cities, neighborhoods, property type, modalidade, the price
 * range, the minimum discount, the payment methods and the occupancy (BR-005-07..11). The fields
 * only say what they change; the page decides when it applies (the column at once, the dialog on
 * "Ver N imóveis"). Cities and neighborhoods stay disabled, with the reason under them, until their
 * parent is chosen (BR-005-08).
 */
export default function SearchFilterFields({
  value,
  onChange,
  commitOn,
  lookup,
}: SearchFilterFieldsProps) {
  const t = useTranslations('search.filters');
  const tCard = useTranslations('auctionCard');
  const labels = useAuctionLabels();
  const cities = useOptions(lookup, value.state === null ? null : citiesRequest(value.state));
  const neighborhoods = useOptions(
    lookup,
    value.state === null || value.city.length === 0
      ? null
      : neighborhoodsRequest(value.state, value.city),
  );
  const propertyTypes = useOptions(lookup, propertyTypesRequest(value.state, value.city));

  const latest = useLatest(value);
  const change = (partial: Partial<SearchState>) => {
    // BR-005-09: the change is made again on the newest value if another one landed meanwhile
    void onLatest(latest, (base) => changeWithNeighborhoods(lookup, base, partial)).then(onChange);
  };
  const optionsFailed = cities.failed || neighborhoods.failed || propertyTypes.failed;
  const typeOptions = withChosen(propertyTypes.options, value.propertyType);

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <TextField
        select
        label={t('state.label')}
        value={value.state ?? ''}
        onChange={(event) =>
          change({ state: event.target.value === '' ? null : event.target.value })
        }
        slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}
      >
        <option value="">{t('state.all')}</option>
        {BRAZILIAN_STATES.map((state) => (
          <option key={state.code} value={state.code}>
            {state.name}
          </option>
        ))}
      </TextField>

      <MultiSelectField
        label={t('city.label')}
        options={withChosen(cities.options, value.city)}
        value={value.city}
        onChange={(city) => change({ city })}
        disabled={value.state === null}
        loading={cities.loading}
        helperText={value.state === null ? t('city.pickState') : undefined}
      />
      <MultiSelectField
        label={t('neighborhood.label')}
        options={withChosen(neighborhoods.options, value.neighborhood)}
        value={value.neighborhood}
        onChange={(neighborhood) => change({ neighborhood })}
        disabled={value.city.length === 0}
        loading={neighborhoods.loading}
        helperText={value.city.length === 0 ? t('neighborhood.pickCity') : undefined}
      />
      {optionsFailed ? <FormHelperText error>{t('optionsFailed')}</FormHelperText> : null}

      {typeOptions.length > 0 ? (
        <ChoiceGroup legend={t('propertyType.legend')}>
          {typeOptions.map((type) => (
            <FormControlLabel
              key={type}
              sx={rowSx}
              label={type}
              control={
                <Checkbox
                  checked={value.propertyType.includes(type)}
                  onChange={(event) =>
                    change({
                      propertyType: toggled(value.propertyType, type, event.target.checked),
                    })
                  }
                />
              }
            />
          ))}
        </ChoiceGroup>
      ) : null}

      <ChoiceGroup legend={t('modality.legend')}>
        {MODALITIES.map((modality) => (
          <FormControlLabel
            key={modality}
            sx={rowSx}
            label={labels.modality(modality)}
            control={
              <Checkbox
                checked={value.modality.includes(modality)}
                onChange={(event) =>
                  change({ modality: toggled(value.modality, modality, event.target.checked) })
                }
              />
            }
          />
        ))}
      </ChoiceGroup>

      <MoneyRangeField
        legend={t('price.legend')}
        value={{ min: value.minPrice, max: value.maxPrice }}
        commitOn={commitOn}
        onChange={({ min, max }) => change({ minPrice: min, maxPrice: max })}
      />

      <TextField
        select
        label={t('minDiscount.label')}
        value={value.minDiscount === null ? '' : String(value.minDiscount)}
        onChange={(event) =>
          change({ minDiscount: event.target.value === '' ? null : Number(event.target.value) })
        }
        slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}
      >
        <option value="">{t('minDiscount.any')}</option>
        {MIN_DISCOUNT_STEPS.map((step) => (
          <option key={step} value={step}>
            {t('minDiscount.option', { percent: step })}
          </option>
        ))}
      </TextField>

      <ChoiceGroup legend={t('payment.legend')} help={t('payment.help')}>
        {PAYMENT_METHODS.map((method) => (
          <FormControlLabel
            key={method}
            sx={rowSx}
            label={labels.paymentMethod(method)}
            control={
              <Checkbox
                checked={value.paymentMethods.includes(method)}
                onChange={(event) =>
                  change({
                    paymentMethods: toggled(value.paymentMethods, method, event.target.checked),
                  })
                }
              />
            }
          />
        ))}
      </ChoiceGroup>

      <ChoiceGroup legend={t('occupancy.legend')} help={t('occupancy.help')}>
        <RadioGroup
          value={value.occupancy ?? ''}
          onChange={(event) =>
            change({
              occupancy: OCCUPANCIES.find((occupancy) => occupancy === event.target.value) ?? null,
            })
          }
        >
          <FormControlLabel sx={rowSx} value="" control={<Radio />} label={t('occupancy.any')} />
          {OCCUPANCIES.map((occupancy) => (
            <FormControlLabel
              key={occupancy}
              sx={rowSx}
              value={occupancy}
              control={<Radio />}
              label={tCard(`occupancy.${occupancy}`)}
            />
          ))}
        </RadioGroup>
      </ChoiceGroup>
    </Box>
  );
}
