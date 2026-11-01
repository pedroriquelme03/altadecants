import { CHARGE_STATUS_LABEL, formatDate, formatDateTime, formatMoney, ORDER_STATUS_LABEL, ORDER_STATUSES, parseMoneyToCents, PAYMENT_REVIEW_REASON_LABEL, STOCK_PAYMENT_LABEL, STOCK_PRODUCTION_LABEL } from '@alta/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, History, Pencil, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ActionDialog, EmptyState, Field, formatAddress, NativeSelect, PageHeader, Panel, QueryState, SoftBadge, StatCard, SubmitButton, TextField } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { useOverview } from '@/features/admin/overview';
import { must, rpc, supabase } from '@/lib/client';
import type { Address, Customer, StockItem } from '@/lib/types';


export function OverviewPage() {
  const query = useOverview();
  return (
    <div>
      <PageHeader title="Visão geral" description="O que precisa de atenção agora e como a operação está andando." />
      <QueryState query={query} rows={6} isEmpty={() => false}>
        {(data) => {
          const late = data.prep_overdue + data.post_overdue;
          const exceptions = data.address_requests_pending + data.cancellations_pending + data.payment_reviews_open;
          return (
            <div className="space-y-8">
              <section className="grid gap-px bg-border sm:grid-cols-2 lg:grid-cols-4">
                {[
                  { to: '/admin/clientes?status=pending_approval', label: 'Cadastros pendentes', value: data.customers_pending, tone: data.customers_pending ? 'warn' : undefined },
                  { to: '/admin/excecoes', label: 'Exceções para decidir', value: exceptions, tone: exceptions ? 'warn' : undefined },
                  { to: '/admin/pedidos?atrasados=1', label: 'Solicitações atrasadas', value: late, tone: late ? 'bad' : undefined },
                  { to: '/admin/notificacoes', label: 'E-mails com falha', value: data.emails_failed, tone: data.emails_failed ? 'bad' : undefined },
                ].map((item) => (
                  <Link key={item.label} to={item.to} className="block bg-background transition-colors hover:bg-card">
                    <StatCard label={item.label} value={item.value} tone={item.tone as 'warn' | 'bad' | undefined} />
                  </Link>
                ))}
              </section>

              <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <StatCard label="Clientes com acesso" value={data.customers_total} hint={`${data.customers_imported_unlinked} importados sem conta`} />
                <StatCard label="Cobranças pendentes" value={formatMoney(data.charges_pending_cents)} hint={`${data.charges_pending_count} pedidos`} />
                <StatCard label="Pagamentos confirmados" value={formatMoney(data.payments_confirmed_cents)} hint={`${data.payments_confirmed_count} pagamentos`} />
                <StatCard label="Fretes subsidiados" value={formatMoney(data.subsidy_cents)} hint="Parte paga pela Alta Decants" />
              </section>

              <Panel title="Envios por status">
                <ul className="grid gap-x-8 sm:grid-cols-2">
                  {ORDER_STATUSES.map((status) => (
                    <li key={status}>
                      <Link to={`/admin/pedidos?status=${status}`} className="flex justify-between border-b py-2.5 text-sm hover:text-gold-light">
                        <span>{ORDER_STATUS_LABEL[status]}</span>
                        <span className="tabular">{data.orders_by_status[status] ?? 0}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </Panel>
            </div>
          );
        }}
      </QueryState>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Estoque
// ---------------------------------------------------------------------------
function StockEditDialog({ item, customers, open, onOpenChange, onSaved }: { item: StockItem | null; customers: Customer[]; open: boolean; onOpenChange: (open: boolean) => void; onSaved: () => Promise<unknown> }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const d = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    try {
      await rpc('admin_save_stock_item', {
        p_item: item?.id ?? null,
        p_reason: d.get('reason'),
        p_data: {
          customer_id: item?.customer_id ?? d.get('customer_id'),
          product_name: d.get('product_name'),
          brand_name: d.get('brand_name'),
          volume_ml: d.get('volume_ml') || null,
          quantity: Number(d.get('quantity')) || 1,
          amount_paid_cents: parseMoneyToCents(String(d.get('amount'))) ?? 0,
          payment_status: d.get('payment_status'),
          production_status: d.get('production_status'),
          sale_date: d.get('sale_date') || null,
          notes: d.get('notes') || null,
        },
      });
      await onSaved();
      onOpenChange(false);
      toast.success('Item salvo. A alteração ficou registrada no histórico.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="display text-2xl">{item ? 'Editar item' : 'Adicionar item'}</DialogTitle>
        </DialogHeader>
        <form key={item?.id ?? 'new'} onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
          {!item && (
            <Field label="Cliente" id="customer_id" className="sm:col-span-2">
              <NativeSelect id="customer_id" name="customer_id" required>
                <option value="">Selecione</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.full_name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          )}
          <TextField name="product_name" label="Perfume" required defaultValue={item?.product_name} className="sm:col-span-2" />
          <TextField name="brand_name" label="Marca" defaultValue={item?.brand_name ?? ''} />
          <TextField name="volume_ml" label="Volume (ml)" type="number" step="0.1" min={0} defaultValue={item?.volume_ml ?? ''} />
          <TextField name="quantity" label="Quantidade" type="number" min={1} defaultValue={item?.quantity ?? 1} />
          <TextField name="amount" label="Valor pago (R$)" inputMode="decimal" required defaultValue={item ? (item.amount_paid_cents / 100).toFixed(2).replace('.', ',') : ''} />
          <Field label="Pagamento" id="payment_status">
            <NativeSelect id="payment_status" name="payment_status" defaultValue={item?.payment_status ?? 'paid'}>
              {Object.entries(STOCK_PAYMENT_LABEL).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Produção" id="production_status">
            <NativeSelect id="production_status" name="production_status" defaultValue={item?.production_status ?? 'stock'}>
              {Object.entries(STOCK_PRODUCTION_LABEL).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <TextField name="sale_date" label="Data da venda" type="date" defaultValue={item?.sale_date ?? ''} />
          <Field label="Observações" id="notes" className="sm:col-span-2">
            <Textarea id="notes" name="notes" defaultValue={item?.notes ?? ''} />
          </Field>
          <Field label="Motivo da alteração" id="reason" className="sm:col-span-2" hint="Obrigatório: fica no histórico de movimentações.">
            <Input id="reason" name="reason" required />
          </Field>
          {error && <p className="text-sm text-destructive sm:col-span-2">{error}</p>}
          <DialogFooter className="sm:col-span-2">
            <SubmitButton type="submit" pending={pending}>
              Salvar item
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const MOVEMENT_LABEL: Record<string, string> = {
  import_created: 'Criado por importação',
  import_updated: 'Atualizado por importação',
  admin_created: 'Criado pela administração',
  admin_updated: 'Editado pela administração',
  reserved: 'Reservado',
  released: 'Reserva liberada',
  retained: 'Reserva retida',
  shipped: 'Enviado',
  delivered: 'Entregue',
  merged: 'Vinculado à conta do cliente',
};

function MovementsDialog({ item, onClose, onChanged }: { item: StockItem | null; onClose: () => void; onChanged: () => Promise<unknown> }) {
  const query = useQuery({
    queryKey: ['movements', item?.id],
    enabled: Boolean(item),
    queryFn: async () => {
      const [movements, reservations] = await Promise.all([
        supabase.from('stock_movements').select('*').eq('stock_item_id', item!.id).order('created_at', { ascending: false }),
        supabase.from('reservations').select('*, order:orders(number, status)').eq('stock_item_id', item!.id).order('created_at', { ascending: false }),
      ]);
      return {
        movements: must(movements) as { id: number; type: string; actor_role: string; reason: string | null; created_at: string }[],
        reservations: must(reservations) as { id: string; status: string; created_at: string; order: { number: string; status: string } }[],
      };
    },
  });
  const client = useQueryClient();
  const retained = query.data?.reservations.find((r) => r.status === 'active' && r.order.status === 'cancelled');
  return (
    <Dialog open={Boolean(item)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="display text-2xl">Histórico — {item?.product_name}</DialogTitle>
        </DialogHeader>
        <QueryState query={query} rows={3} isEmpty={() => false}>
          {({ movements, reservations }) => (
            <div className="space-y-5">
              {retained && (
                <div className="border border-warning/50 p-3 text-sm">
                  <p className="text-warning">Item retido pelo pedido cancelado {retained.order.number}.</p>
                  <ActionDialog
                    trigger={<Button size="sm" variant="outline" className="mt-2">Liberar para o estoque</Button>}
                    title="Liberar reserva"
                    fields={[{ name: 'reason', label: 'Motivo', required: true }]}
                    submitLabel="Liberar reserva"
                    successMessage="Reserva liberada."
                    onSubmit={async ({ reason }) => {
                      await rpc('admin_release_reservation', { p_reservation: retained.id, p_reason: reason });
                      await client.invalidateQueries({ queryKey: ['movements', item?.id] });
                      await onChanged();
                    }}
                  />
                </div>
              )}
              {reservations.length > 0 && (
                <div>
                  <h3 className="eyebrow mb-2">Reservas</h3>
                  <ul className="space-y-1 text-sm">
                    {reservations.map((r) => (
                      <li key={r.id} className="flex justify-between gap-3">
                        <span className="tabular">{r.order.number}</span>
                        <span className="text-muted-foreground">{r.status === 'active' ? 'Ativa' : r.status === 'released' ? 'Liberada' : 'Concluída'}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div>
                <h3 className="eyebrow mb-2">Movimentações</h3>
                {movements.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Sem movimentações.</p>
                ) : (
                  <ul className="space-y-3 text-sm">
                    {movements.map((m) => (
                      <li key={m.id} className="border-b pb-2 last:border-b-0">
                        <span className="block">{MOVEMENT_LABEL[m.type] ?? m.type}</span>
                        {m.reason && <span className="block text-xs text-muted-foreground">{m.reason}</span>}
                        <span className="tabular block text-xs text-muted-foreground">{formatDateTime(m.created_at)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </QueryState>
      </DialogContent>
    </Dialog>
  );
}

export function StockAdminPage() {
  const [params, setParams] = useSearchParams();
  const search = params.get('busca') ?? '';
  const production = params.get('producao') ?? '';
  const payment = params.get('pagamento') ?? '';
  const reservedOnly = params.get('reservados') === '1';
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ['stock', 'all'],
    queryFn: async () => must(await supabase.from('v_stock_items').select('*').order('created_at', { ascending: false }).limit(5000)) as StockItem[],
  });
  const customers = useQuery({
    queryKey: ['customers', 'options'],
    queryFn: async () => must(await supabase.from('customers').select('id, full_name').neq('status', 'merged').order('full_name')) as Customer[],
  });
  const [editing, setEditing] = useState<StockItem | null | 'new'>(null);
  const [history, setHistory] = useState<StockItem | null>(null);

  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (query.data ?? [])
      .filter((i) => !term || i.product_name.toLowerCase().includes(term) || i.customer_name?.toLowerCase().includes(term) || i.brand_name?.toLowerCase().includes(term))
      .filter((i) => !production || i.production_status === production)
      .filter((i) => !payment || i.payment_status === payment)
      .filter((i) => !reservedOnly || i.is_reserved);
  }, [query.data, search, production, payment, reservedOnly]);

  const refresh = () => client.invalidateQueries({ queryKey: ['stock'] });

  return (
    <div>
      <PageHeader
        title="Estoque"
        description="Produtos de cada cliente, com status, reservas e histórico de movimentações."
        actions={
          <Button onClick={() => setEditing('new')}>
            <Plus className="size-4" /> Adicionar item
          </Button>
        }
      />
      <div className="mb-6 grid gap-3 sm:grid-cols-[2fr_1fr_1fr_auto]">
        <Input value={search} onChange={(e) => set('busca', e.target.value)} placeholder="Buscar por perfume, marca ou cliente" aria-label="Buscar no estoque" />
        <NativeSelect value={production} onChange={(e) => set('producao', e.target.value)} aria-label="Filtrar por produção">
          <option value="">Toda produção</option>
          {Object.entries(STOCK_PRODUCTION_LABEL).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect value={payment} onChange={(e) => set('pagamento', e.target.value)} aria-label="Filtrar por pagamento">
          <option value="">Todo pagamento</option>
          {Object.entries(STOCK_PAYMENT_LABEL).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </NativeSelect>
        <Button variant={reservedOnly ? 'default' : 'outline'} onClick={() => set('reservados', reservedOnly ? '' : '1')}>
          Reservados
        </Button>
      </div>
      <QueryState
        query={query}
        isEmpty={() => rows.length === 0}
        empty={
          <EmptyState
            title="Nenhum item encontrado"
            description="Importe a planilha de vendas para trazer o estoque dos clientes."
            action={
              <Button asChild variant="outline" size="sm">
                <Link to="/admin/importar">Importar planilha</Link>
              </Button>
            }
          />
        }
      >
        {() => (
          <div className="overflow-x-auto border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Perfume</TableHead>
                  <TableHead>Cliente</TableHead>
                  <TableHead>Pagamento</TableHead>
                  <TableHead>Produção</TableHead>
                  <TableHead>Reserva</TableHead>
                  <TableHead className="text-right">Valor</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell>
                      {item.product_name}
                      <span className="block text-xs text-muted-foreground">{[item.brand_name, item.volume_ml ? `${item.volume_ml} ml` : null, `Qtd. ${item.quantity}`].filter(Boolean).join(' · ')}</span>
                    </TableCell>
                    <TableCell>
                      <Link to={`/admin/clientes/${item.customer_id}`} className="hover:text-gold-light">
                        {item.customer_name}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <SoftBadge tone={item.payment_status === 'paid' ? 'ok' : 'warn'}>{STOCK_PAYMENT_LABEL[item.payment_status]}</SoftBadge>
                    </TableCell>
                    <TableCell>{STOCK_PRODUCTION_LABEL[item.production_status]}</TableCell>
                    <TableCell>
                      {item.reserved_order_id ? (
                        <Link to={`/admin/pedidos/${item.reserved_order_id}`} className="tabular text-xs text-primary hover:underline">
                          {item.reserved_order_number}
                        </Link>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="tabular text-right">{formatMoney(item.amount_paid_cents)}</TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      <Button variant="ghost" size="icon" aria-label="Ver histórico" onClick={() => setHistory(item)}>
                        <History className="size-4" />
                      </Button>
                      <Button variant="ghost" size="icon" aria-label="Editar item" disabled={item.is_reserved} onClick={() => setEditing(item)}>
                        <Pencil className="size-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </QueryState>
      <StockEditDialog item={editing === 'new' ? null : editing} customers={customers.data ?? []} open={editing !== null} onOpenChange={(o) => !o && setEditing(null)} onSaved={refresh} />
      <MovementsDialog item={history} onClose={() => setHistory(null)} onChanged={refresh} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Exceções
// ---------------------------------------------------------------------------
export function ExceptionsPage() {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ['exceptions'],
    queryFn: async () => {
      const [addresses, cancellations, reviews, refunds] = await Promise.all([
        supabase.from('address_change_requests').select('*, customer:customers(id, full_name)').eq('status', 'pending').order('created_at'),
        supabase.from('cancellation_requests').select('*, order:orders(id, number, status)').eq('status', 'pending').order('created_at'),
        supabase.from('payment_reviews').select('*, order:orders(id, number, status), charge:charges(amount_cents, paid_amount_cents, transaction_nsu, capture_method)').eq('status', 'open').order('created_at'),
        supabase.from('charges').select('*, order:orders(id, number)').eq('status', 'refund_pending').order('created_at'),
      ]);
      return {
        addresses: must(addresses) as { id: string; new_address: Address; reason: string | null; created_at: string; customer: { id: string; full_name: string } }[],
        cancellations: must(cancellations) as { id: string; reason: string; created_at: string; order: { id: string; number: string; status: keyof typeof ORDER_STATUS_LABEL } }[],
        reviews: must(reviews) as { id: string; reason: string; note: string | null; refund_required: boolean; created_at: string; order: { id: string; number: string; status: keyof typeof ORDER_STATUS_LABEL }; charge: { amount_cents: number; paid_amount_cents: number | null; transaction_nsu: string | null; capture_method: string | null } | null }[],
        refunds: must(refunds) as { id: string; amount_cents: number; paid_amount_cents: number | null; order: { id: string; number: string } }[],
      };
    },
  });
  const refresh = () => Promise.all([client.invalidateQueries({ queryKey: ['exceptions'] }), client.invalidateQueries({ queryKey: ['orders'] }), client.invalidateQueries({ queryKey: ['overview'] })]);

  return (
    <div>
      <PageHeader title="Exceções" description="Decisões que dependem da administração: endereços, cancelamentos e pagamentos em análise." />
      <QueryState query={query} rows={4} isEmpty={(d) => !d.addresses.length && !d.cancellations.length && !d.reviews.length && !d.refunds.length} empty={<EmptyState title="Nada pendente" description="Quando houver uma decisão a tomar, ela aparece aqui." />}>
        {(data) => (
          <div className="space-y-8">
            {data.reviews.length > 0 && (
              <Panel title={`Pagamentos em análise (${data.reviews.length})`}>
                <ul className="space-y-4">
                  {data.reviews.map((review) => (
                    <li key={review.id} className="border-b pb-4 last:border-b-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link to={`/admin/pedidos/${review.order.id}`} className="tabular text-primary hover:underline">
                          {review.order.number}
                        </Link>
                        <SoftBadge tone="warn">{PAYMENT_REVIEW_REASON_LABEL[review.reason]}</SoftBadge>
                        <span className="text-xs text-muted-foreground">Pedido: {ORDER_STATUS_LABEL[review.order.status]}</span>
                      </div>
                      {review.note && <p className="mt-2 text-sm text-muted-foreground">{review.note}</p>}
                      {review.charge && (
                        <p className="tabular mt-1 text-xs text-muted-foreground">
                          Cobrança {formatMoney(review.charge.amount_cents)}
                          {review.charge.paid_amount_cents !== null && ` · Pago ${formatMoney(review.charge.paid_amount_cents)}`}
                          {review.charge.transaction_nsu && ` · Transação ${review.charge.transaction_nsu}`}
                        </p>
                      )}
                      <div className="mt-3 flex flex-wrap gap-2">
                        {review.reason !== 'duplicate' && review.charge?.transaction_nsu && (
                          <ActionDialog
                            trigger={<Button size="sm">Aprovar pagamento</Button>}
                            title="Aprovar pagamento"
                            description={review.order.status === 'cancelled' ? 'O pedido é reativado se todos os itens ainda estiverem disponíveis.' : 'O pedido segue para emissão de etiqueta.'}
                            fields={[{ name: 'note', label: 'Justificativa', type: 'textarea', required: true }]}
                            submitLabel="Aprovar pagamento"
                            successMessage="Pagamento aprovado."
                            onSubmit={async ({ note }) => {
                              await rpc('resolve_payment_review', { p_review: review.id, p_approve: true, p_note: note, p_refund_required: false });
                              await refresh();
                            }}
                          />
                        )}
                        {review.charge?.transaction_nsu && (
                          <ActionDialog
                            trigger={<Button size="sm" variant="outline">Recusar e estornar</Button>}
                            title="Recusar e marcar estorno"
                            description="Faça o estorno no app ou na conta web da InfinitePay: a API deles não permite estornar."
                            destructive
                            fields={[{ name: 'note', label: 'Justificativa', type: 'textarea', required: true }]}
                            submitLabel="Recusar e marcar estorno"
                            successMessage="Análise concluída. Estorno pendente registrado."
                            onSubmit={async ({ note }) => {
                              await rpc('resolve_payment_review', { p_review: review.id, p_approve: false, p_note: note, p_refund_required: true });
                              await refresh();
                            }}
                          />
                        )}
                        <ActionDialog
                          trigger={<Button size="sm" variant="ghost">Encerrar sem pagamento</Button>}
                          title="Encerrar análise sem pagamento"
                          description="Use quando a conferência mostrar que não houve pagamento. Se o pedido estiver em análise, ele é cancelado e os itens liberados."
                          destructive
                          fields={[{ name: 'note', label: 'Justificativa', type: 'textarea', required: true }]}
                          submitLabel="Encerrar análise"
                          successMessage="Análise encerrada."
                          onSubmit={async ({ note }) => {
                            await rpc('resolve_payment_review', { p_review: review.id, p_approve: false, p_note: note, p_refund_required: false });
                            await refresh();
                          }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              </Panel>
            )}

            {data.refunds.length > 0 && (
              <Panel title={`Estornos pendentes (${data.refunds.length})`}>
                <ul className="space-y-3">
                  {data.refunds.map((charge) => (
                    <li key={charge.id} className="flex flex-wrap items-center justify-between gap-3 text-sm">
                      <span>
                        <Link to={`/admin/pedidos/${charge.order.id}`} className="tabular text-primary hover:underline">
                          {charge.order.number}
                        </Link>{' '}
                        <span className="tabular text-muted-foreground">{formatMoney(charge.paid_amount_cents ?? charge.amount_cents)}</span>
                      </span>
                      <ActionDialog
                        trigger={<Button size="sm" variant="outline">Registrar estorno feito</Button>}
                        title="Registrar estorno"
                        description="Confirme depois de estornar pela InfinitePay."
                        fields={[{ name: 'note', label: 'Observação' }]}
                        submitLabel="Registrar estorno"
                        successMessage="Estorno registrado."
                        onSubmit={async ({ note }) => {
                          await rpc('mark_charge_refunded', { p_charge: charge.id, p_note: note || null });
                          await refresh();
                        }}
                      />
                    </li>
                  ))}
                </ul>
              </Panel>
            )}

            {data.addresses.length > 0 && (
              <Panel title={`Alterações de endereço (${data.addresses.length})`}>
                <ul className="space-y-4">
                  {data.addresses.map((request) => (
                    <li key={request.id} className="border-b pb-4 last:border-b-0">
                      <Link to={`/admin/clientes/${request.customer.id}`} className="text-primary hover:underline">
                        {request.customer.full_name}
                      </Link>
                      <p className="mt-1 text-sm">{formatAddress(request.new_address)}</p>
                      <p className="tabular text-xs text-muted-foreground">Solicitado em {formatDateTime(request.created_at)}</p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <ActionDialog
                          trigger={<Button size="sm">Aprovar endereço</Button>}
                          title="Aprovar novo endereço"
                          description="Vale para remessas ainda sem etiqueta. Se houver cotação em aberto, o pedido volta para nova cotação."
                          fields={[{ name: 'note', label: 'Observação' }]}
                          submitLabel="Aprovar endereço"
                          successMessage="Endereço aprovado."
                          onSubmit={async ({ note }) => {
                            await rpc('decide_address_change', { p_request: request.id, p_approve: true, p_note: note || null });
                            await refresh();
                          }}
                        />
                        <ActionDialog
                          trigger={<Button size="sm" variant="outline">Recusar</Button>}
                          title="Recusar alteração"
                          fields={[{ name: 'note', label: 'Motivo', required: true }]}
                          submitLabel="Recusar alteração"
                          successMessage="Alteração recusada."
                          onSubmit={async ({ note }) => {
                            await rpc('decide_address_change', { p_request: request.id, p_approve: false, p_note: note });
                            await refresh();
                          }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              </Panel>
            )}

            {data.cancellations.length > 0 && (
              <Panel title={`Cancelamentos solicitados (${data.cancellations.length})`}>
                <ul className="space-y-4">
                  {data.cancellations.map((request) => (
                    <li key={request.id} className="border-b pb-4 last:border-b-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link to={`/admin/pedidos/${request.order.id}`} className="tabular text-primary hover:underline">
                          {request.order.number}
                        </Link>
                        <span className="text-xs text-muted-foreground">{ORDER_STATUS_LABEL[request.order.status]}</span>
                      </div>
                      <p className="mt-1 text-sm">{request.reason}</p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <ActionDialog
                          trigger={<Button size="sm">Aprovar e liberar itens</Button>}
                          title="Aprovar cancelamento"
                          description="O pedido é cancelado e os itens voltam ao estoque do cliente."
                          fields={[{ name: 'note', label: 'Observação' }]}
                          submitLabel="Aprovar e liberar itens"
                          successMessage="Cancelamento aprovado."
                          onSubmit={async ({ note }) => {
                            await rpc('decide_cancellation', { p_request: request.id, p_approve: true, p_release_items: true, p_note: note || null });
                            await refresh();
                          }}
                        />
                        <ActionDialog
                          trigger={<Button size="sm" variant="outline">Aprovar e reter itens</Button>}
                          title="Aprovar e reter itens"
                          description="Os itens seguem indisponíveis até a liberação manual em Estoque."
                          fields={[{ name: 'note', label: 'Observação' }]}
                          submitLabel="Aprovar e reter itens"
                          successMessage="Cancelamento aprovado com itens retidos."
                          onSubmit={async ({ note }) => {
                            await rpc('decide_cancellation', { p_request: request.id, p_approve: true, p_release_items: false, p_note: note || null });
                            await refresh();
                          }}
                        />
                        <ActionDialog
                          trigger={<Button size="sm" variant="ghost">Recusar</Button>}
                          title="Recusar cancelamento"
                          fields={[{ name: 'note', label: 'Motivo', required: true }]}
                          submitLabel="Recusar cancelamento"
                          successMessage="Cancelamento recusado."
                          onSubmit={async ({ note }) => {
                            await rpc('decide_cancellation', { p_request: request.id, p_approve: false, p_note: note });
                            await refresh();
                          }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              </Panel>
            )}
          </div>
        )}
      </QueryState>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Financeiro
// ---------------------------------------------------------------------------
interface FinanceReport {
  freight_total_cents: number;
  customer_due_cents: number;
  subsidy_quoted_cents: number;
  paid_count: number;
  paid_cents: number;
  card_fees_cents: number;
  subsidy_paid_cents: number;
  pending_cents: number;
  pending_count: number;
  refund_pending_cents: number;
  label_cost_cents: number;
  by_day: { day: string; count: number; paid_cents: number; fees_cents: number; freight_cents: number; subsidy_cents: number }[];
}

const today = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - 3 * 3600_000 - n * 86_400_000).toISOString().slice(0, 10);

export function FinancePage() {
  const [from, setFrom] = useState(daysAgo(30));
  const [to, setTo] = useState(today());
  const query = useQuery({
    queryKey: ['finance', from, to],
    queryFn: () => rpc<FinanceReport>('finance_report', { p_from: from, p_to: to }),
  });
  const charges = useQuery({
    queryKey: ['finance', 'charges', from, to],
    queryFn: async () =>
      must(await supabase.from('charges').select('id, status, amount_cents, paid_amount_cents, fee_cents, capture_method, paid_at, created_at, order:orders(id, number)').gte('created_at', `${from}T00:00:00-03:00`).lte('created_at', `${to}T23:59:59-03:00`).order('created_at', { ascending: false }).limit(500)) as unknown as {
        id: string;
        status: string;
        amount_cents: number;
        paid_amount_cents: number | null;
        fee_cents: number;
        capture_method: string | null;
        paid_at: string | null;
        created_at: string;
        order: { id: string; number: string };
      }[],
  });

  function exportCsv() {
    const rows = charges.data ?? [];
    const header = 'pedido;situacao;meio;valor;pago;taxa;pago_em\n';
    const body = rows
      .map((c) => [c.order.number, CHARGE_STATUS_LABEL[c.status], c.capture_method ?? '', (c.amount_cents / 100).toFixed(2), c.paid_amount_cents !== null ? (c.paid_amount_cents / 100).toFixed(2) : '', (c.fee_cents / 100).toFixed(2), c.paid_at ?? ''].join(';'))
      .join('\n');
    const url = URL.createObjectURL(new Blob([`﻿${header}${body}`], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `fretes-${from}-a-${to}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div>
      <PageHeader
        title="Financeiro de fretes"
        description="Cotações, valores pagos, subsídio da Alta Decants e taxas de cartão por período."
        actions={
          <Button variant="outline" onClick={exportCsv} disabled={!charges.data?.length}>
            <Download className="size-4" /> Exportar CSV
          </Button>
        }
      />
      <div className="mb-6 flex flex-wrap items-end gap-3">
        <TextField label="De" name="from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" />
        <TextField label="Até" name="to" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-40" />
        {[
          { label: 'Hoje', days: 0 },
          { label: '7 dias', days: 7 },
          { label: '30 dias', days: 30 },
        ].map((p) => (
          <Button
            key={p.label}
            variant="ghost"
            size="sm"
            onClick={() => {
              setFrom(daysAgo(p.days));
              setTo(today());
            }}
          >
            {p.label}
          </Button>
        ))}
      </div>
      <QueryState query={query} rows={5} isEmpty={() => false}>
        {(data) => (
          <div className="space-y-8">
            <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Fretes cotados (100%)" value={formatMoney(data.freight_total_cents)} />
              <StatCard label="Devido pelos clientes (70%)" value={formatMoney(data.customer_due_cents)} />
              <StatCard label="Subsídio cotado (30%)" value={formatMoney(data.subsidy_quoted_cents)} />
              <StatCard label="Custo real de etiquetas" value={formatMoney(data.label_cost_cents)} />
              <StatCard label="Pagamentos confirmados" value={formatMoney(data.paid_cents)} hint={`${data.paid_count} pagamentos`} />
              <StatCard label="Subsídio de fretes pagos" value={formatMoney(data.subsidy_paid_cents)} />
              <StatCard label="Taxas de cartão (repassadas)" value={formatMoney(data.card_fees_cents)} hint="Separadas do valor do frete" />
              <StatCard label="Pendências atuais" value={formatMoney(data.pending_cents)} hint={`${data.pending_count} pedidos`} tone={data.pending_count ? 'warn' : undefined} />
            </section>
            {data.refund_pending_cents > 0 && <p className="border border-warning/50 p-3 text-sm text-warning">Estornos pendentes: {formatMoney(data.refund_pending_cents)}.</p>}
            {data.by_day.length > 0 && (
              <Panel title="Pagamentos por dia">
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.by_day.map((d) => ({ ...d, paid: d.paid_cents / 100, subsidy: d.subsidy_cents / 100 }))}>
                      <CartesianGrid stroke="var(--border)" vertical={false} />
                      <XAxis dataKey="day" tickFormatter={(v: string) => formatDate(v).slice(0, 5)} stroke="var(--muted-foreground)" fontSize={11} tickLine={false} />
                      <YAxis stroke="var(--muted-foreground)" fontSize={11} tickLine={false} axisLine={false} />
                      <Tooltip cursor={{ fill: 'var(--accent)' }} contentStyle={{ background: 'var(--popover)', border: '1px solid var(--border)', fontSize: 12 }} formatter={(v) => (Number(v)).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} labelFormatter={(v) => formatDate(String(v))} />
                      <Bar dataKey="paid" name="Pago pelos clientes" fill="var(--chart-1)" stackId="a" />
                      <Bar dataKey="subsidy" name="Subsídio" fill="var(--chart-3)" stackId="a" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Panel>
            )}
            <Panel title="Cobranças do período">
              <QueryState query={charges} rows={3} empty={<p className="text-sm text-muted-foreground">Nenhuma cobrança no período.</p>}>
                {(rows) => (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Pedido</TableHead>
                          <TableHead>Situação</TableHead>
                          <TableHead>Meio</TableHead>
                          <TableHead className="text-right">Valor</TableHead>
                          <TableHead className="text-right">Taxa</TableHead>
                          <TableHead>Pago em</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {rows.map((c) => (
                          <TableRow key={c.id}>
                            <TableCell>
                              <Link to={`/admin/pedidos/${c.order.id}`} className="tabular text-primary hover:underline">
                                {c.order.number}
                              </Link>
                            </TableCell>
                            <TableCell>{CHARGE_STATUS_LABEL[c.status]}</TableCell>
                            <TableCell>{c.capture_method === 'pix' ? 'Pix' : c.capture_method === 'credit_card' ? 'Cartão' : '—'}</TableCell>
                            <TableCell className="tabular text-right">{formatMoney(c.amount_cents)}</TableCell>
                            <TableCell className="tabular text-right">{c.fee_cents ? formatMoney(c.fee_cents) : '—'}</TableCell>
                            <TableCell className="tabular text-xs text-muted-foreground">{formatDateTime(c.paid_at)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </QueryState>
            </Panel>
          </div>
        )}
      </QueryState>
    </div>
  );
}

