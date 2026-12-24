import { formatDate, formatDateTime, formatMoney, formatPhone, STOCK_PAYMENT_LABEL, STOCK_PRODUCTION_LABEL } from '@alta/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, Eye, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ActionDialog, CustomerStatusBadge, EmptyState, ErrorState, formatAddress, KeyValue, LoadingState, NativeSelect, OrderStatusBadge, PageHeader, Panel, QueryState, SoftBadge, SubmitButton } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useOrders } from '@/features/orders/api';
import { api, must, rpc, supabase } from '@/lib/client';
import type { Address, Customer, StockItem } from '@/lib/types';
import { NewCustomerDialog } from '@/features/customers/new-customer-dialog';
import { RuleAcceptances } from '@/features/orders/rules';
import { CUSTOMER_STATUS_LABEL } from '@alta/shared';

/** Aprovação rápida na lista, sem vincular a registro importado (isso fica na ficha do cliente). */
function QuickApproveButton({ customer }: { customer: Customer }) {
  const client = useQueryClient();
  const [pending, setPending] = useState(false);
  if (customer.status !== 'pending_approval' && customer.status !== 'correction_requested') return null;
  return (
    <Button
      size="sm"
      disabled={pending}
      onClick={async () => {
        setPending(true);
        try {
          await rpc('approve_customer', { p_customer: customer.id, p_link_imported: null });
          toast.success(`${customer.full_name} aprovado. O cliente foi avisado por e-mail.`);
          await Promise.all([client.invalidateQueries({ queryKey: ['customers'] }), client.invalidateQueries({ queryKey: ['overview'] })]);
        } catch (e) {
          toast.error((e as Error).message);
        } finally {
          setPending(false);
        }
      }}
    >
      <Check className="size-4" /> {pending ? 'Aprovando…' : 'Aprovar'}
    </Button>
  );
}

