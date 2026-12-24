import { useQuery, useQueryClient } from '@tanstack/react-query';
import { must, supabase } from '@/lib/client';
import type { OrderEvent, OrderItem, OrderRow } from '@/lib/types';

export function useOrders(filter?: { customerId?: string }) {
  return useQuery({
    queryKey: ['orders', filter?.customerId ?? 'all'],
    queryFn: async () => {
      let query = supabase.from('v_orders').select('*').order('requested_at', { ascending: false }).limit(1000);
      if (filter?.customerId) query = query.eq('customer_id', filter.customerId);
      return must(await query) as OrderRow[];
    },
  });
}

export function useOrderDetail(id: string) {
  return useQuery({
    queryKey: ['order', id],
    queryFn: async () => {
      const order = must(await supabase.from('v_orders').select('*').eq('id', id).maybeSingle()) as OrderRow | null;
      if (!order) return null;
      const [items, events, cancellations, charge] = await Promise.all([
        supabase.from('order_items').select('*').eq('order_id', id),
        supabase.from('order_events').select('*').eq('order_id', id).order('created_at', { ascending: false }),
        supabase.from('cancellation_requests').select('*').eq('order_id', id).order('created_at', { ascending: false }),
        supabase.from('charges').select('*').eq('order_id', id).order('created_at', { ascending: false }),
      ]);
      return {
        order,
        items: must(items) as OrderItem[],
        events: must(events) as OrderEvent[],
        cancellations: must(cancellations) as { id: string; reason: string; status: string; review_note: string | null; created_at: string }[],
        charges: must(charge) as ChargeRow[],
      };
    },
  });
}

export interface ChargeRow {
  id: string;
  status: string;
  amount_cents: number;
  paid_amount_cents: number | null;
  fee_cents: number;
  capture_method: string | null;
  installments: number | null;
  receipt_url: string | null;
  checkout_url: string | null;
  public_ref: string;
  transaction_nsu: string | null;
  paid_at: string | null;
  created_at: string;
}

export function useOrderInvalidate() {
  const client = useQueryClient();
  return (id?: string) =>
    Promise.all([
      id ? client.invalidateQueries({ queryKey: ['order', id] }) : client.invalidateQueries({ queryKey: ['order'] }),
      client.invalidateQueries({ queryKey: ['orders'] }),
      client.invalidateQueries({ queryKey: ['stock'] }),
      client.invalidateQueries({ queryKey: ['overview'] }),
      client.invalidateQueries({ queryKey: ['exceptions'] }),
    ]);
}

export const EVENT_LABEL: Record<string, string> = {
  created: 'Solicitação recebida',
  status_changed: 'Etapa atualizada',
  box_registered: 'Embalagem registrada',
  charge_created: 'Cobrança gerada',
  payment_reminder: 'Lembrete enviado',
  payment_review_opened: 'Pagamento em análise',
  address_hold: 'Endereço em análise',
  address_updated: 'Endereço atualizado',
  address_kept: 'Endereço mantido',
  cancellation_requested: 'Cancelamento solicitado',
  cancellation_rejected: 'Cancelamento recusado',
  tracking_updated: 'Rastreio atualizado',
  delivery_method: 'Forma de entrega',
  items_presented: 'Itens mostrados ao cliente',
  items_confirmed: 'Itens confirmados',
  rules_accepted: 'Regras aceitas',
  shipping_data: 'Dados do envio recebidos',
  review_approved: 'Pedido liberado',
  quote_published: 'Frete enviado ao cliente',
  freight_rejected: 'Frete recusado',
  notes_updated: 'Observações atualizadas',
  charge_refunded: 'Estorno registrado',
};

export const ACTOR_LABEL: Record<string, string> = {
  admin: 'Administrador',
  operator: 'Setor de Envios',
  customer: 'Cliente',
  system: 'Sistema',
};
