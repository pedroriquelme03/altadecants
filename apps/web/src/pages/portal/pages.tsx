import { addressSchema, type AddressInput, formatDate, formatDateTime, formatMoney, formatPhone, STOCK_PAYMENT_LABEL, STOCK_PRODUCTION_LABEL } from '@alta/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Bell, Boxes, CreditCard, ExternalLink, Package, ShieldAlert, Truck, User } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { AddressFields } from '@/components/address-fields';
import { Vial } from '@/components/brand';
import { ActionDialog, CustomerStatusBadge, EmptyState, ErrorState, formatAddress, KeyValue, LoadingState, OrderStatusBadge, PageHeader, Panel, QueryState, SoftBadge, SubmitButton } from '@/components/common';
import { type PanelNavItem, PanelLayout, WhatsappButton } from '@/components/layouts';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { type ChargeRow, useOrderDetail, useOrderInvalidate, useOrders } from '@/features/orders/api';
import { AddressPanel, FreightBreakdown, OrderHistory, OrderItemsTable, OrderTimeline } from '@/features/orders/parts';
import { useAuth } from '@/lib/auth';
import { api, must, rpc, supabase } from '@/lib/client';
import { useSettings, useShippingWhatsapp } from '@/lib/settings';
import type { Address, StockItem } from '@/lib/types';
import { cn } from '@/lib/utils';

function useNotifications() {
  const { customer } = useAuth();
  return useQuery({
    queryKey: ['notifications', customer?.id],
    enabled: customer?.status === 'approved',
    refetchInterval: 60_000,
    queryFn: async () =>
      must(await supabase.from('notifications').select('*').eq('customer_id', customer!.id).order('created_at', { ascending: false }).limit(100)) as {
        id: string;
        title: string;
        body: string;
        order_id: string | null;
        read_at: string | null;
        created_at: string;
      }[],
  });
}

function useActiveAddress() {
  const { customer } = useAuth();
  return useQuery({
    queryKey: ['address', customer?.id],
    enabled: Boolean(customer),
    queryFn: async () => must(await supabase.from('customer_addresses').select('*').eq('customer_id', customer!.id).eq('is_active', true).maybeSingle()) as Address | null,
  });
}

function usePendingAddressRequest() {
  const { customer } = useAuth();
  return useQuery({
    queryKey: ['address-request', customer?.id],
    enabled: Boolean(customer),
    queryFn: async () =>
      must(await supabase.from('address_change_requests').select('*').eq('customer_id', customer!.id).eq('status', 'pending').maybeSingle()) as { id: string; new_address: Address; created_at: string } | null,
  });
}

const STATUS_MESSAGE: Record<string, { title: string; body: string }> = {
  pending_email: { title: 'Confirme seu e-mail', body: 'Enviamos um link de confirmação para o seu e-mail. Depois de confirmar, seu cadastro segue para análise.' },
  pending_approval: { title: 'Cadastro em análise', body: 'Cadastro recebido. Seu acesso está aguardando aprovação da Alta Decants. Avisaremos por e-mail quando estiver liberado.' },
  correction_requested: { title: 'Precisamos de uma correção', body: 'Fale com o Setor de Envios para ajustar os dados do seu cadastro.' },
  rejected: { title: 'Cadastro não aprovado', body: 'Não foi possível aprovar seu cadastro. Fale com a Alta Decants para entender o motivo.' },
  blocked: { title: 'Conta bloqueada', body: 'Seu acesso está bloqueado. Fale com a Alta Decants para mais informações.' },
};

