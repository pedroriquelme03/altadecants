import { formatDate, formatMoney, PERFUME_TYPE_LABEL, STOCK_PAYMENT_LABEL, STOCK_PRODUCTION_LABEL } from '@alta/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Pencil, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { EmptyState, NativeSelect, PageHeader, QueryState, SoftBadge, StatCard } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { SaleDialog, saleGrossProfitCents } from '@/features/sales/sale-dialog';
import { must, supabase } from '@/lib/client';
import type { Customer, StockItem } from '@/lib/types';

const PAGE = 200;
/** "A RECEBER" da planilha: soma do total de PENDENTE, COBRADO e ESTOQUE. */
const RECEIVABLE = new Set(['pending', 'charged', 'house_stock']);

export function SalesPage() {
  const [params, setParams] = useSearchParams();
  const search = params.get('busca') ?? '';
  const month = params.get('mes') ?? '';
  const type = params.get('tipo') ?? '';
  const payment = params.get('pagamento') ?? '';
  const situation = params.get('situacao') ?? '';
  const [limit, setLimit] = useState(PAGE);
  const [editing, setEditing] = useState<StockItem | null | 'new'>(null);
  const client = useQueryClient();

  const query = useQuery({
    queryKey: ['stock', 'all'],
    queryFn: async () => must(await supabase.from('v_stock_items').select('*').order('created_at', { ascending: false }).limit(5000)) as StockItem[],
  });
  const customers = useQuery({
    queryKey: ['customers', 'options'],
    queryFn: async () => must(await supabase.from('customers').select('id, full_name').neq('status', 'merged').order('full_name')) as Customer[],
  });

  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
    setLimit(PAGE);
  };

  const sorted = useMemo(
    () => [...(query.data ?? [])].sort((a, b) => (b.sale_date ?? b.created_at).localeCompare(a.sale_date ?? a.created_at) || b.created_at.localeCompare(a.created_at)),
    [query.data],
  );
  const months = useMemo(() => [...new Set(sorted.map((s) => s.sale_date?.slice(0, 7)).filter(Boolean) as string[])], [sorted]);
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return sorted
      .filter((s) => !term || s.product_name.toLowerCase().includes(term) || s.customer_name?.toLowerCase().includes(term) || s.notes?.toLowerCase().includes(term))
      .filter((s) => !month || s.sale_date?.startsWith(month))
      .filter((s) => !type || s.perfume_type === type)
      .filter((s) => !payment || s.payment_status === payment)
      .filter((s) => !situation || s.production_status === situation);
  }, [sorted, search, month, type, payment, situation]);

  const totals = useMemo(() => {
    let revenue = 0;
    let receivable = 0;
    let profit = 0;
    let profitCount = 0;
    for (const s of rows) {
      revenue += s.amount_paid_cents;
      if (RECEIVABLE.has(s.payment_status)) receivable += s.amount_paid_cents;
      const lb = saleGrossProfitCents(s);
      if (lb !== null) {
        profit += lb;
        profitCount++;
      }
    }
    return { revenue, receivable, profit, profitCount };
  }, [rows]);

  const refresh = () => client.invalidateQueries({ queryKey: ['stock'] });

  return (
    <div>
      <PageHeader
        eyebrow="Administração"
        title="Vendas"
        description="Os mesmos campos da aba VENDAS da planilha. Cada venda cadastrada aqui já entra no estoque do cliente."
        actions={
          <Button onClick={() => setEditing('new')}>
            <Plus className="size-4" /> Nova venda
          </Button>
        }
      />

      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Faturamento" value={formatMoney(totals.revenue)} hint={`${rows.length} vendas no filtro`} />
        <StatCard label="A receber" value={formatMoney(totals.receivable)} hint="Pendente + Cobrado + Estoque" tone={totals.receivable > 0 ? 'warn' : undefined} />
        <StatCard label="Lucro bruto (L.B)" value={formatMoney(totals.profit)} hint={`${totals.profitCount} vendas com R$/ml de custo`} />
        <StatCard label="Ticket médio" value={formatMoney(rows.length ? Math.round(totals.revenue / rows.length) : 0)} />
      </div>

      <div className="mb-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        <Input placeholder="Buscar cliente, perfume ou obs" value={search} onChange={(e) => set('busca', e.target.value)} aria-label="Buscar" className="lg:col-span-1" />
        <NativeSelect value={month} onChange={(e) => set('mes', e.target.value)} aria-label="Mês">
          <option value="">Todos os meses</option>
          {months.map((m) => (
            <option key={m} value={m}>
              {new Date(`${m}-01T12:00:00`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect value={type} onChange={(e) => set('tipo', e.target.value)} aria-label="Tipo">
          <option value="">Todos os tipos</option>
          {Object.entries(PERFUME_TYPE_LABEL).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect value={payment} onChange={(e) => set('pagamento', e.target.value)} aria-label="Pagamento">
          <option value="">Todo pagamento</option>
          {Object.entries(STOCK_PAYMENT_LABEL).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect value={situation} onChange={(e) => set('situacao', e.target.value)} aria-label="Situação">
          <option value="">Toda situação</option>
          {Object.entries(STOCK_PRODUCTION_LABEL).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </NativeSelect>
      </div>

      <QueryState query={query}>
        {() =>
          rows.length === 0 ? (
            <EmptyState title="Nenhuma venda" description="Cadastre a primeira em Nova venda, ou ajuste os filtros." />
          ) : (
            <>
              <div className="overflow-x-auto border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Data</TableHead>
                      <TableHead>Cliente</TableHead>
                      <TableHead>Perfume</TableHead>
                      <TableHead>Tipo</TableHead>
                      <TableHead className="text-center">APC</TableHead>
                      <TableHead className="text-right">R$/ml</TableHead>
                      <TableHead className="text-right">ml</TableHead>
                      <TableHead className="text-right">Custo</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                      <TableHead>Pagamento</TableHead>
                      <TableHead>Situação</TableHead>
                      <TableHead>Obs</TableHead>
                      <TableHead className="text-right">L.B</TableHead>
                      <TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.slice(0, limit).map((s) => {
                      const lb = saleGrossProfitCents(s);
                      return (
                        <TableRow key={s.id}>
                          <TableCell className="tabular whitespace-nowrap">{s.sale_date ? formatDate(s.sale_date) : '—'}</TableCell>
                          <TableCell className="max-w-40 truncate">{s.customer_name}</TableCell>
                          <TableCell className="max-w-56 truncate" title={s.product_name}>
                            {s.product_name}
                            {s.quantity > 1 && <span className="text-muted-foreground"> ×{s.quantity}</span>}
                          </TableCell>
                          <TableCell>{s.perfume_type ? PERFUME_TYPE_LABEL[s.perfume_type] : '—'}</TableCell>
                          <TableCell className="text-center">{s.apc ? <Check className="mx-auto size-4 text-primary" aria-label="Sim" /> : ''}</TableCell>
                          <TableCell className="tabular text-right">{s.price_per_ml_cents !== null ? formatMoney(s.price_per_ml_cents) : '—'}</TableCell>
                          <TableCell className="tabular text-right">{s.volume_ml ?? '—'}</TableCell>
                          <TableCell className="tabular text-right">{s.shipping_cost_cents !== null ? formatMoney(s.shipping_cost_cents) : '—'}</TableCell>
                          <TableCell className="tabular text-right">{formatMoney(s.amount_paid_cents)}</TableCell>
                          <TableCell className="whitespace-nowrap">
                            <SoftBadge tone={s.payment_status === 'paid' ? 'ok' : RECEIVABLE.has(s.payment_status) ? 'warn' : undefined}>
                              {STOCK_PAYMENT_LABEL[s.payment_status]}
                              {s.payment_status === 'charged' && s.charged_on ? ` ${formatDate(s.charged_on).slice(0, 5)}` : ''}
                            </SoftBadge>
                          </TableCell>
                          <TableCell className="whitespace-nowrap">{STOCK_PRODUCTION_LABEL[s.production_status]}</TableCell>
                          <TableCell className="max-w-40 truncate text-muted-foreground" title={s.notes ?? ''}>
                            {s.notes}
                          </TableCell>
                          <TableCell className="tabular text-right">{lb !== null ? formatMoney(lb) : '—'}</TableCell>
                          <TableCell>
                            <Button variant="ghost" size="icon" onClick={() => setEditing(s)} aria-label={`Editar venda de ${s.product_name}`}>
                              <Pencil className="size-4" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
              {rows.length > limit && (
                <div className="mt-4 text-center">
                  <Button variant="outline" onClick={() => setLimit((l) => l + PAGE)}>
                    Mostrar mais ({rows.length - limit} restantes)
                  </Button>
                </div>
              )}
            </>
          )
        }
      </QueryState>

      <SaleDialog
        item={editing === 'new' ? null : editing}
        customers={customers.data ?? []}
        history={sorted}
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        onSaved={refresh}
      />
    </div>
  );
}
