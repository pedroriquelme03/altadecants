import { CHARGE_STATUS_LABEL, DELIVERY_METHOD_LABEL, formatDateTime, formatMoney, formatPhone, ORDER_STATUS_LABEL, ORDER_STATUSES, type OrderStatus, parseMoneyToCents, splitFreight, STOCK_PRODUCTION_LABEL } from '@alta/shared';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, ExternalLink } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ActionDialog, EmptyState, ErrorState, Field, KeyValue, LoadingState, NativeSelect, OrderStatusBadge, PageHeader, Panel, QueryState, SoftBadge, SubmitButton, TextField } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { useOrderDetail, useOrderInvalidate, useOrders } from '@/features/orders/api';
import { SuperFreteQuotePanel } from '@/features/orders/freight-options';
import { RuleAcceptances } from '@/features/orders/rules';
import { GenerateSuperFreteLabel, SuperFreteLabelSummary, useSuperFreteLabel } from '@/features/orders/superfrete-label';
import { AddressPanel, FreightBreakdown, OrderHistory, OrderItemsTable, OrderTimeline } from '@/features/orders/parts';
import { useAuth } from '@/lib/auth';
import { must, rpc, supabase } from '@/lib/client';
import { downloadCsv } from '@/lib/csv';
import { useSettings } from '@/lib/settings';
import type { OrderItem, OrderRow } from '@/lib/types';
import { matchesText } from '@/lib/utils';

/** Ordem da fila operacional: ação mais urgente primeiro, e pedidos mais antigos no topo. */
const QUEUE_PRIORITY: Record<OrderStatus, number> = {
  paid: 0,
  label_issued: 1,
  requested: 2,
  picking: 3,
  awaiting_quote: 4,
  awaiting_payment: 5,
  payment_review: 6,
  posted: 7,
  delivered: 8,
  cancelled: 9,
};

function daysSince(value: string) {
  return Math.floor((Date.now() - new Date(value).getTime()) / 86_400_000);
}

/** Pagamento do frete do pedido, resumido para a lista. */
const FREIGHT_PAYMENT = {
  free: 'Grátis (Foz)',
  none: 'Sem cobrança ainda',
  pending: 'Aguardando pagamento',
  review: 'Em análise',
  paid: 'Pago',
  cancelled: 'Cancelado',
} as const;
type FreightPayment = keyof typeof FREIGHT_PAYMENT;

function freightPayment(order: OrderRow): FreightPayment {
  if (order.status === 'payment_review') return 'review';
  if (order.paid_at || order.charge_status === 'paid') return 'paid';
  if (order.status === 'cancelled') return 'cancelled';
  if (order.delivery_method !== 'shipping') return 'free';
  return order.status === 'awaiting_payment' ? 'pending' : 'none';
}

