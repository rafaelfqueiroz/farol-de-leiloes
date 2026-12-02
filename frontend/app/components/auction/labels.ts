import { useTranslations } from 'next-intl';

// No 'use client': the hook runs in a server component (the property page) and in client ones
// alike, because `useTranslations` resolves to the server or the client build by where it is called.
const MODALITIES = ['SFI_AUCTION', 'OPEN_BIDDING', 'DIRECT_ONLINE_SALES', 'ONLINE_SALES'] as const;
const PAYMENT_METHODS = ['OWN_RESOURCES', 'FGTS', 'FINANCING'] as const;

function isOneOf<T extends string>(list: readonly T[], value: string): value is T {
  return (list as readonly string[]).includes(value);
}

/**
 * DS-28: one wording for the modalidade and the payment methods, shared by the card and the
 * detail page. A code the catalogue does not know shows as it came from Caixa.
 */
export function useAuctionLabels() {
  const t = useTranslations('auctionCard');
  return {
    modality: (value: string) => (isOneOf(MODALITIES, value) ? t(`modality.${value}`) : value),
    paymentMethod: (value: string) =>
      isOneOf(PAYMENT_METHODS, value) ? t(`paymentMethod.${value}`) : value,
  };
}