function AccountGate() {
  const { customer, signOut } = useAuth();
  const whatsapp = useShippingWhatsapp();
  const message = STATUS_MESSAGE[customer?.status ?? ''] ?? { title: 'Conta sem acesso ao portal', body: 'Este usuário não tem cadastro de cliente vinculado.' };
  return (
    <div className="flex min-h-svh items-center justify-center px-4">
      <div className="max-w-lg border bg-card p-8">
        <p className="eyebrow mb-3">Portal do cliente</p>
        <h1 className="display text-4xl">{message.title}</h1>
        <p className="mt-3 text-muted-foreground">{message.body}</p>
        {customer?.review_note && customer.status !== 'approved' && <p className="mt-3 border-l-2 border-primary pl-3 text-sm">{customer.review_note}</p>}
        <div className="mt-6 flex flex-wrap gap-2">
          <WhatsappButton href={whatsapp} />
          <Button variant="ghost" onClick={() => void signOut()}>
            Sair
          </Button>
        </div>
      </div>
    </div>
  );
}

export function PortalLayout() {
  const { customer, profile } = useAuth();
  const notifications = useNotifications();
  const whatsapp = useShippingWhatsapp();
  if (profile && profile.role !== 'customer') return <Navigate to={profile.role === 'admin' ? '/admin' : '/operacao'} replace />;
  if (customer?.status !== 'approved') return <AccountGate />;
  const unread = notifications.data?.filter((n) => !n.read_at).length ?? 0;
  const items: PanelNavItem[] = [
    { to: '/portal', end: true, label: 'Meu estoque', icon: Boxes },
    { to: '/portal/envios', label: 'Meus envios', icon: Truck },
    { to: '/portal/dados', label: 'Meus dados', icon: User },
    { to: '/portal/notificacoes', label: 'Notificações', icon: Bell, badge: unread },
  ];
  return <PanelLayout title="Portal do cliente" items={items} footer={<WhatsappButton href={whatsapp} label="Falar com Envios" className="w-full" />} />;
}

function useMyStock() {
  const { customer } = useAuth();
  return useQuery({
    queryKey: ['stock', 'mine', customer?.id],
    enabled: Boolean(customer),
    queryFn: async () => must(await supabase.from('v_stock_items').select('*').eq('customer_id', customer!.id).order('sale_date', { ascending: false, nullsFirst: false })) as StockItem[],
  });
}

function itemNote(item: StockItem): string | null {
  if (item.is_reserved) return item.reserved_order_number ? `Reservado no pedido ${item.reserved_order_number}` : 'Reservado';
  if (item.payment_status !== 'paid') return `Pagamento ${STOCK_PAYMENT_LABEL[item.payment_status]?.toLowerCase()}`;
  if (item.production_status !== 'stock') return STOCK_PRODUCTION_LABEL[item.production_status] ?? null;
  return null;
}