export function OrdersListPage({ base, title, description }: { base: string; title: string; description: string }) {
  const query = useOrders();
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'active';
  const search = params.get('busca') ?? '';
  const customerFilter = params.get('cliente') ?? '';
  const perfumeFilter = params.get('perfume') ?? '';
  const payment = params.get('pagamento') ?? '';
  const situation = params.get('situacao') ?? '';
  const delivery = params.get('entrega') ?? '';
  const onlyLate = params.get('atrasados') === '1';

  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    (query.data ?? []).forEach((o) => map.set(o.status, (map.get(o.status) ?? 0) + 1));
    return map;
  }, [query.data]);

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (query.data ?? [])
      .filter((o) => (status === 'active' ? !['delivered', 'cancelled'].includes(o.status) : status === 'all' ? true : o.status === status))
      .filter((o) => !term || o.number.toLowerCase().includes(term) || o.tracking_code?.toLowerCase().includes(term))
      .filter((o) => matchesText(o.customer_name, customerFilter))
      .filter((o) => !perfumeFilter.trim() || o.item_names?.some((name) => matchesText(name, perfumeFilter)))
      .filter((o) => !payment || freightPayment(o) === payment)
      .filter((o) => !situation || o.item_situations?.includes(situation))
      .filter((o) => !delivery || o.delivery_method === delivery)
      .filter((o) => !onlyLate || o.prep_overdue || o.post_overdue)
      .sort((a, b) => QUEUE_PRIORITY[a.status] - QUEUE_PRIORITY[b.status] || new Date(a.requested_at).getTime() - new Date(b.requested_at).getTime());
  }, [query.data, status, search, customerFilter, perfumeFilter, payment, situation, delivery, onlyLate]);

  return (
    <div>
      <PageHeader title={title} description={description} />
      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Input value={customerFilter} onChange={(e) => set('cliente', e.target.value)} placeholder="Nome do cliente" aria-label="Filtrar por cliente" />
        <Input value={perfumeFilter} onChange={(e) => set('perfume', e.target.value)} placeholder="Nome do perfume" aria-label="Filtrar por perfume" />
        <NativeSelect value={payment} onChange={(e) => set('pagamento', e.target.value)} aria-label="Filtrar por pagamento do frete">
          <option value="">Todo pagamento</option>
          {Object.entries(FREIGHT_PAYMENT).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect value={situation} onChange={(e) => set('situacao', e.target.value)} aria-label="Filtrar por situação do perfume">
          <option value="">Toda situação</option>
          {Object.entries(STOCK_PRODUCTION_LABEL).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </NativeSelect>
        <Input value={search} onChange={(e) => set('busca', e.target.value)} placeholder="Número do pedido ou rastreio" aria-label="Buscar pedidos" />
        <NativeSelect value={status} onChange={(e) => set('status', e.target.value)} aria-label="Filtrar por status">
          <option value="active">Em andamento</option>
          <option value="all">Todos</option>
          {ORDER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {ORDER_STATUS_LABEL[s]} ({counts.get(s) ?? 0})
            </option>
          ))}
        </NativeSelect>
        <NativeSelect value={delivery} onChange={(e) => set('entrega', e.target.value)} aria-label="Filtrar por forma de entrega">
          <option value="">Toda entrega</option>
          {Object.entries(DELIVERY_METHOD_LABEL).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </NativeSelect>
        <Button variant={onlyLate ? 'default' : 'outline'} onClick={() => set('atrasados', onlyLate ? '' : '1')}>
          Somente atrasados
        </Button>
        <Button variant="outline" disabled={!params.size} onClick={() => setParams({}, { replace: true })}>
          Limpar filtros
        </Button>
      </div>

      <QueryState query={query} isEmpty={() => rows.length === 0} empty={<EmptyState title="Nenhum pedido encontrado" description="Novas solicitações dos clientes aparecem aqui automaticamente." />}>
        {() => (
          <div className="overflow-x-auto border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Pedido</TableHead>
                  <TableHead>Cliente</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Pagamento do frete</TableHead>
                  <TableHead className="text-right">Itens</TableHead>
                  <TableHead className="text-right">Valor</TableHead>
                  <TableHead>Solicitado</TableHead>
                  <TableHead>Prazo</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((order) => (
                  <TableRow key={order.id}>
                    <TableCell>
                      <Link to={`${base}/${order.id}`} className="tabular text-primary hover:underline">
                        {order.number}
                      </Link>
                    </TableCell>
                    <TableCell>{order.customer_name}</TableCell>
                    <TableCell>
                      <OrderStatusBadge status={order.status} method={order.delivery_method} />
                      {order.delivery_method !== 'shipping' && <span className="mt-1 block text-xs text-muted-foreground">{DELIVERY_METHOD_LABEL[order.delivery_method]}</span>}
                      {order.review_pending && <span className="ml-1"><SoftBadge tone="warn">Em análise</SoftBadge></span>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <SoftBadge tone={{ free: 'ok', none: undefined, cancelled: undefined, pending: 'warn', review: 'warn', paid: 'ok' }[freightPayment(order)] as 'ok' | 'warn' | undefined}>
                        {FREIGHT_PAYMENT[freightPayment(order)]}
                      </SoftBadge>
                    </TableCell>
                    <TableCell className="tabular text-right" title={order.item_names?.join(', ')}>
                      {order.items_count}
                    </TableCell>
                    <TableCell className="tabular whitespace-nowrap text-right">{formatMoney(order.items_total_cents)}</TableCell>
                    <TableCell className="tabular text-xs text-muted-foreground">
                      {formatDateTime(order.requested_at)}
                      <span className="block">há {daysSince(order.requested_at)} d</span>
                    </TableCell>
                    <TableCell>
                      <DeadlineCell order={order} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </QueryState>
    </div>
  );
}

function DeadlineCell({ order }: { order: OrderRow }) {
  if (order.prep_overdue || order.post_overdue) return <SoftBadge tone="bad">Atrasado</SoftBadge>;
  if (order.status === 'awaiting_payment') return <span className="tabular text-xs text-muted-foreground">Aguardando o cliente</span>;
  if (['requested', 'picking', 'awaiting_quote'].includes(order.status)) return <span className="tabular text-xs text-muted-foreground">{formatDateTime(order.prep_due_at)}</span>;
  if (order.delivery_method === 'pickup' && order.status === 'label_issued') return <span className="tabular text-xs text-muted-foreground">Aguardando o cliente</span>;
  if (['paid', 'label_issued'].includes(order.status)) return <span className="tabular text-xs text-muted-foreground">{formatDateTime(order.post_due_at)}</span>;
  return <span className="text-xs text-muted-foreground">—</span>;
}

function useOpsExtras(id: string) {
  return useQuery({
    queryKey: ['order', id, 'ops'],
    queryFn: async () => {
      const [box, label] = await Promise.all([
        supabase.from('boxes').select('*').eq('order_id', id).maybeSingle(),
        supabase.from('shipping_labels').select('*').eq('order_id', id).maybeSingle(),
      ]);
      return {
        box: must(box) as { weight_grams: number; length_cm: number; width_cm: number; height_cm: number; package_type: string | null; notes: string | null } | null,
        label: must(label) as { label_ref: string; label_url: string | null; cost_cents: number | null } | null,
      };
    },
  });
}

function BoxForm({ order, box, onDone }: { order: OrderRow; box: { weight_grams: number; length_cm: number; width_cm: number; height_cm: number; package_type: string | null; notes: string | null } | null; onDone: () => Promise<unknown> }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    try {
      await rpc('register_box', {
        p_order: order.id,
        p_weight_grams: Number(data.get('weight')),
        p_length: Number(data.get('length')),
        p_width: Number(data.get('width')),
        p_height: Number(data.get('height')),
        p_package_type: data.get('package') || null,
        p_notes: data.get('notes') || null,
      });
      await onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  return (
    <form onSubmit={submit} className="grid gap-3 sm:grid-cols-4">
      <TextField name="weight" label="Peso (g)" type="number" min={1} required defaultValue={box?.weight_grams} />
      <TextField name="length" label="Comprimento (cm)" type="number" step="0.1" min={0.1} required defaultValue={box?.length_cm} />
      <TextField name="width" label="Largura (cm)" type="number" step="0.1" min={0.1} required defaultValue={box?.width_cm} />
      <TextField name="height" label="Altura (cm)" type="number" step="0.1" min={0.1} required defaultValue={box?.height_cm} />
      <TextField name="package" label="Embalagem" className="sm:col-span-2" placeholder="Caixa padrão P" defaultValue={box?.package_type ?? ''} />
      <TextField name="notes" label="Observações" className="sm:col-span-2" defaultValue={box?.notes ?? ''} />
      {error && <p className="text-sm text-destructive sm:col-span-4">{error}</p>}
      <div className="sm:col-span-4">
        <SubmitButton type="submit" pending={pending}>
          {order.status === 'picking' ? 'Registrar embalagem e seguir para cotação' : 'Salvar embalagem'}
        </SubmitButton>
      </div>
    </form>
  );
}

function QuoteForm({ order, onDone }: { order: OrderRow; onDone: () => Promise<unknown> }) {
  const settings = useSettings();
  const pct = settings.number('freight.subsidy_pct', 30);
  const [value, setValue] = useState('');
  const [service, setService] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const cents = parseMoneyToCents(value) ?? 0;
  const split = splitFreight(cents, pct);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      await rpc('publish_quote', { p_order: order.id, p_total_cents: cents, p_carrier_service: service });
      await onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField name="total" label="Valor cotado na SuperFrete (R$)" inputMode="decimal" required value={value} onChange={(e) => setValue(e.target.value)} placeholder="50,00" />
        <TextField name="service" label="Serviço" required value={service} onChange={(e) => setService(e.target.value)} placeholder="PAC, SEDEX, Jadlog…" />
      </div>
      <dl className="border bg-background p-3">
        <KeyValue label={`Alta Decants (${pct}%)`}>
          <span className="tabular">{formatMoney(split.company)}</span>
        </KeyValue>
        <KeyValue label={`Cliente (${100 - pct}%)`}>
          <span className="tabular text-primary">{formatMoney(split.customer)}</span>
        </KeyValue>
      </dl>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <SubmitButton type="submit" pending={pending} disabled={cents <= 0}>
        Enviar frete para aprovação
      </SubmitButton>
      <p className="text-xs text-muted-foreground">O cliente aprova peso e valor. O pagamento é liberado depois dessa aprovação.</p>
    </form>
  );
}

function NextStep({ order, onDone, box }: { order: OrderRow; box: ReturnType<typeof useOpsExtras>['data'] extends infer T ? (T extends { box: infer B } ? B : null) : null; onDone: () => Promise<unknown> }) {
  switch (order.status) {
    case 'requested':
      if (order.review_pending) {
        return (
          <Panel title="Análise da produção">
            <p className="mb-3 text-sm text-muted-foreground">
              Pedido de {formatMoney(order.items_total_cents)}, acima do limite de análise. O cliente já foi avisado. Libere depois de conferir com a produção; se não for seguir, recuse pelo cancelamento.
            </p>
            <SubmitAction label="Liberar pedido" action={() => rpc('approve_order_review', { p_order: order.id })} onDone={onDone} />
          </Panel>
        );
      }
      if (!order.items_presented_at) {
        return (
          <Panel title="Mostrar itens ao cliente">
            <p className="mb-3 text-sm text-muted-foreground">Mostre os itens deste pedido e o status de cada um. O cliente confirma o envio e depois envia os dados.</p>
            <SubmitAction label="Mostrar itens e status" action={() => rpc('present_shipment', { p_order: order.id })} onDone={onDone} />
          </Panel>
        );
      }
      if (!order.items_confirmed_at) {
        return (
          <Panel title="Aguardando o cliente">
            <p className="text-sm text-muted-foreground">Os itens foram mostrados. O próximo passo é a confirmação do cliente e depois os dados de envio.</p>
          </Panel>
        );
      }
      if (!order.rules_accepted_at || !order.shipping_data_confirmed_at) {
        return (
          <Panel title="Aguardando o cliente">
            <p className="text-sm text-muted-foreground">{order.rules_accepted_at ? 'Itens confirmados. Falta o cliente enviar os dados do destinatário.' : 'Itens confirmados. O cliente ainda precisa aceitar as regras (popup ao abrir o pedido) e enviar os dados.'}</p>
          </Panel>
        );
      }
      return (
        <Panel title="Próxima etapa">
          <p className="mb-3 text-sm text-muted-foreground">
            {order.delivery_method === 'pickup'
              ? 'Endereço em Foz do Iguaçu: o cliente vai retirar no local. Inicie a separação; não precisa pesar nem cotar.'
              : order.delivery_method === 'local_delivery'
                ? 'Endereço em Foz do Iguaçu: a entrega é grátis, feita pela equipe. Inicie a separação; não precisa pesar nem cotar.'
                : 'Dados recebidos. Inicie a separação para pesar a caixa e cotar na SuperFrete.'}
          </p>
          <SubmitAction label="Iniciar separação" action={() => rpc('transition_order', { p_order: order.id, p_to: 'picking' })} onDone={onDone} />
        </Panel>
      );
    case 'picking':
      if (order.delivery_method !== 'shipping') {
        const pickup = order.delivery_method === 'pickup';
        return (
          <Panel title={pickup ? 'Separar para retirada' : 'Separar para entrega em Foz'}>
            {order.address_hold ? (
              <p className="text-sm text-warning">Alteração de endereço em análise. O pedido fica bloqueado até a decisão da administração.</p>
            ) : (
              <>
                <p className="mb-3 text-sm text-muted-foreground">
                  {pickup
                    ? 'Separe os produtos. Quando estiver tudo pronto, avise o cliente pelo botão abaixo.'
                    : 'Separe os produtos. Clique no botão quando a entrega sair: os itens passam para Enviado e o cliente é avisado.'}
                </p>
                <SubmitAction label={pickup ? 'Pronto para retirada' : 'Saiu para entrega'} action={() => rpc('finish_local_order', { p_order: order.id })} onDone={onDone} />
              </>
            )}
          </Panel>
        );
      }
      return (
        <Panel title="Embalar e pesar">
          <BoxForm order={order} box={box} onDone={onDone} />
        </Panel>
      );
    case 'awaiting_quote':
      return (
        <>
          <Panel title="Cotar na SuperFrete">
            {box ? (
              <SuperFreteQuotePanel orderId={order.id} onDone={onDone} />
            ) : (
              <p className="text-sm text-warning">Registre a embalagem antes de cotar.</p>
            )}
          </Panel>
          <Panel title={order.freight_total_cents !== null && !order.freight_approved_at ? 'Cotação manual enviada' : 'Cotação manual'}>
            {order.freight_total_cents !== null && !order.freight_approved_at ? (
              <p className="mb-3 text-sm text-muted-foreground">O cliente recebeu peso, medidas e valor. O pagamento só abre depois da aprovação.</p>
            ) : (
              <p className="mb-3 text-sm text-muted-foreground">Use se a SuperFrete estiver fora do ar: informe o serviço e o valor cotados no site.</p>
            )}
            {box ? <QuoteForm order={order} onDone={onDone} /> : <p className="text-sm text-warning">Registre a embalagem antes de cotar.</p>}
          </Panel>
          <Panel title="Embalagem">
            <BoxForm order={order} box={box} onDone={onDone} />
          </Panel>
        </>
      );
    case 'awaiting_payment':
      return (
        <Panel title="Aguardando o cliente">
          <p className="text-sm text-muted-foreground">Falta o pagamento do frete. Não há prazo: sem o pagamento, o pedido não é enviado, e este período não conta como atraso da equipe. Para liberar os itens, a administração pode cancelar; se o frete mudou, pode reabrir a cotação.</p>
        </Panel>
      );
    case 'payment_review':
      return (
        <Panel title="Pagamento em análise">
          <p className="text-sm text-muted-foreground">Decisão da administração. Não emita etiqueta até a conclusão.</p>
        </Panel>
      );
    case 'paid':
      return (
        <Panel title="Emitir etiqueta">
          {order.address_hold ? (
            <p className="text-sm text-warning">Alteração de endereço em análise. A etiqueta fica bloqueada até a decisão da administração.</p>
          ) : (
            <>
              <GenerateSuperFreteLabel orderId={order.id} onDone={onDone} />
              <p className="mt-5 mb-3 border-t pt-4 text-sm text-muted-foreground">Gerou a etiqueta direto no site da SuperFrete? Registre aqui. A baixa no estoque e o rastreio saem quando a postagem for registrada.</p>
              <ActionDialog
                trigger={<Button variant="outline">Registrar etiqueta manual</Button>}
                title="Registrar etiqueta"
                fields={[
                  { name: 'ref', label: 'Identificador da etiqueta na SuperFrete', required: true },
                  { name: 'url', label: 'Link da etiqueta (opcional)', type: 'url' },
                  { name: 'cost', label: 'Custo real (R$, opcional)', type: 'money' },
                ]}
                submitLabel="Registrar etiqueta"
                successMessage="Etiqueta registrada."
                onSubmit={async ({ ref, url, cost }) => {
                  await rpc('register_label', { p_order: order.id, p_label_ref: ref, p_label_url: url || null, p_cost_cents: cost ? parseMoneyToCents(cost) : null });
                  await onDone();
                }}
              />
            </>
          )}
        </Panel>
      );
    case 'label_issued':
      if (order.delivery_method === 'pickup') {
        return (
          <Panel title="Aguardando a retirada">
            <p className="mb-3 text-sm text-muted-foreground">O cliente foi avisado. Clique só depois de entregar os produtos a ele: os itens passam para Entregue.</p>
            <SubmitAction label="Marcar como retirado" action={() => rpc('mark_delivered', { p_order: order.id })} onDone={onDone} />
          </Panel>
        );
      }
      return <PostingPanel orderId={order.id} onDone={onDone} />;
    case 'posted':
      return (
        <Panel title={order.delivery_method === 'local_delivery' ? 'Saiu para entrega' : 'Em transporte'}>
          <div className="flex flex-wrap gap-2">
            <SubmitAction label="Marcar como entregue" action={() => rpc('mark_delivered', { p_order: order.id })} onDone={onDone} />
            {order.delivery_method === 'shipping' && <ActionDialog
              trigger={<Button variant="outline">Atualizar rastreio</Button>}
              title="Atualizar rastreio"
              fields={[
                { name: 'code', label: 'Código de rastreio', defaultValue: order.tracking_code ?? '' },
                { name: 'status', label: 'Último estado conhecido', placeholder: 'Objeto em trânsito' },
              ]}
              submitLabel="Salvar rastreio"
              successMessage="Rastreio atualizado."
              onSubmit={async ({ code, status }) => {
                await rpc('update_tracking', { p_order: order.id, p_code: code, p_last_status: status || null });
                await onDone();
              }}
            />}
          </div>
        </Panel>
      );
    default:
      return null;
  }
}

function SubmitAction({ label, action, onDone }: { label: string; action: () => Promise<unknown>; onDone: () => Promise<unknown> }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div>
      <SubmitButton
        pending={pending}
        onClick={async () => {
          setPending(true);
          setError(null);
          try {
            await action();
            await onDone();
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setPending(false);
          }
        }}
      >
        {label}
      </SubmitButton>
      {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
    </div>
  );
}

function AdminOrderActions({ order, onDone }: { order: OrderRow; onDone: () => Promise<unknown> }) {
  if (order.status === 'delivered' || order.status === 'cancelled') return null;
  return (
    <Panel title="Exceções da administração">
      <div className="flex flex-wrap gap-2">
        {order.status === 'awaiting_payment' && (
          <ActionDialog
            trigger={<Button variant="outline">Reabrir cotação</Button>}
            title="Reabrir cotação"
            description="Encerra a cobrança em aberto e volta o pedido para nova cotação. O link já gerado não pode ser cancelado na InfinitePay: pagamentos nele vão para análise."
            fields={[{ name: 'note', label: 'Motivo', type: 'textarea', required: true }]}
            submitLabel="Reabrir cotação"
            successMessage="Cotação reaberta."
            onSubmit={async ({ note }) => {
              await rpc('reopen_quote', { p_order: order.id, p_note: note });
              await onDone();
            }}
          />
        )}
        <ActionDialog
          trigger={<Button variant="destructive">Cancelar e liberar itens</Button>}
          title="Cancelar pedido"
          description="Os itens voltam ao estoque disponível do cliente."
          destructive
          fields={[{ name: 'reason', label: 'Motivo', type: 'textarea', required: true }]}
          submitLabel="Cancelar e liberar itens"
          successMessage="Pedido cancelado."
          onSubmit={async ({ reason }) => {
            await rpc('admin_cancel_order', { p_order: order.id, p_reason: reason, p_release_items: true });
            await onDone();
          }}
        />
        <ActionDialog
          trigger={<Button variant="outline">Cancelar e reter itens</Button>}
          title="Cancelar pedido retendo os itens"
          description="Os itens seguem indisponíveis até serem conferidos e liberados em Estoque. Use em caso de etiqueta emitida, divergência física ou produto já postado."
          destructive
          fields={[{ name: 'reason', label: 'Motivo', type: 'textarea', required: true }]}
          submitLabel="Cancelar e reter itens"
          successMessage="Pedido cancelado com itens retidos."
          onSubmit={async ({ reason }) => {
            await rpc('admin_cancel_order', { p_order: order.id, p_reason: reason, p_release_items: false });
            await onDone();
          }}
        />
      </div>
    </Panel>
  );
}

function downloadSheetRow(
  order: OrderRow,
  items: OrderItem[],
  box: { weight_grams: number; length_cm: number; width_cm: number; height_cm: number },
) {
  const address = order.address_snapshot;
  const headers = [
    'Pedido',
    'Cliente',
    'CPF',
    'Itens',
    'Valor dos produtos',
    'Destinatário',
    'CEP',
    'Endereço',
    'Cidade',
    'UF',
    'Peso (g)',
    'Comprimento (cm)',
    'Largura (cm)',
    'Altura (cm)',
    'Serviço',
    'Frete total',
    'Parte do cliente',
    'Subsídio',
    'Rastreio',
  ];
  const row = [
    order.number,
    order.customer_name,
    order.customer_cpf_masked ?? '',
    items.map((item) => `${item.product_name}${item.volume_ml ? ` ${item.volume_ml} ml` : ''} x${item.quantity}`).join('; '),
    formatMoney(order.items_total_cents),
    address?.recipient_name ?? '',
    address?.cep ?? '',
    address?.street ? `${address.street}, ${address.number}${address.complement ? ` ${address.complement}` : ''} - ${address.neighborhood}` : '',
    address?.city ?? '',
    address?.state ?? '',
    box.weight_grams,
    box.length_cm,
    box.width_cm,
    box.height_cm,
    order.carrier_service ?? '',
    order.freight_total_cents === null ? '' : formatMoney(order.freight_total_cents),
    order.customer_share_cents === null ? '' : formatMoney(order.customer_share_cents),
    order.company_share_cents === null ? '' : formatMoney(order.company_share_cents),
    order.tracking_code ?? '',
  ];
  downloadCsv(`${order.number}-planilha.csv`, headers, [row]);
}

export function OrderWorkbenchPage({ base }: { base: string }) {
  const { id = '' } = useParams();
  const { profile } = useAuth();
  const query = useOrderDetail(id);
  const extras = useOpsExtras(id);
  const invalidate = useOrderInvalidate();
  const [notes, setNotes] = useState<string | null>(null);
  const isAdmin = profile?.role === 'admin';

  if (query.isLoading) return <LoadingState />;
  if (query.isError) return <ErrorState message={(query.error as Error).message} onRetry={() => query.refetch()} />;
  if (!query.data) return <EmptyState title="Pedido não encontrado" />;

  const { order, items, events, charges, cancellations } = query.data;
  const refresh = () => invalidate(order.id);
  const box = extras.data?.box ?? null;
  const label = extras.data?.label ?? null;

  return (
    <div>
      <Link to={base} className="mb-4 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5" /> Voltar aos pedidos
      </Link>
      <PageHeader
        title={order.number}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <OrderStatusBadge status={order.status} method={order.delivery_method} />
            {order.delivery_method !== 'shipping' && <SoftBadge tone="ok">{DELIVERY_METHOD_LABEL[order.delivery_method]}</SoftBadge>}
            {(order.prep_overdue || order.post_overdue) && (
              <SoftBadge tone="bad">
                <AlertTriangle className="size-3" /> Atrasado
              </SoftBadge>
            )}
            {order.has_pending_cancellation && <SoftBadge tone="warn">Cancelamento solicitado</SoftBadge>}
          </span>
        }
      />
      <div className="grid gap-6 lg:grid-cols-[1.6fr_1fr]">
        <div className="space-y-6">
          <NextStep order={order} box={box} onDone={refresh} />
          {isAdmin && <AdminOrderActions order={order} onDone={refresh} />}
          <Panel title="Produtos">
            <OrderItemsTable items={items} total={order.items_total_cents} />
            {order.coverage_exceeded && <p className="mt-3 text-sm text-warning">Acima do limite do seguro: aceite registrado em {formatDateTime(order.coverage_accepted_at)} (versão {order.coverage_text_version}).</p>}
          </Panel>
          <Panel title="Aceites do cliente neste pedido">
            <RuleAcceptances orderId={order.id} />
          </Panel>
          <Panel title="Frete e pagamento">
            <FreightBreakdown order={order} staff />
            {order.freight_total_cents !== null && box && (
              <Button
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={() => downloadSheetRow(order, items, box)}
              >
                Exportar linha da planilha
              </Button>
            )}
            {charges.length > 0 && (
              <div className="mt-4 overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Cobrança</TableHead>
                      <TableHead>Situação</TableHead>
                      <TableHead>Meio</TableHead>
                      <TableHead className="text-right">Valor</TableHead>
                      <TableHead className="text-right">Pago</TableHead>
                      <TableHead className="text-right">Taxa</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {charges.map((charge) => (
                      <TableRow key={charge.id}>
                        <TableCell className="tabular text-xs">{charge.public_ref}</TableCell>
                        <TableCell>{CHARGE_STATUS_LABEL[charge.status]}</TableCell>
                        <TableCell>{charge.capture_method === 'pix' ? 'Pix' : charge.capture_method === 'credit_card' ? `Cartão ${charge.installments ?? 1}x` : '—'}</TableCell>
                        <TableCell className="tabular text-right">{formatMoney(charge.amount_cents)}</TableCell>
                        <TableCell className="tabular text-right">{charge.paid_amount_cents !== null ? formatMoney(charge.paid_amount_cents) : '—'}</TableCell>
                        <TableCell className="tabular text-right">{charge.fee_cents ? formatMoney(charge.fee_cents) : '—'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </Panel>
          <Panel title="Histórico de ações">
            <OrderHistory events={events} method={order.delivery_method} />
          </Panel>
        </div>

        <aside className="space-y-6">
          <Panel title="Cliente">
            <dl>
              <KeyValue label="Nome">{order.customer_name}</KeyValue>
              <KeyValue label="CPF">
                <span className="tabular">{order.customer_cpf_masked ?? '—'}</span>
              </KeyValue>
              <KeyValue label="WhatsApp">{order.customer_phone ? formatPhone(order.customer_phone) : '—'}</KeyValue>
              <KeyValue label="E-mail">{order.customer_email ?? '—'}</KeyValue>
              <KeyValue label="Solicitado em">{formatDateTime(order.requested_at)}</KeyValue>
            </dl>
          </Panel>
          <AddressPanel order={order} />
          {box && (
            <Panel title="Caixa">
              <dl>
                <KeyValue label="Peso">
                  <span className="tabular">{box.weight_grams} g</span>
                </KeyValue>
                <KeyValue label="Dimensões">
                  <span className="tabular">
                    {box.length_cm} × {box.width_cm} × {box.height_cm} cm
                  </span>
                </KeyValue>
                {box.package_type && <KeyValue label="Embalagem">{box.package_type}</KeyValue>}
              </dl>
            </Panel>
          )}
          {label && (
            <Panel title="Etiqueta">
              <dl>
                <KeyValue label="Identificador">
                  <span className="tabular">{label.label_ref}</span>
                </KeyValue>
                {label.cost_cents !== null && (
                  <KeyValue label="Custo real">
                    <span className="tabular">{formatMoney(label.cost_cents)}</span>
                  </KeyValue>
                )}
              </dl>
              {label.label_url && (
                <a href={label.label_url} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-sm text-primary hover:underline">
                  Abrir etiqueta <ExternalLink className="size-3.5" />
                </a>
              )}
            </Panel>
          )}
          {order.tracking_code && (
            <Panel title="Rastreio">
              <p className="tabular text-gold-light">{order.tracking_code}</p>
              {order.tracking_url && (
                <a href={order.tracking_url} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-sm text-primary hover:underline">
                  Consultar <ExternalLink className="size-3.5" />
                </a>
              )}
            </Panel>
          )}
          {cancellations.length > 0 && (
            <Panel title="Cancelamento">
              {cancellations.map((c) => (
                <p key={c.id} className="text-sm">
                  {c.reason} <span className="text-xs text-muted-foreground">({c.status === 'pending' ? 'em análise' : c.status === 'approved' ? 'aprovado' : 'recusado'})</span>
                </p>
              ))}
            </Panel>
          )}
          <Panel title="Observações internas">
            <Field label="Visíveis só para a equipe" id="notes">
              <Textarea id="notes" value={notes ?? order.operational_notes ?? ''} onChange={(e) => setNotes(e.target.value)} />
            </Field>
            {notes !== null && notes !== (order.operational_notes ?? '') && (
              <SubmitAction
                label="Salvar observações"
                action={() => rpc('set_operational_notes', { p_order: order.id, p_notes: notes })}
                onDone={async () => {
                  await refresh();
                  setNotes(null);
                }}
              />
            )}
          </Panel>
          <Panel title="Acompanhamento">
            <OrderTimeline order={order} />
          </Panel>
        </aside>
      </div>
    </div>
  );
}

const CARRIER_BY_SERVICE: Record<number, string> = { 1: 'Correios', 2: 'Correios', 17: 'Correios', 3: 'Jadlog', 31: 'Loggi', 33: 'J&T Express' };

function PostingPanel({ orderId, onDone }: { orderId: string; onDone: () => Promise<unknown> }) {
  const label = useSuperFreteLabel(orderId);
  if (label.isLoading) return null;
  const tracking = label.data?.tracking ?? '';
  const carrier = (label.data && CARRIER_BY_SERVICE[label.data.service_id]) ?? 'Correios';
  return (
    <Panel title="Registrar postagem">
      <SuperFreteLabelSummary orderId={orderId} />
      <p className="mb-3 text-sm text-muted-foreground">Depois de entregar a caixa à transportadora, confirme o rastreio. O estoque recebe baixa e o cliente recebe o código.</p>
      <ActionDialog
        trigger={<Button>Registrar postagem</Button>}
        title="Registrar postagem"
        fields={[
          { name: 'code', label: 'Código de rastreio', required: true, defaultValue: tracking },
          { name: 'carrier', label: 'Transportadora', defaultValue: carrier, required: true },
          { name: 'url', label: 'Link de rastreio (opcional)', type: 'url', hint: 'Em branco, usamos o link oficial dos Correios.' },
        ]}
        submitLabel="Registrar postagem"
        successMessage="Postagem registrada. Cliente avisado."
        onSubmit={async ({ code, carrier: name, url }) => {
          await rpc('register_posting', { p_order: orderId, p_tracking_code: code, p_carrier: name, p_tracking_url: url || null });
          await onDone();
        }}
      />
    </Panel>
  );
}
