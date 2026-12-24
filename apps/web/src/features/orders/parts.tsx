import { DELIVERY_METHOD_LABEL, type DeliveryMethod, formatDateTime, formatMoney, ORDER_STATUS_LABEL, type OrderStatus, orderStatusLabel, orderTimeline } from '@alta/shared';
import { Vial } from '@/components/brand';
import { formatAddress, KeyValue, Panel } from '@/components/common';
import { Stepper, StepperItem } from '@/components/ui/stepper';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { OrderEvent, OrderItem, OrderRow } from '@/lib/types';
import { ACTOR_LABEL, EVENT_LABEL } from './api';

const STEP_TIME: Partial<Record<OrderStatus, keyof OrderRow>> = {
  requested: 'requested_at',
  awaiting_payment: 'payment_published_at',
  paid: 'paid_at',
  label_issued: 'label_issued_at',
  posted: 'posted_at',
  delivered: 'delivered_at',
};

export function OrderTimeline({ order }: { order: OrderRow }) {
  // Em análise, a etapa exibida é o pagamento; cancelado mostra só até onde chegou o histórico.
  const current = order.status === 'payment_review' ? 'awaiting_payment' : order.status;
  const timeline = orderTimeline(order.delivery_method);
  const index = timeline.indexOf(current);
  return (
    <Stepper>
      {timeline.map((status, i) => {
        const key = STEP_TIME[status];
        const time = key ? (order[key] as string | null) : null;
        const finished = order.status === 'delivered';
        return (
          <StepperItem
            key={status}
            title={status === 'awaiting_payment' && order.status === 'payment_review' ? ORDER_STATUS_LABEL.payment_review : orderStatusLabel(status, order.delivery_method)}
            state={order.status === 'cancelled' ? (time ? 'completed' : 'inactive') : i < index || finished ? 'completed' : i === index ? 'active' : 'inactive'}
            description={time ? formatDateTime(time) : undefined}
            last={i === timeline.length - 1}
          />
        );
      })}
    </Stepper>
  );
}

export function OrderItemsTable({ items, total }: { items: OrderItem[]; total: number }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Perfume</TableHead>
          <TableHead className="text-right">Volume</TableHead>
          <TableHead className="text-right">Qtd.</TableHead>
          <TableHead className="text-right">Valor pago</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((item) => (
          <TableRow key={item.id}>
            <TableCell>
              <span className="flex items-center gap-3">
                {item.volume_ml ? <Vial ml={item.volume_ml} className="h-6 w-2 shrink-0" /> : null}
                <span>
                  <span className="block">{item.product_name}</span>
                  {item.brand_name && <span className="block text-xs text-muted-foreground">{item.brand_name}</span>}
                </span>
              </span>
            </TableCell>
            <TableCell className="tabular text-right">{item.volume_ml ? `${item.volume_ml} ml` : '—'}</TableCell>
            <TableCell className="tabular text-right">{item.quantity}</TableCell>
            <TableCell className="tabular text-right">{formatMoney(item.amount_paid_cents)}</TableCell>
          </TableRow>
        ))}
        <TableRow>
          <TableCell colSpan={3} className="text-muted-foreground">
            Total dos produtos
          </TableCell>
          <TableCell className="tabular text-right font-medium">{formatMoney(total)}</TableCell>
        </TableRow>
      </TableBody>
    </Table>
  );
}

export function AddressPanel({ order }: { order: OrderRow }) {
  const a = order.address_snapshot;
  if (!a?.recipient_name) {
    return (
      <Panel title="Endereço do envio">
        <p className="text-sm text-muted-foreground">O endereço entra depois que o cliente confirma as regras e envia os dados da remessa.</p>
      </Panel>
    );
  }
  return (
    <Panel title="Endereço do envio">
      <p className="text-sm">{a.recipient_name}</p>
      <p className="mt-1 text-sm text-muted-foreground">{formatAddress(a)}</p>
      {order.address_hold && <p className="mt-3 border border-warning/50 p-2 text-sm text-warning">Alteração de endereço em análise. A etiqueta só é emitida após a decisão.</p>}
    </Panel>
  );
}

export function FreightBreakdown({ order, staff }: { order: OrderRow; staff?: boolean }) {
  if (order.delivery_method !== 'shipping') {
    return (
      <dl>
        <KeyValue label="Forma">{DELIVERY_METHOD_LABEL[order.delivery_method]}</KeyValue>
        <KeyValue label="Frete">
          <span className="text-lg text-primary">Grátis</span>
        </KeyValue>
      </dl>
    );
  }
  if (order.freight_total_cents === null) {
    return <p className="text-sm text-muted-foreground">O frete será informado depois que a caixa for embalada e cotada.</p>;
  }
  const subsidyPct = Math.round(((order.company_share_cents ?? 0) / order.freight_total_cents) * 100);
  return (
    <dl>
      <KeyValue label="Frete integral">
        <span className="tabular">{formatMoney(order.freight_total_cents)}</span>
      </KeyValue>
      <KeyValue label={`Subsídio Alta Decants (${subsidyPct}%)`}>
        <span className="tabular">− {formatMoney(order.company_share_cents)}</span>
      </KeyValue>
      <KeyValue label={`${staff ? 'Parte do cliente' : 'Sua parte'} (${100 - subsidyPct}%)`}>
        <span className="tabular text-lg text-primary">{formatMoney(order.customer_share_cents)}</span>
      </KeyValue>
      {order.carrier_service && <KeyValue label="Serviço">{order.carrier_service}</KeyValue>}
      {order.payment_due_at && !order.paid_at && <KeyValue label="Vencimento">{formatDateTime(order.payment_due_at)}</KeyValue>}
      {order.paid_at && <KeyValue label="Pago em">{formatDateTime(order.paid_at)}</KeyValue>}
    </dl>
  );
}

export function OrderHistory({ events, method }: { events: OrderEvent[]; method?: DeliveryMethod }) {
  return (
    <ul className="space-y-3 text-sm">
      {events.map((event) => (
        <li key={event.id} className="grid gap-1 border-b pb-3 last:border-b-0 sm:grid-cols-[9.5rem_1fr]">
          <span className="tabular text-xs text-muted-foreground">{formatDateTime(event.created_at)}</span>
          <span>
            <span className="block">{event.to_status ? orderStatusLabel(event.to_status, method) : (EVENT_LABEL[event.event_type] ?? event.event_type)}</span>
            {event.note && <span className="block text-xs text-muted-foreground">{event.note}</span>}
            <span className="block text-xs text-muted-foreground">{ACTOR_LABEL[event.actor_role] ?? event.actor_role}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
