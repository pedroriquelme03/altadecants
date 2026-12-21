import { formatMoney, parseMoneyToCents, PERFUME_TYPE_LABEL, STOCK_PAYMENT_LABEL, STOCK_PRODUCTION_LABEL } from '@alta/shared';
import { useId, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Field, NativeSelect, SubmitButton, TextField } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useAllProducts } from '@/features/catalog/api';
import { rpc } from '@/lib/client';
import type { Customer, StockItem } from '@/lib/types';
import { cn } from '@/lib/utils';

interface PerfumeInfo {
  code: string | null;
  type: string | null;
}

const normalize = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

/** Campo com lista pesquisável: abre ao clicar e filtra enquanto digita. */
function SearchPicker({
  id,
  options: all,
  value,
  onChange,
  placeholder,
  emptyText,
  details,
}: {
  id: string;
  options: string[];
  /** Código (também pesquisável) e texto extra exibidos ao lado do nome. */
  details?: Map<string, PerfumeInfo>;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  emptyText: string;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [typing, setTyping] = useState(false);
  const codeOf = (name: string) => normalize(details?.get(name)?.code ?? '');
  const options = useMemo(() => {
    const term = normalize(value);
    const exact = all.some((o) => normalize(o) === term);
    // Ao reabrir um campo já preenchido mostra tudo; enquanto digita, filtra por nome ou código.
    if (!term || (exact && !typing)) return all;
    return all.filter((o) => normalize(o).includes(term) || normalize(details?.get(o)?.code ?? '').includes(term));
  }, [all, value, typing, details]);

  const choose = (name: string) => {
    onChange(name);
    setTyping(false);
    setOpen(false);
  };

  return (
    <div className="relative">
      <Input
        id={id}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        required
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => {
          setOpen(false);
          setTyping(false);
          // Digitou só o código e saiu do campo: troca pelo nome do perfume.
          const byCode = value.trim() ? all.find((o) => codeOf(o) === normalize(value)) : undefined;
          if (byCode) onChange(byCode);
        }}
        onChange={(e) => {
          setTyping(true);
          onChange(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
            setActive((i) => Math.min(i + 1, options.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === 'Enter' && open && options[active]) {
            e.preventDefault();
            // Nome digitado por inteiro: vale o que foi digitado, não o primeiro da lista.
            const exact = active === 0 ? options.find((o) => normalize(o) === normalize(value) || codeOf(o) === normalize(value)) : undefined;
            choose(exact ?? options[active]);
          } else if (e.key === 'Escape' && open) {
            e.stopPropagation();
            setOpen(false);
          }
        }}
      />
      {open && (options.length > 0 || value.trim() !== '') && (
        <ul id={listId} role="listbox" className="absolute inset-x-0 top-full z-50 mt-1 max-h-60 overflow-y-auto border bg-popover py-1 text-sm shadow-lg">
          {options.length === 0 ? (
            <li className="px-3 py-2 text-muted-foreground">{emptyText}</li>
          ) : (
            options.map((option, index) => (
              <li
                key={option}
                role="option"
                aria-selected={index === active}
                className={cn('cursor-pointer px-3 py-2', index === active ? 'bg-accent text-accent-foreground' : 'hover:bg-muted')}
                onMouseEnter={() => setActive(index)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(option);
                }}
              >
                {option}
                {details?.get(option) && (
                  <span className="ml-2 text-xs text-muted-foreground">
                    {[details.get(option)!.code, PERFUME_TYPE_LABEL[details.get(option)!.type ?? '']].filter(Boolean).join(' · ')}
                  </span>
                )}
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}

const toInput = (cents: number | null | undefined) => (cents === null || cents === undefined ? '' : (cents / 100).toFixed(2).replace('.', ','));
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

/** TOTAL da planilha: (R$/ml × ml) + custo. */
export function saleTotalCents(pricePerMlCents: number | null, ml: number | null, shippingCents: number | null) {
  if (pricePerMlCents === null || ml === null) return null;
  return Math.round(pricePerMlCents * ml) + (shippingCents ?? 0);
}

/** L.B (lucro bruto) da planilha: ((R$/ml − R$/ml de custo) × ml) + custo. */
export function saleGrossProfitCents(item: Pick<StockItem, 'price_per_ml_cents' | 'cost_per_ml_cents' | 'volume_ml' | 'shipping_cost_cents'>) {
  if (item.price_per_ml_cents === null || item.cost_per_ml_cents === null || item.volume_ml === null) return null;
  return Math.round((item.price_per_ml_cents - item.cost_per_ml_cents) * item.volume_ml) + (item.shipping_cost_cents ?? 0);
}

interface SaleDialogProps {
  item: StockItem | null;
  customers: Customer[];
  /** Vendas anteriores, para sugerir perfumes e preencher o tipo automaticamente. */
  history?: StockItem[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => Promise<unknown>;
}

/** Cadastro de venda com os campos da aba VENDAS da planilha. Grava direto no estoque do cliente. */
export function SaleDialog({ item, customers, history = [], open, onOpenChange, onSaved }: SaleDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={item ? 'sm:max-w-2xl' : 'max-h-[92vh] overflow-y-auto sm:max-w-6xl'}>
        <DialogHeader>
          <DialogTitle className="display text-2xl">{item ? 'Editar venda' : 'Nova venda'}</DialogTitle>
        </DialogHeader>
        {open &&
          (item ? (
            <SaleForm key={item.id} item={item} customers={customers} history={history} onDone={() => onOpenChange(false)} onSaved={onSaved} />
          ) : (
            <NewSalesForm customers={customers} history={history} onDone={() => onOpenChange(false)} onSaved={onSaved} />
          ))}
      </DialogContent>
    </Dialog>
  );
}

function SaleForm({ item, customers, history, onDone, onSaved }: { item: StockItem | null; customers: Customer[]; history: StockItem[]; onDone: () => void; onSaved: () => Promise<unknown> }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [customerName, setCustomerName] = useState(item?.customer_name ?? customers.find((c) => c.id === item?.customer_id)?.full_name ?? '');
  const [product, setProduct] = useState(item?.product_name ?? '');
  const [type, setType] = useState(item?.perfume_type ?? '');
  const [pricePerMl, setPricePerMl] = useState(toInput(item?.price_per_ml_cents));
  const [ml, setMl] = useState(item?.volume_ml?.toString().replace('.', ',') ?? '');
  const [shipping, setShipping] = useState(toInput(item?.shipping_cost_cents));
  const [total, setTotal] = useState(item ? toInput(item.amount_paid_cents) : '');
  const [totalTouched, setTotalTouched] = useState(Boolean(item));
  const [payment, setPayment] = useState(item?.payment_status ?? 'paid');
  const [apc, setApc] = useState(item?.apc ?? false);

  const customersByName = useMemo(() => new Map(customers.map((c) => [c.full_name.trim().toLowerCase(), c])), [customers]);
  const customerNames = useMemo(() => [...new Set(customers.map((c) => c.full_name))], [customers]);
  const perfumes = usePerfumes(history);
  const perfumeNames = useMemo(() => sortedNames(perfumes), [perfumes]);

  const num = (value: string) => {
    const n = Number(value.includes(',') ? value.replace(/\./g, '').replace(',', '.') : value);
    return value.trim() === '' || Number.isNaN(n) ? null : n;
  };
  const computed = saleTotalCents(parseMoneyToCents(pricePerMl), num(ml), parseMoneyToCents(shipping));
  const shownTotal = totalTouched ? total : computed !== null ? toInput(computed) : total;

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const d = new FormData(event.currentTarget);
    const customer = item ? customers.find((c) => c.id === item.customer_id) ?? customersByName.get(customerName.trim().toLowerCase()) : customersByName.get(customerName.trim().toLowerCase());
    if (!customer) {
      setError('Cliente não encontrado. Escolha um nome da lista ou cadastre o cliente em Clientes.');
      return;
    }
    const amount = parseMoneyToCents(shownTotal);
    if (amount === null) {
      setError('Informe o total: preencha R$/ml e ml, ou digite o valor.');
      return;
    }
    setPending(true);
    setError(null);
    try {
      await rpc('admin_save_stock_item', {
        p_item: item?.id ?? null,
        p_reason: item ? d.get('reason') : 'Venda cadastrada no sistema',
        p_data: {
          customer_id: customer.id,
          sale_date: d.get('sale_date') || null,
          product_name: product,
          brand_name: d.get('brand_name'),
          perfume_type: type || null,
          apc,
          price_per_ml_cents: parseMoneyToCents(pricePerMl),
          volume_ml: num(ml),
          quantity: Number(d.get('quantity')) || 1,
          shipping_cost_cents: parseMoneyToCents(shipping),
          amount_paid_cents: amount,
          payment_status: payment,
          charged_on: payment === 'charged' ? d.get('charged_on') || null : null,
          production_status: d.get('production_status'),
          cost_per_ml_cents: parseMoneyToCents(String(d.get('cost_per_ml') ?? '')),
          notes: d.get('notes') || null,
        },
      });
      await onSaved();
      onDone();
      toast.success(item ? 'Venda atualizada. A alteração ficou no histórico.' : 'Venda cadastrada no estoque do cliente.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4 sm:grid-cols-6">
      <TextField name="sale_date" label="Data" type="date" defaultValue={item?.sale_date ?? (item ? '' : today())} className="sm:col-span-2" />
      <Field label="Cliente" id="customer" className="sm:col-span-4" hint={item ? undefined : 'Clique e escolha da lista. Cliente novo: cadastre antes em Clientes.'}>
        <SearchPicker
          id="customer"
          options={customerNames}
          value={customerName}
          onChange={setCustomerName}
          placeholder={customers.length ? 'Clique ou digite o nome do cliente' : 'Carregando clientes…'}
          emptyText="Nenhum cliente com esse nome. Cadastre antes em Clientes."
        />
      </Field>

      <Field label="Perfume" id="product_name" className="sm:col-span-4">
        <SearchPicker
          id="product_name"
          options={perfumeNames}
          value={product}
          onChange={(name) => {
            setType(typeAfterChange(perfumes, product, name, type));
            setProduct(name);
          }}
          details={perfumes}
          placeholder="Digite o nome ou o código do perfume"
          emptyText="Perfume novo: pode digitar o nome completo."
        />
      </Field>
      <Field label="Tipo" id="perfume_type" className="sm:col-span-2">
        <NativeSelect id="perfume_type" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">—</option>
          {Object.entries(PERFUME_TYPE_LABEL).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </NativeSelect>
      </Field>

      <TextField label="R$/ml" id="price_per_ml" inputMode="decimal" value={pricePerMl} onChange={(e) => setPricePerMl(e.target.value)} className="sm:col-span-2" />
      <TextField label="ml" id="volume_ml" inputMode="decimal" value={ml} onChange={(e) => setMl(e.target.value)} className="sm:col-span-2" />
      <TextField label="Custo" id="shipping" inputMode="decimal" value={shipping} onChange={(e) => setShipping(e.target.value)} className="sm:col-span-2" />

      <TextField
        label="Total"
        id="total"
        inputMode="decimal"
        required
        value={shownTotal}
        hint={computed !== null && !totalTouched ? 'Calculado: R$/ml × ml + custo' : totalTouched && computed !== null ? `Calculado seria ${formatMoney(computed)}` : 'Digite o total ou preencha R$/ml e ml'}
        onChange={(e) => {
          setTotal(e.target.value);
          setTotalTouched(true);
        }}
        className="sm:col-span-2"
      />
      <TextField name="quantity" label="Quantidade" type="number" min={1} defaultValue={item?.quantity ?? 1} className="sm:col-span-2" />
      <TextField name="brand_name" label="Marca" defaultValue={item?.brand_name ?? ''} className="sm:col-span-2" hint="Opcional" />

      <Field label="Pagamento" id="payment_status" className="sm:col-span-2">
        <NativeSelect id="payment_status" value={payment} onChange={(e) => setPayment(e.target.value)}>
          {Object.entries(STOCK_PAYMENT_LABEL).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </NativeSelect>
      </Field>
      {payment === 'charged' ? (
        <TextField name="charged_on" label="Cobrado em" type="date" defaultValue={item?.charged_on ?? today()} className="sm:col-span-2" />
      ) : (
        <div className="hidden sm:col-span-2 sm:block" />
      )}
      <Field label="Situação" id="production_status" className="sm:col-span-2">
        <NativeSelect id="production_status" name="production_status" defaultValue={item?.production_status ?? 'to_decant'}>
          {Object.entries(STOCK_PRODUCTION_LABEL).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </NativeSelect>
      </Field>

      <label className="flex items-center gap-2.5 text-sm sm:col-span-2 sm:self-end sm:pb-2.5">
        <Checkbox checked={apc} onCheckedChange={(v) => setApc(v === true)} /> APC
      </label>
      <TextField name="cost_per_ml" label="R$/ml de custo" inputMode="decimal" defaultValue={toInput(item?.cost_per_ml_cents)} hint="Opcional: calcula o lucro bruto" className="sm:col-span-4" />

      <Field label="Obs" id="notes" className="sm:col-span-6" hint="Ex.: LACRADO, 5%OFF, CRÉDITO, 10+10, SURPRESINHA">
        <Textarea id="notes" name="notes" rows={2} defaultValue={item?.notes ?? ''} />
      </Field>
      {item && (
        <Field label="Motivo da alteração" id="reason" className="sm:col-span-6" hint="Obrigatório: fica no histórico de movimentações.">
          <Input id="reason" name="reason" required />
        </Field>
      )}
      {error && (
        <p className="text-sm text-destructive sm:col-span-6">
          {error}{' '}
          {error.startsWith('Cliente não encontrado') && (
            <Link to="/admin/clientes" className="underline">
              Abrir clientes
            </Link>
          )}
        </p>
      )}
      <DialogFooter className="sm:col-span-6">
        <SubmitButton type="submit" pending={pending}>
          {item ? 'Salvar venda' : 'Cadastrar venda'}
        </SubmitButton>
      </DialogFooter>
    </form>
  );
}

const parseNumber = (value: string) => {
  const n = Number(value.includes(',') ? value.replace(/\./g, '').replace(',', '.') : value);
  return value.trim() === '' || Number.isNaN(n) ? null : n;
};

function usePerfumes(history: StockItem[]) {
  const catalog = useAllProducts();
  return useMemo(() => {
    const map = new Map<string, PerfumeInfo>();
    for (const sale of history) {
      const known = map.get(sale.product_name);
      if (!known) map.set(sale.product_name, { code: null, type: sale.perfume_type });
      else if (!known.type) known.type = sale.perfume_type;
    }
    // O cadastro do perfume prevalece sobre o que foi digitado nas vendas.
    for (const p of catalog.data ?? []) map.set(p.name, { code: p.code, type: p.perfume_type ?? map.get(p.name)?.type ?? null });
    return map;
  }, [history, catalog.data]);
}

const sortedNames = (perfumes: Map<string, PerfumeInfo>) => [...perfumes.keys()].sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));

/** Tipo ao trocar de perfume: usa o vinculado; se o novo não tem, descarta o que veio do perfume anterior. */
function typeAfterChange(perfumes: Map<string, PerfumeInfo>, previous: string, next: string, current: string) {
  const linked = perfumes.get(next)?.type;
  if (linked) return linked;
  return current && perfumes.get(previous)?.type === current ? '' : current;
}

/** Lista pesquisável que permite marcar vários clientes; a lista continua aberta para marcar o próximo. */
function MultiCustomerPicker({ customers, selected, onAdd }: { customers: Customer[]; selected: Set<string>; onAdd: (customer: Customer) => void }) {
  const listId = useId();
  const [term, setTerm] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const options = useMemo(() => {
    const t = normalize(term);
    return customers
      .filter((c) => !selected.has(c.id))
      .filter((c) => !t || normalize(c.full_name).includes(t))
      .sort((a, b) => a.full_name.localeCompare(b.full_name, 'pt-BR'))
      .slice(0, 80);
  }, [customers, selected, term]);

  const choose = (customer: Customer) => {
    onAdd(customer);
    setTerm('');
    setActive(0);
  };

  return (
    <div className="relative">
      <Input
        id="customers"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        value={term}
        autoComplete="off"
        placeholder={customers.length ? 'Clique ou digite para buscar e marcar clientes' : 'Carregando clientes…'}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onChange={(e) => {
          setTerm(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
            setActive((i) => Math.min(i + 1, options.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            if (open && options[active]) choose(options[active]);
          } else if (e.key === 'Escape' && open) {
            e.stopPropagation();
            setOpen(false);
          }
        }}
      />
      {open && (
        <ul id={listId} role="listbox" aria-multiselectable="true" className="absolute inset-x-0 top-full z-50 mt-1 max-h-64 overflow-y-auto border bg-popover py-1 text-sm shadow-lg">
          {options.length === 0 ? (
            <li className="px-3 py-2 text-muted-foreground">{term ? 'Nenhum cliente com esse nome. Cadastre antes em Clientes.' : 'Todos os clientes já foram marcados.'}</li>
          ) : (
            options.map((customer, index) => (
              <li
                key={customer.id}
                role="option"
                aria-selected={false}
                className={cn('flex cursor-pointer items-center gap-2 px-3 py-2', index === active ? 'bg-accent text-accent-foreground' : 'hover:bg-muted')}
                onMouseEnter={() => setActive(index)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(customer);
                }}
              >
                <span className="inline-block size-3.5 border" aria-hidden />
                {customer.full_name}
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}

interface SaleRow {
  customer: Customer;
  apc: boolean;
  ml: string;
  shipping: string;
  total: string;
  totalTouched: boolean;
  payment: string;
  chargedOn: string;
  production: string;
  notes: string;
  error?: string;
}

const cellInput = 'h-8 w-full border bg-background px-2 text-sm tabular';

/**
 * Nova venda no formato da planilha: escolhe o perfume, marca um ou vários clientes e
 * ajusta cada linha. Cada cliente vira uma venda no estoque dele.
 */
function NewSalesForm({ customers, history, onDone, onSaved }: { customers: Customer[]; history: StockItem[]; onDone: () => void; onSaved: () => Promise<unknown> }) {
  const perfumes = usePerfumes(history);
  const perfumeNames = useMemo(() => sortedNames(perfumes), [perfumes]);
  const [saleDate, setSaleDate] = useState(today());
  const [product, setProduct] = useState('');
  const [type, setType] = useState('');
  const [pricePerMl, setPricePerMl] = useState('');
  const [rows, setRows] = useState<SaleRow[]>([]);
  // Valores padrão usados ao marcar um novo cliente.
  const [defMl, setDefMl] = useState('');
  const [defShipping, setDefShipping] = useState('');
  const [defPayment, setDefPayment] = useState('paid');
  const [defProduction, setDefProduction] = useState('to_decant');
  const [quantity, setQuantity] = useState('1');
  const [brand, setBrand] = useState('');
  const [costPerMl, setCostPerMl] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const priceCents = parseMoneyToCents(pricePerMl);
  const computedTotal = (row: SaleRow) => saleTotalCents(priceCents, parseNumber(row.ml), parseMoneyToCents(row.shipping));
  const rowTotal = (row: SaleRow) => (row.totalTouched ? row.total : (() => {
    const c = computedTotal(row);
    return c === null ? row.total : toInput(c);
  })());
  const grandTotal = rows.reduce((sum, r) => sum + (parseMoneyToCents(rowTotal(r)) ?? 0), 0);
  const selected = useMemo(() => new Set(rows.map((r) => r.customer.id)), [rows]);

  const update = (id: string, patch: Partial<SaleRow>) => setRows((all) => all.map((r) => (r.customer.id === id ? { ...r, ...patch, error: undefined } : r)));
  const applyDefaults = (patch: Partial<SaleRow>) => setRows((all) => all.map((r) => ({ ...r, ...patch })));

  function addCustomer(customer: Customer) {
    setRows((all) => [
      ...all,
      { customer, apc: false, ml: defMl, shipping: defShipping, total: '', totalTouched: false, payment: defPayment, chargedOn: today(), production: defProduction, notes: '' },
    ]);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!product.trim()) return setError('Escolha o perfume.');
    if (!rows.length) return setError('Marque ao menos um cliente.');
    const missing = rows.find((r) => parseMoneyToCents(rowTotal(r)) === null);
    if (missing) return setError(`Informe o total de ${missing.customer.full_name}: preencha R$/ml e ml, ou digite o valor.`);
    setPending(true);
    setError(null);
    const failed: SaleRow[] = [];
    let saved = 0;
    for (const row of rows) {
      try {
        await rpc('admin_save_stock_item', {
          p_item: null,
          p_reason: 'Venda cadastrada no sistema',
          p_data: {
            customer_id: row.customer.id,
            sale_date: saleDate || null,
            product_name: product.trim(),
            brand_name: brand.trim() || null,
            perfume_type: type || null,
            apc: row.apc,
            price_per_ml_cents: priceCents,
            volume_ml: parseNumber(row.ml),
            quantity: Number(quantity) || 1,
            shipping_cost_cents: parseMoneyToCents(row.shipping),
            amount_paid_cents: parseMoneyToCents(rowTotal(row)),
            payment_status: row.payment,
            charged_on: row.payment === 'charged' ? row.chargedOn || null : null,
            production_status: row.production,
            cost_per_ml_cents: parseMoneyToCents(costPerMl),
            notes: row.notes.trim() || null,
          },
        });
        saved += 1;
      } catch (e) {
        failed.push({ ...row, error: (e as Error).message });
      }
    }
    setPending(false);
    if (saved) await onSaved();
    if (!failed.length) {
      toast.success(saved === 1 ? 'Venda cadastrada no estoque do cliente.' : `${saved} vendas cadastradas, uma para cada cliente.`);
      onDone();
      return;
    }
    setRows(failed);
    if (saved) toast.success(`${saved} ${saved === 1 ? 'venda cadastrada' : 'vendas cadastradas'}.`);
    setError(`${failed.length} ${failed.length === 1 ? 'linha não foi salva' : 'linhas não foram salvas'}. Veja o motivo em cada uma e tente de novo.`);
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-12">
        <Field label="Perfume" id="product_name" className="sm:col-span-6">
          <SearchPicker
            id="product_name"
            options={perfumeNames}
            value={product}
            onChange={(name) => {
              setType(typeAfterChange(perfumes, product, name, type));
              setProduct(name);
            }}
            details={perfumes}
            placeholder="Digite o nome ou o código do perfume"
            emptyText="Perfume novo: pode digitar o nome completo."
          />
        </Field>
        <Field label="Tipo" id="perfume_type" className="sm:col-span-2">
          <NativeSelect id="perfume_type" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">—</option>
            {Object.entries(PERFUME_TYPE_LABEL).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <TextField label="R$/ml" id="price_per_ml" inputMode="decimal" value={pricePerMl} onChange={(e) => setPricePerMl(e.target.value)} className="sm:col-span-2" />
        <TextField label="Data" id="sale_date" type="date" value={saleDate} onChange={(e) => setSaleDate(e.target.value)} className="sm:col-span-2" />
      </div>

      <Field label="Clientes" id="customers" hint="Marque um ou vários. Cada cliente vira uma venda separada no estoque dele.">
        <MultiCustomerPicker customers={customers} selected={selected} onAdd={addCustomer} />
      </Field>

      {rows.length > 0 && (
        <div className="overflow-x-auto border">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-2 py-2 text-left font-medium">Cliente</th>
                <th className="px-2 py-2 font-medium">APC</th>
                <th className="w-20 px-2 py-2 text-left font-medium">ML</th>
                <th className="w-24 px-2 py-2 text-left font-medium">Custo</th>
                <th className="w-28 px-2 py-2 text-left font-medium">Total</th>
                <th className="w-40 px-2 py-2 text-left font-medium">Pagamento</th>
                <th className="w-36 px-2 py-2 text-left font-medium">Situação</th>
                <th className="px-2 py-2 text-left font-medium">Obs</th>
                <th className="w-8" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((row) => {
                const computed = computedTotal(row);
                const id = row.customer.id;
                return (
                  <tr key={id} className={cn(row.error && 'bg-destructive/5')}>
                    <td className="px-2 py-1.5">
                      {row.customer.full_name}
                      {row.error && <span className="block text-xs text-destructive">{row.error}</span>}
                    </td>
                    <td className="px-2 py-1.5 text-center">
                      <Checkbox checked={row.apc} onCheckedChange={(v) => update(id, { apc: v === true })} aria-label={`APC de ${row.customer.full_name}`} />
                    </td>
                    <td className="px-2 py-1.5">
                      <input className={cellInput} inputMode="decimal" value={row.ml} onChange={(e) => update(id, { ml: e.target.value })} aria-label={`ml de ${row.customer.full_name}`} />
                    </td>
                    <td className="px-2 py-1.5">
                      <input className={cellInput} inputMode="decimal" value={row.shipping} onChange={(e) => update(id, { shipping: e.target.value })} aria-label={`Custo de ${row.customer.full_name}`} />
                    </td>
                    <td className="px-2 py-1.5">
                      <input
                        className={cellInput}
                        inputMode="decimal"
                        value={rowTotal(row)}
                        title={row.totalTouched && computed !== null ? `Calculado seria ${formatMoney(computed)}` : 'R$/ml × ml + custo'}
                        onChange={(e) => update(id, { total: e.target.value, totalTouched: true })}
                        aria-label={`Total de ${row.customer.full_name}`}
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <select className={cellInput} value={row.payment} onChange={(e) => update(id, { payment: e.target.value })} aria-label={`Pagamento de ${row.customer.full_name}`}>
                        {Object.entries(STOCK_PAYMENT_LABEL).map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </select>
                      {row.payment === 'charged' && (
                        <input type="date" className={cn(cellInput, 'mt-1')} value={row.chargedOn} onChange={(e) => update(id, { chargedOn: e.target.value })} aria-label="Cobrado em" />
                      )}
                    </td>
                    <td className="px-2 py-1.5">
                      <select className={cellInput} value={row.production} onChange={(e) => update(id, { production: e.target.value })} aria-label={`Situação de ${row.customer.full_name}`}>
                        {Object.entries(STOCK_PRODUCTION_LABEL).map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-2 py-1.5">
                      <input className={cellInput} value={row.notes} onChange={(e) => update(id, { notes: e.target.value })} placeholder="LACRADO, 5%OFF…" aria-label={`Obs de ${row.customer.full_name}`} />
                    </td>
                    <td className="px-1 py-1.5">
                      <Button type="button" variant="ghost" size="icon" className="size-7" onClick={() => setRows((all) => all.filter((r) => r.customer.id !== id))} aria-label={`Remover ${row.customer.full_name}`}>
                        <X className="size-4" />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t text-sm">
                <td className="px-2 py-2 text-muted-foreground" colSpan={4}>
                  {rows.length} {rows.length === 1 ? 'cliente' : 'clientes'}
                </td>
                <td className="tabular px-2 py-2 font-medium">{formatMoney(grandTotal)}</td>
                <td colSpan={4} />
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      <fieldset className="grid gap-4 border p-4 sm:grid-cols-12">
        <legend className="px-1 text-xs uppercase tracking-wide text-muted-foreground">Padrões para as linhas e demais campos</legend>
        <TextField label="ml padrão" id="def_ml" inputMode="decimal" value={defMl} onChange={(e) => setDefMl(e.target.value)} className="sm:col-span-2" />
        <TextField label="Custo padrão" id="def_shipping" inputMode="decimal" value={defShipping} onChange={(e) => setDefShipping(e.target.value)} className="sm:col-span-2" />
        <Field label="Pagamento padrão" id="def_payment" className="sm:col-span-3">
          <NativeSelect id="def_payment" value={defPayment} onChange={(e) => setDefPayment(e.target.value)}>
            {Object.entries(STOCK_PAYMENT_LABEL).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Situação padrão" id="def_production" className="sm:col-span-3">
          <NativeSelect id="def_production" value={defProduction} onChange={(e) => setDefProduction(e.target.value)}>
            {Object.entries(STOCK_PRODUCTION_LABEL).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <div className="flex items-end sm:col-span-2">
          <Button
            type="button"
            variant="outline"
            className="w-full"
            disabled={!rows.length}
            onClick={() => applyDefaults({ ml: defMl, shipping: defShipping, payment: defPayment, production: defProduction })}
          >
            Aplicar a todos
          </Button>
        </div>
        <TextField label="Quantidade" id="quantity" type="number" min={1} value={quantity} onChange={(e) => setQuantity(e.target.value)} className="sm:col-span-2" />
        <TextField label="Marca" id="brand_name" value={brand} onChange={(e) => setBrand(e.target.value)} hint="Opcional" className="sm:col-span-4" />
        <TextField label="R$/ml de custo" id="cost_per_ml" inputMode="decimal" value={costPerMl} onChange={(e) => setCostPerMl(e.target.value)} hint="Opcional: calcula o lucro bruto" className="sm:col-span-6" />
      </fieldset>

      {error && <p className="text-sm text-destructive">{error}</p>}
      <DialogFooter>
        <SubmitButton type="submit" pending={pending} disabled={!rows.length}>
          {rows.length > 1 ? `Cadastrar ${rows.length} vendas` : 'Cadastrar venda'}
        </SubmitButton>
      </DialogFooter>
    </form>
  );
}
