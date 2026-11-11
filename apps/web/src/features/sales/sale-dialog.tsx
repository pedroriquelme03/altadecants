import { formatMoney, parseMoneyToCents, PERFUME_TYPE_LABEL, STOCK_PAYMENT_LABEL, STOCK_PRODUCTION_LABEL } from '@alta/shared';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Field, NativeSelect, SubmitButton, TextField } from '@/components/common';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { rpc } from '@/lib/client';
import type { Customer, StockItem } from '@/lib/types';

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
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="display text-2xl">{item ? 'Editar venda' : 'Nova venda'}</DialogTitle>
        </DialogHeader>
        {open && <SaleForm key={item?.id ?? 'new'} item={item} customers={customers} history={history} onDone={() => onOpenChange(false)} onSaved={onSaved} />}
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
  const perfumes = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const sale of history) if (!map.has(sale.product_name)) map.set(sale.product_name, sale.perfume_type);
    return map;
  }, [history]);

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
      <Field label="Cliente" id="customer" className="sm:col-span-4" hint={item ? undefined : 'Digite e escolha da lista. Cliente novo: cadastre antes em Clientes.'}>
        <Input id="customer" list="sale-customers" value={customerName} onChange={(e) => setCustomerName(e.target.value)} required autoComplete="off" />
        <datalist id="sale-customers">
          {customers.map((c) => (
            <option key={c.id} value={c.full_name} />
          ))}
        </datalist>
      </Field>

      <Field label="Perfume" id="product_name" className="sm:col-span-4">
        <Input
          id="product_name"
          list="sale-perfumes"
          value={product}
          required
          autoComplete="off"
          onChange={(e) => {
            setProduct(e.target.value);
            const known = perfumes.get(e.target.value);
            if (known && !type) setType(known);
          }}
        />
        <datalist id="sale-perfumes">
          {[...perfumes.keys()].map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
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
      <TextField label="Custo (frete)" id="shipping" inputMode="decimal" value={shipping} onChange={(e) => setShipping(e.target.value)} className="sm:col-span-2" />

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
