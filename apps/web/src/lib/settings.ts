import { useQuery } from '@tanstack/react-query';
import { must, supabase } from './client';
import type { Settings } from './types';

/** Configurações públicas (dados da empresa, textos de cobertura, parâmetros de frete). */
export function useSettings() {
  const query = useQuery({
    queryKey: ['public-settings'],
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const rows = must(await supabase.from('settings').select('key, value')) as { key: string; value: unknown }[];
      return Object.fromEntries(rows.map((r) => [r.key, r.value])) as Settings;
    },
  });
  const data = query.data ?? {};
  return {
    ...query,
    text: (key: string, fallback = '') => (typeof data[key] === 'string' && data[key] ? (data[key] as string) : fallback),
    number: (key: string, fallback = 0) => (typeof data[key] === 'number' ? (data[key] as number) : fallback),
  };
}

export function whatsappLink(number: string, message?: string) {
  const digits = number.replace(/\D/g, '');
  if (!digits) return null;
  return `https://wa.me/${digits}${message ? `?text=${encodeURIComponent(message)}` : ''}`;
}

/** Link do Setor de Envios, com o número do pedido já preenchido quando houver. */
export function useShippingWhatsapp(orderNumber?: string) {
  const settings = useSettings();
  const number = settings.text('company.whatsapp_shipping') || settings.text('company.whatsapp');
  const message = orderNumber ? `Olá! Preciso de ajuda com o pedido ${orderNumber}.` : 'Olá! Preciso de ajuda com meus envios.';
  return whatsappLink(number, message);
}