export function StockPage() {
  const query = useMyStock();
  const navigate = useNavigate();
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const all = query.data ?? [];
  const selectable = useMemo(() => all.filter((i) => i.selectable), [all]);
  const unavailable = useMemo(() => all.filter((i) => !i.selectable && !['shipped', 'delivered'].includes(i.production_status)), [all]);
  const total = selectable.filter((i) => selected.has(i.id)).reduce((sum, i) => sum + i.amount_paid_cents, 0);
  const balance = selectable.filter((i) => !selected.has(i.id)).reduce((sum, i) => sum + i.amount_paid_cents, 0);

  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className={cn(selected.size > 0 && 'pb-28')}>
      <PageHeader
        title="Meu estoque"
        description="Selecione os decants que deseja receber. O que você não selecionar continua guardado no seu saldo."
        actions={
          selectable.length > 0 && (
            <Button variant="outline" size="sm" onClick={() => setSelected(selected.size === selectable.length ? new Set() : new Set(selectable.map((i) => i.id)))}>
              {selected.size === selectable.length ? 'Limpar seleção' : 'Selecionar todos'}
            </Button>
          )
        }
      />
      <QueryState query={query} empty={<EmptyState title="Seu estoque ainda está vazio" description="Quando suas compras forem registradas, elas aparecem aqui. Em caso de dúvida, fale com o Setor de Envios." />}>
        {() => (
          <div className="space-y-10">
            {selectable.length === 0 ? (
              <EmptyState title="Nenhum item disponível para envio agora" description="Itens pagos e prontos em estoque ficam disponíveis para seleção." />
            ) : (
              <ul className="divide-y border-y">
                {selectable.map((item) => (
                  <li key={item.id}>
                    <label className={cn('flex cursor-pointer items-center gap-4 px-2 py-4 transition-colors hover:bg-card', selected.has(item.id) && 'bg-accent')}>
                      <Checkbox checked={selected.has(item.id)} onCheckedChange={() => toggle(item.id)} aria-label={`Selecionar ${item.product_name}`} />
                      <Vial ml={item.volume_ml ?? 5} className="shrink-0" />
                      <span className="min-w-0 flex-1">
                        <span className="display block truncate text-xl">{item.product_name}</span>
                        <span className="block text-xs text-muted-foreground">
                          {[item.brand_name, item.volume_ml ? `${item.volume_ml} ml` : null, `Qtd. ${item.quantity}`].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                      <span className="tabular text-sm">{formatMoney(item.amount_paid_cents)}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}

            {unavailable.length > 0 && (
              <section>
                <h2 className="eyebrow mb-3">Ainda não disponíveis para envio</h2>
                <ul className="divide-y border-y opacity-80">
                  {unavailable.map((item) => (
                    <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 px-2 py-3 text-sm">
                      <span>
                        {item.product_name}
                        {item.volume_ml ? <span className="text-muted-foreground"> · {item.volume_ml} ml</span> : null}
                      </span>
                      <SoftBadge>{itemNote(item)}</SoftBadge>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </QueryState>

      {selected.size > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t bg-popover/95 backdrop-blur lg:left-60">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4 md:px-8">
            <div className="text-sm">
              <p>
                {selected.size} {selected.size === 1 ? 'item selecionado' : 'itens selecionados'} · <span className="tabular text-primary">{formatMoney(total)}</span>
              </p>
              <p className="tabular text-xs text-muted-foreground">Fica no saldo: {formatMoney(balance)}</p>
            </div>
            <Button size="lg" onClick={() => navigate('/portal/solicitar', { state: { items: [...selected] } })}>
              Solicitar envio <ArrowRight className="size-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function RequestShipmentPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const settings = useSettings();
  const stock = useMyStock();
  const address = useActiveAddress();
  const pendingAddress = usePendingAddressRequest();
  const invalidate = useOrderInvalidate();
  const ids: string[] = (location.state as { items?: string[] } | null)?.items ?? [];
  const idempotencyKey = useRef(crypto.randomUUID());
  const [addressConfirmed, setAddressConfirmed] = useState(false);
  const [coverageAccepted, setCoverageAccepted] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!ids.length) return <Navigate to="/portal" replace />;
  if (stock.isLoading || address.isLoading || pendingAddress.isLoading) return <LoadingState />;
  if (stock.isError) return <ErrorState message={(stock.error as Error).message} onRetry={() => stock.refetch()} />;

  const items = (stock.data ?? []).filter((i) => ids.includes(i.id) && i.selectable);
  const total = items.reduce((sum, i) => sum + i.amount_paid_cents, 0);
  const limit = settings.number('coverage.limit_cents', 100000);
  const exceeded = total > limit;
  const canSubmit = addressConfirmed && (!exceeded || coverageAccepted) && !pendingAddress.data && items.length > 0;

  async function submit() {
    setPending(true);
    setError(null);
    try {
      const order = await rpc<{ id: string; number: string }>('request_shipment', {
        p_stock_item_ids: items.map((i) => i.id),
        p_address_confirmed: addressConfirmed,
        p_coverage_accepted: coverageAccepted,
        p_idempotency_key: idempotencyKey.current,
      });
      await invalidate();
      toast.success(`Solicitação ${order.number} recebida. Aguardando separação.`);
      navigate(`/portal/envios/${order.id}`, { replace: true });
    } catch (e) {
      setError((e as Error).message);
      await stock.refetch();
    } finally {
      setPending(false);
    }
  }

  return (
    <div>
      <PageHeader title="Solicitar envio" description="Confira os itens e o endereço. A etapa seguinte é com a nossa equipe." />
      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <div className="space-y-6">
          <Panel title="Itens selecionados">
            {items.length ? (
              <OrderItemsTable items={items.map((i) => ({ ...i, stock_item_id: i.id }))} total={total} />
            ) : (
              <p className="text-sm text-muted-foreground">Os itens selecionados não estão mais disponíveis.</p>
            )}
          </Panel>

          {exceeded && (
            <section className="border border-warning/60 bg-warning/5 p-5">
              <div className="flex items-start gap-3">
                <ShieldAlert className="mt-0.5 size-5 shrink-0 text-warning" />
                <div>
                  <h2 className="font-medium text-warning">Esta remessa ultrapassa o limite de cobertura por caixa</h2>
                  <p className="mt-2 text-sm">{settings.text('coverage.text')}</p>
                  <label className="mt-4 flex items-start gap-3 text-sm">
                    <Checkbox checked={coverageAccepted} onCheckedChange={(c) => setCoverageAccepted(c === true)} className="mt-0.5" />
                    <span>Li o aviso e desejo enviar estes produtos em uma única caixa.</span>
                  </label>
                  <Button asChild variant="link" className="mt-1 h-auto px-0 text-sm">
                    <Link to="/portal">Prefiro dividir em mais de uma remessa</Link>
                  </Button>
                </div>
              </div>
            </section>
          )}
        </div>

        <div className="space-y-6">
          <Panel title="Endereço de entrega">
            {address.data ? (
              <>
                <p className="text-sm">{address.data.recipient_name}</p>
                <p className="mt-1 text-sm text-muted-foreground">{formatAddress(address.data)}</p>
              </>
            ) : (
              <p className="text-sm text-destructive">Nenhum endereço ativo. Solicite o cadastro em Meus dados.</p>
            )}
            {pendingAddress.data ? (
              <p className="mt-3 border border-warning/50 p-2 text-sm text-warning">Há uma alteração de endereço em análise. Aguarde a aprovação para solicitar o envio.</p>
            ) : (
              <>
                <label className="mt-4 flex items-start gap-3 text-sm">
                  <Checkbox checked={addressConfirmed} onCheckedChange={(c) => setAddressConfirmed(c === true)} className="mt-0.5" disabled={!address.data} />
                  <span>Confirmo que este é o endereço correto para este envio.</span>
                </label>
                <AddressChangeDialog current={address.data} trigger={<Button variant="link" className="mt-2 h-auto px-0 text-sm">O endereço está desatualizado</Button>} />
              </>
            )}
          </Panel>

          <Panel title="Resumo">
            <dl>
              <KeyValue label="Valor dos produtos">
                <span className="tabular">{formatMoney(total)}</span>
              </KeyValue>
              <KeyValue label="Frete">Após a embalagem</KeyValue>
            </dl>
            <p className="mt-3 text-xs text-muted-foreground">
              Você recebe a cotação por e-mail e tem {settings.number('payment.window_hours', 48)} horas para pagar sua parte. A Alta Decants custeia {settings.number('freight.subsidy_pct', 30)}% do frete.
            </p>
            {error && (
              <p className="mt-3 text-sm text-destructive" role="alert">
                {error}
              </p>
            )}
            <SubmitButton pending={pending} disabled={!canSubmit} size="lg" className="mt-4 w-full" onClick={submit}>
              Solicitar envio
            </SubmitButton>
          </Panel>
        </div>
      </div>
    </div>
  );
}

function AddressChangeDialog({ current, trigger }: { current: Address | null | undefined; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const client = useQueryClient();
  const invalidate = useOrderInvalidate();
  const form = useForm<AddressInput>({
    resolver: zodResolver(addressSchema),
    defaultValues: {
      recipient_name: current?.recipient_name ?? '',
      cep: current?.cep ?? '',
      street: current?.street ?? '',
      number: current?.number ?? '',
      complement: current?.complement ?? '',
      neighborhood: current?.neighborhood ?? '',
      city: current?.city ?? '',
      state: current?.state ?? '',
    },
  });
  const [error, setError] = useState<string | null>(null);

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      await rpc('request_address_change', { p_address: addressSchema.parse(values) });
      await client.invalidateQueries({ queryKey: ['address-request'] });
      await invalidate();
      setOpen(false);
      toast.success('Solicitação enviada para aprovação.');
    } catch (e) {
      setError((e as Error).message);
    }
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="display text-2xl">Solicitar alteração de endereço</DialogTitle>
          <DialogDescription>A alteração passa por aprovação. Enquanto isso, envios em andamento ficam retidos e novas solicitações aguardam a decisão.</DialogDescription>
        </DialogHeader>
        <FormProvider {...form}>
          <form onSubmit={onSubmit} className="space-y-4" noValidate>
            <AddressFields prefix="" withRecipient />
            {error && <p className="text-sm text-destructive">{error}</p>}
            <SubmitButton type="submit" pending={form.formState.isSubmitting} className="w-full">
              Enviar para aprovação
            </SubmitButton>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}

export function MyOrdersPage() {
  const { customer } = useAuth();
  const query = useOrders({ customerId: customer?.id });
  return (
    <div>
      <PageHeader title="Meus envios" description="Pedidos solicitados pelo portal, com status, valores e rastreio." />
      <QueryState
        query={query}
        empty={
          <EmptyState
            title="Você ainda não solicitou envios"
            description="Selecione os decants no seu estoque para fazer a primeira solicitação."
            action={
              <Button asChild size="sm" variant="outline">
                <Link to="/portal">Ver meu estoque</Link>
              </Button>
            }
          />
        }
      >
        {(orders) => (
          <ul className="divide-y border-y">
            {orders.map((order) => (
              <li key={order.id}>
                <Link to={`/portal/envios/${order.id}`} className="flex flex-wrap items-center justify-between gap-3 px-2 py-4 transition-colors hover:bg-card">
                  <span>
                    <span className="tabular block text-primary">{order.number}</span>
                    <span className="text-xs text-muted-foreground">
                      {formatDate(order.requested_at)} · {order.items_count} {order.items_count === 1 ? 'item' : 'itens'} · {formatMoney(order.items_total_cents)}
                    </span>
                  </span>
                  <span className="flex items-center gap-3">
                    {order.status === 'awaiting_payment' && <span className="tabular text-sm text-warning">{formatMoney(order.customer_share_cents)}</span>}
                    <OrderStatusBadge status={order.status} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </div>
  );
}

function PaymentCard({ orderId, charges, status }: { orderId: string; charges: ChargeRow[]; status: string }) {
  const settings = useSettings();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const paid = charges.find((c) => c.status === 'paid');

  async function pay() {
    setPending(true);
    setError(null);
    try {
      const { checkout_url: url } = await api<{ checkout_url: string }>(`/api/orders/${orderId}/checkout`, { method: 'POST' });
      window.location.assign(url);
    } catch (e) {
      setError((e as Error).message);
      setPending(false);
    }
  }

  return (
    <>
      {status === 'awaiting_payment' && (
        <div className="mt-4">
          <p className="mb-3 text-xs text-muted-foreground">{settings.text('payment.card_fee_notice')}</p>
          <SubmitButton pending={pending} size="lg" className="w-full" onClick={pay}>
            <CreditCard className="size-4" /> Pagar com Pix ou cartão
          </SubmitButton>
          {error && (
            <p className="mt-2 text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
      {status === 'payment_review' && <p className="mt-4 border border-warning/50 p-3 text-sm text-warning">Seu pagamento está em análise pela nossa equipe. Você será avisado sobre a decisão.</p>}
      {paid?.receipt_url && (
        <a href={paid.receipt_url} target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-1 text-sm text-primary hover:underline">
          Ver comprovante <ExternalLink className="size-3.5" />
        </a>
      )}
      {paid && paid.fee_cents > 0 && <p className="tabular mt-2 text-xs text-muted-foreground">Taxa de parcelamento: {formatMoney(paid.fee_cents)}</p>}
    </>
  );
}

export function OrderDetailPage() {
  const { id = '' } = useParams();
  const query = useOrderDetail(id);
  const invalidate = useOrderInvalidate();
  const [params, setParams] = useSearchParams();
  const number = query.data?.order.number;
  const whatsapp = useShippingWhatsapp(number);
  const returned = useRef(false);

  // Retorno do checkout: o backend confere o pagamento no provedor antes de qualquer baixa.
  useEffect(() => {
    if (params.get('pagamento') !== 'retorno' || returned.current) return;
    returned.current = true;
    const orderNsu = params.get('order_nsu');
    const transactionNsu = params.get('transaction_nsu');
    const slug = params.get('slug');
    if (orderNsu && transactionNsu && slug) {
      api<{ outcome: string }>(`/api/orders/${id}/payment-return`, {
        body: { order_nsu: orderNsu, transaction_nsu: transactionNsu, slug, receipt_url: params.get('receipt_url') ?? undefined },
      })
        .then(({ outcome }) => {
          if (outcome === 'paid' || outcome === 'already_paid') toast.success('Pagamento confirmado.');
          else if (outcome.startsWith('review')) toast.info('Seu pagamento está em análise pela nossa equipe.');
          else toast.info('Ainda estamos aguardando a confirmação do pagamento.');
        })
        .catch(() => toast.info('Ainda estamos aguardando a confirmação do pagamento.'))
        .finally(() => void invalidate(id));
    }
    setParams({}, { replace: true });
  }, [id, params, setParams, invalidate]);

  if (query.isLoading) return <LoadingState />;
  if (query.isError) return <ErrorState message={(query.error as Error).message} onRetry={() => query.refetch()} />;
  if (!query.data) return <EmptyState title="Pedido não encontrado" />;

  const { order, items, events, cancellations, charges } = query.data;
  const canCancel = !['posted', 'delivered', 'cancelled'].includes(order.status) && !order.has_pending_cancellation;

  return (
    <div>
      <PageHeader
        eyebrow="Pedido"
        title={order.number}
        description={<OrderStatusBadge status={order.status} />}
        actions={
          <>
            <WhatsappButton href={whatsapp} label="Falar sobre este pedido" />
            {canCancel && (
              <ActionDialog
                trigger={<Button variant="ghost">Solicitar cancelamento</Button>}
                title="Solicitar cancelamento"
                description="A solicitação passa por aprovação. Os itens seguem reservados até a decisão."
                fields={[{ name: 'reason', label: 'Motivo', type: 'textarea', required: true }]}
                submitLabel="Enviar solicitação"
                successMessage="Solicitação de cancelamento enviada."
                onSubmit={async ({ reason }) => {
                  await rpc('request_cancellation', { p_order: order.id, p_reason: reason });
                  await invalidate(order.id);
                }}
              />
            )}
          </>
        }
      />

      {order.status === 'cancelled' && (
        <p className="mb-6 border border-destructive/40 p-3 text-sm">
          Pedido cancelado em {formatDateTime(order.cancelled_at)}.{order.cancel_reason ? ` Motivo: ${order.cancel_reason}.` : ''}
        </p>
      )}
      {order.has_pending_cancellation && <p className="mb-6 border border-warning/50 p-3 text-sm text-warning">Sua solicitação de cancelamento está em análise.</p>}
      {cancellations[0]?.status === 'rejected' && !order.has_pending_cancellation && (
        <p className="mb-6 border p-3 text-sm text-muted-foreground">Cancelamento recusado{cancellations[0].review_note ? `: ${cancellations[0].review_note}` : '.'}</p>
      )}

      <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
        <div className="space-y-6">
          <Panel title="Frete">
            <FreightBreakdown order={order} />
            <PaymentCard orderId={order.id} charges={charges} status={order.status} />
          </Panel>

          {order.tracking_code && (
            <Panel title="Rastreamento">
              <p className="tabular text-lg text-gold-light">{order.tracking_code}</p>
              {order.tracking_url && (
                <Button asChild variant="outline" size="sm" className="mt-3">
                  <a href={order.tracking_url} target="_blank" rel="noreferrer">
                    <Package className="size-4" /> Rastrear pedido
                  </a>
                </Button>
              )}
            </Panel>
          )}

          <Panel title="Produtos">
            <OrderItemsTable items={items} total={order.items_total_cents} />
            {order.coverage_exceeded && <p className="mt-3 text-xs text-muted-foreground">Aviso de cobertura aceito em {formatDateTime(order.coverage_accepted_at)} (versão {order.coverage_text_version}).</p>}
          </Panel>

          <AddressPanel order={order} />
          <Panel title="Histórico">
            <OrderHistory events={events} />
          </Panel>
        </div>
        <aside>
          <Panel title="Acompanhamento" className="lg:sticky lg:top-6">
            <OrderTimeline order={order} />
          </Panel>
        </aside>
      </div>
    </div>
  );
}

export function MyDataPage() {
  const { customer } = useAuth();
  const address = useActiveAddress();
  const pending = usePendingAddressRequest();
  if (!customer) return null;
  return (
    <div>
      <PageHeader title="Meus dados" description="Seus dados cadastrais e o endereço usado nos envios." />
      <div className="grid gap-6 md:grid-cols-2">
        <Panel title="Cadastro">
          <dl>
            <KeyValue label="Nome">{customer.full_name}</KeyValue>
            <KeyValue label="CPF">
              <span className="tabular">{customer.cpf_masked}</span>
            </KeyValue>
            <KeyValue label="E-mail">{customer.email}</KeyValue>
            <KeyValue label="WhatsApp">{formatPhone(customer.phone ?? '')}</KeyValue>
            <KeyValue label="Situação">
              <CustomerStatusBadge status={customer.status} />
            </KeyValue>
          </dl>
          <p className="mt-3 text-xs text-muted-foreground">Para corrigir nome, CPF, e-mail ou WhatsApp, fale com o Setor de Envios.</p>
        </Panel>
        <Panel title="Endereço ativo">
          {address.isLoading ? (
            <LoadingState rows={1} />
          ) : address.data ? (
            <>
              <p className="text-sm">{address.data.recipient_name}</p>
              <p className="mt-1 text-sm text-muted-foreground">{formatAddress(address.data)}</p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Nenhum endereço ativo.</p>
          )}
          {pending.data ? (
            <div className="mt-4 border border-warning/50 p-3 text-sm">
              <p className="text-warning">Alteração em análise desde {formatDate(pending.data.created_at)}</p>
              <p className="mt-1 text-muted-foreground">{formatAddress(pending.data.new_address)}</p>
            </div>
          ) : (
            !address.isLoading && (
              <AddressChangeDialog current={address.data} trigger={<Button variant="outline" size="sm" className="mt-4">Solicitar alteração de endereço</Button>} />
            )
          )}
        </Panel>
      </div>
    </div>
  );
}

export function NotificationsPage() {
  const query = useNotifications();
  const client = useQueryClient();

  async function markAll() {
    await rpc('mark_notifications_read', { p_ids: null });
    await client.invalidateQueries({ queryKey: ['notifications'] });
  }

  const hasUnread = query.data?.some((n) => !n.read_at);
  return (
    <div>
      <PageHeader
        title="Notificações"
        actions={
          hasUnread && (
            <Button variant="outline" size="sm" onClick={markAll}>
              Marcar todas como lidas
            </Button>
          )
        }
      />
      <QueryState query={query} empty={<EmptyState title="Nenhuma notificação" description="Avisos sobre seus pedidos aparecem aqui." />}>
        {(items) => (
          <ul className="divide-y border-y">
            {items.map((n) => (
              <li key={n.id} className={cn('px-2 py-4', !n.read_at && 'border-l-2 border-l-primary bg-card pl-3')}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-medium">{n.title}</p>
                  <span className="tabular text-xs text-muted-foreground">{formatDateTime(n.created_at)}</span>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">{n.body}</p>
                {n.order_id && (
                  <Link to={`/portal/envios/${n.order_id}`} className="mt-1 inline-block text-sm text-primary hover:underline">
                    Ver pedido
                  </Link>
                )}
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </div>
  );
}