export function CustomersPage() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'accounts';
  const search = params.get('busca') ?? '';
  const [creating, setCreating] = useState(false);
  const query = useQuery({
    queryKey: ['customers'],
    queryFn: async () => must(await supabase.from('customers').select('*').neq('status', 'merged').order('created_at', { ascending: false }).limit(5000)) as Customer[],
  });

  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (query.data ?? [])
      .filter((c) => (status === 'accounts' ? c.user_id !== null : status === 'all' ? true : c.status === status))
      .filter((c) => !term || c.full_name.toLowerCase().includes(term) || c.email?.toLowerCase().includes(term) || c.phone?.includes(term) || c.cpf_masked?.includes(term));
  }, [query.data, status, search]);

  return (
    <div>
      <PageHeader
        title="Clientes"
        description="Aprove cadastros, vincule registros importados e gerencie contas."
        actions={
          <Button onClick={() => setCreating(true)}>
            <Plus className="size-4" /> Cadastrar cliente
          </Button>
        }
      />
      <NewCustomerDialog open={creating} onOpenChange={setCreating} />
      <div className="mb-6 grid gap-3 sm:grid-cols-[2fr_1fr]">
        <Input value={search} onChange={(e) => set('busca', e.target.value)} placeholder="Buscar por nome, e-mail, telefone ou CPF parcial" aria-label="Buscar clientes" />
        <NativeSelect value={status} onChange={(e) => set('status', e.target.value)} aria-label="Filtrar por situação">
          <option value="accounts">Com conta de acesso</option>
          <option value="all">Todos</option>
          {Object.entries(CUSTOMER_STATUS_LABEL)
            .filter(([k]) => k !== 'merged')
            .map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
        </NativeSelect>
      </div>
      <QueryState query={query} isEmpty={() => rows.length === 0} empty={<EmptyState title="Nenhum cliente encontrado" description="Novos cadastros e clientes importados aparecem aqui." />}>
        {() => (
          <div className="overflow-x-auto border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nome</TableHead>
                  <TableHead>CPF</TableHead>
                  <TableHead>Contato</TableHead>
                  <TableHead>Situação</TableHead>
                  <TableHead>Cadastro</TableHead>
                  <TableHead className="text-right">Ação</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell>
                      <Link to={`/admin/clientes/${c.id}`} className="text-primary hover:underline">
                        {c.full_name}
                      </Link>
                    </TableCell>
                    <TableCell className="tabular text-xs">{c.cpf_masked ?? '—'}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {c.email ?? '—'}
                      {c.phone && <span className="block">{formatPhone(c.phone)}</span>}
                    </TableCell>
                    <TableCell>
                      <CustomerStatusBadge status={c.status} />
                    </TableCell>
                    <TableCell className="tabular text-xs text-muted-foreground">{formatDate(c.created_at)}</TableCell>
                    <TableCell className="text-right">
                      <QuickApproveButton customer={c} />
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

interface Suggestion {
  id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  cpf_masked: string | null;
  stock_count: number;
  stock_total_cents: number;
  cpf_match: boolean;
  name_match: boolean;
  email_match: boolean;
}

function LinkPanel({ customer, onDone }: { customer: Customer; onDone: () => Promise<unknown> }) {
  const suggestions = useQuery({
    queryKey: ['link-suggestions', customer.id],
    queryFn: () => api<{ suggestions: Suggestion[] }>(`/api/admin/customers/${customer.id}/link-suggestions`).then((r) => r.suggestions),
  });
  const [selected, setSelected] = useState<string>('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canApprove = customer.status === 'pending_approval' || customer.status === 'correction_requested';

  async function submit() {
    setPending(true);
    setError(null);
    try {
      if (canApprove) {
        await rpc('approve_customer', { p_customer: customer.id, p_link_imported: selected || null });
        toast.success('Cadastro aprovado. O cliente foi avisado por e-mail.');
      } else {
        await rpc('link_imported_customer', { p_customer: customer.id, p_imported: selected });
        toast.success('Registros vinculados.');
      }
      setSelected('');
      await onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }

  return (
    <Panel title={canApprove ? 'Aprovar cadastro' : 'Vincular registro importado'}>
      <p className="text-sm text-muted-foreground">Confira a identidade antes de vincular. Depois do vínculo, o estoque importado passa a ser visível para este cliente.</p>
      <div className="mt-4 space-y-2">
        <QueryState query={suggestions} rows={1} empty={<p className="text-sm text-muted-foreground">Nenhum registro importado corresponde a este cadastro.</p>}>
          {(items) => (
            <>
              {items.map((s) => (
                <label key={s.id} className="flex cursor-pointer items-start gap-3 border p-3 text-sm has-checked:border-primary">
                  <input type="radio" name="link" className="mt-1 accent-[var(--primary)]" checked={selected === s.id} onChange={() => setSelected(s.id)} />
                  <span className="flex-1">
                    <span className="block">{s.full_name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {[s.cpf_masked, s.email, s.phone].filter(Boolean).join(' · ') || 'Sem dados de identificação'}
                    </span>
                    <span className="tabular block text-xs text-muted-foreground">
                      {s.stock_count} itens · {formatMoney(s.stock_total_cents)}
                    </span>
                  </span>
                  <span className="flex flex-col items-end gap-1">
                    {s.cpf_match && <SoftBadge tone="ok">CPF confere</SoftBadge>}
                    {s.email_match && <SoftBadge tone="ok">E-mail confere</SoftBadge>}
                    {s.name_match && !s.cpf_match && <SoftBadge tone="warn">Só o nome confere</SoftBadge>}
                  </span>
                </label>
              ))}
              {canApprove && (
                <label className="flex cursor-pointer items-center gap-3 border p-3 text-sm has-checked:border-primary">
                  <input type="radio" name="link" className="accent-[var(--primary)]" checked={selected === ''} onChange={() => setSelected('')} />
                  Aprovar sem vincular agora
                </label>
              )}
            </>
          )}
        </QueryState>
      </div>
      {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        {(canApprove || selected) && (
          <SubmitButton pending={pending} onClick={submit}>
            {canApprove ? (selected ? 'Aprovar e vincular' : 'Aprovar cadastro') : 'Vincular registro'}
          </SubmitButton>
        )}
        {canApprove && (
          <>
            {customer.status === 'pending_approval' && (
              <ActionDialog
                trigger={<Button variant="outline">Solicitar correção</Button>}
                title="Solicitar correção"
                description="O cliente vê esta orientação ao entrar no portal."
                fields={[{ name: 'note', label: 'O que precisa ser corrigido', type: 'textarea', required: true }]}
                submitLabel="Solicitar correção"
                onSubmit={async ({ note }) => {
                  await rpc('review_customer', { p_customer: customer.id, p_action: 'request_correction', p_note: note });
                  await onDone();
                }}
              />
            )}
            <ActionDialog
              trigger={<Button variant="ghost">Recusar</Button>}
              title="Recusar cadastro"
              destructive
              fields={[{ name: 'note', label: 'Motivo', type: 'textarea', required: true }]}
              submitLabel="Recusar cadastro"
              onSubmit={async ({ note }) => {
                await rpc('review_customer', { p_customer: customer.id, p_action: 'reject', p_note: note });
                await onDone();
              }}
            />
          </>
        )}
      </div>
    </Panel>
  );
}

export function CustomerDetailPage() {
  const { id = '' } = useParams();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ['customer', id],
    queryFn: async () => {
      const [customer, address, addressRequests, stock] = await Promise.all([
        supabase.from('customers').select('*').eq('id', id).maybeSingle(),
        supabase.from('customer_addresses').select('*').eq('customer_id', id).order('created_at', { ascending: false }),
        supabase.from('address_change_requests').select('*').eq('customer_id', id).order('created_at', { ascending: false }),
        supabase.from('v_stock_items').select('*').eq('customer_id', id).order('created_at', { ascending: false }),
      ]);
      return {
        customer: must(customer) as Customer | null,
        addresses: must(address) as (Address & { is_active: boolean; created_at: string })[],
        addressRequests: must(addressRequests) as { id: string; status: string; new_address: Address; created_at: string; review_note: string | null }[],
        stock: must(stock) as StockItem[],
      };
    },
  });
  const orders = useOrders({ customerId: id });
  const [cpf, setCpf] = useState<string | null>(null);

  const refresh = () =>
    Promise.all([client.invalidateQueries({ queryKey: ['customer', id] }), client.invalidateQueries({ queryKey: ['customers'] }), client.invalidateQueries({ queryKey: ['link-suggestions', id] }), client.invalidateQueries({ queryKey: ['overview'] })]);

  if (query.isLoading) return <LoadingState />;
  if (query.isError) return <ErrorState message={(query.error as Error).message} onRetry={() => query.refetch()} />;
  if (!query.data?.customer) return <EmptyState title="Cliente não encontrado" />;
  const { customer, addresses, stock } = query.data;
  const active = addresses.find((a) => a.is_active);

  return (
    <div>
      <Link to="/admin/clientes" className="mb-4 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5" /> Voltar aos clientes
      </Link>
      <PageHeader
        title={customer.full_name}
        description={<CustomerStatusBadge status={customer.status} />}
        actions={
          <>
            {customer.status === 'approved' && (
              <ActionDialog
                trigger={<Button variant="destructive">Bloquear conta</Button>}
                title="Bloquear conta"
                description="O cliente perde o acesso imediatamente."
                destructive
                fields={[{ name: 'note', label: 'Motivo', type: 'textarea', required: true }]}
                submitLabel="Bloquear conta"
                successMessage="Conta bloqueada."
                onSubmit={async ({ note }) => {
                  await rpc('review_customer', { p_customer: customer.id, p_action: 'block', p_note: note });
                  await refresh();
                }}
              />
            )}
            {customer.status === 'blocked' && (
              <ActionDialog
                trigger={<Button variant="outline">Desbloquear conta</Button>}
                title="Desbloquear conta"
                submitLabel="Desbloquear conta"
                successMessage="Conta desbloqueada."
                onSubmit={async () => {
                  await rpc('review_customer', { p_customer: customer.id, p_action: 'unblock', p_note: null });
                  await refresh();
                }}
              />
            )}
          </>
        }
      />
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Dados">
          <dl>
            <KeyValue label="CPF">
              {cpf ? (
                <span className="tabular">{cpf}</span>
              ) : (
                <span className="flex items-center justify-end gap-2">
                  <span className="tabular">{customer.cpf_masked ?? '—'}</span>
                  {customer.cpf_masked && (
                    <button
                      className="text-primary"
                      aria-label="Revelar CPF completo"
                      title="Revelar CPF completo (fica registrado na auditoria)"
                      onClick={async () => {
                        try {
                          setCpf((await api<{ cpf: string }>(`/api/admin/customers/${customer.id}/cpf`)).cpf);
                        } catch (e) {
                          toast.error((e as Error).message);
                        }
                      }}
                    >
                      <Eye className="size-4" />
                    </button>
                  )}
                </span>
              )}
            </KeyValue>
            <KeyValue label="E-mail">{customer.email ?? '—'}</KeyValue>
            <KeyValue label="WhatsApp">{customer.phone ? formatPhone(customer.phone) : '—'}</KeyValue>
            <KeyValue label="E-mail confirmado">{customer.email_verified_at ? formatDateTime(customer.email_verified_at) : 'Não'}</KeyValue>
            <KeyValue label="Origem">{customer.source === 'signup' ? 'Cadastro no portal' : 'Importação'}</KeyValue>
            {customer.review_note && <KeyValue label="Observação">{customer.review_note}</KeyValue>}
            {customer.blocked_reason && <KeyValue label="Motivo do bloqueio">{customer.blocked_reason}</KeyValue>}
          </dl>
        </Panel>
        <Panel title="Endereço ativo">
          {active ? (
            <>
              <p className="text-sm">{active.recipient_name}</p>
              <p className="mt-1 text-sm text-muted-foreground">{formatAddress(active)}</p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Sem endereço. O cliente informa o próprio endereço no cadastro.</p>
          )}
          {addresses.length > 1 && (
            <details className="mt-3 text-xs text-muted-foreground">
              <summary className="cursor-pointer">Endereços anteriores</summary>
              <ul className="mt-2 space-y-1">
                {addresses
                  .filter((a) => !a.is_active)
                  .map((a) => (
                    <li key={a.id}>{formatAddress(a)}</li>
                  ))}
              </ul>
            </details>
          )}
        </Panel>
        {customer.user_id && !['rejected', 'pending_email'].includes(customer.status) && (
          <div className="lg:col-span-2">
            <LinkPanel customer={customer} onDone={refresh} />
          </div>
        )}
        {customer.status === 'pending_email' && <p className="border border-warning/50 p-3 text-sm text-warning lg:col-span-2">Este cliente ainda não confirmou o e-mail. A aprovação fica disponível depois da confirmação.</p>}
        <Panel title={`Estoque (${stock.length})`} className="lg:col-span-2">
          {stock.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum item.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Perfume</TableHead>
                    <TableHead>Pagamento</TableHead>
                    <TableHead>Produção</TableHead>
                    <TableHead>Reserva</TableHead>
                    <TableHead className="text-right">Valor</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {stock.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell>
                        {item.product_name}
                        {item.volume_ml ? <span className="text-xs text-muted-foreground"> · {item.volume_ml} ml</span> : null}
                      </TableCell>
                      <TableCell>{STOCK_PAYMENT_LABEL[item.payment_status]}</TableCell>
                      <TableCell>{STOCK_PRODUCTION_LABEL[item.production_status]}</TableCell>
                      <TableCell className="tabular text-xs">{item.reserved_order_number ?? '—'}</TableCell>
                      <TableCell className="tabular text-right">{formatMoney(item.amount_paid_cents)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </Panel>
        <Panel title="Pedidos" className="lg:col-span-2">
          <QueryState query={orders} rows={1} empty={<p className="text-sm text-muted-foreground">Nenhum pedido.</p>}>
            {(rows) => (
              <ul className="divide-y">
                {rows.map((order) => (
                  <li key={order.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                    <Link to={`/admin/pedidos/${order.id}`} className="tabular text-primary hover:underline">
                      {order.number}
                    </Link>
                    <span className="tabular text-xs text-muted-foreground">{formatDate(order.requested_at)}</span>
                    <OrderStatusBadge status={order.status} method={order.delivery_method} />
                  </li>
                ))}
              </ul>
            )}
          </QueryState>
        </Panel>
        <Panel title="Aceites registrados" className="lg:col-span-2">
          <RuleAcceptances customerId={id} />
        </Panel>
      </div>
    </div>
  );
}
