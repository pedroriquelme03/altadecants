import { formatMoney, splitFreight } from '@alta/shared';
import { useQuery } from '@tanstack/react-query';
import { Truck } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { SubmitButton } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { api, must, rpc, supabase } from '@/lib/client';
import { useSettings } from '@/lib/settings';
import { cn } from '@/lib/utils';

export interface FreightOptionRow {
  id: string;
  order_id: string;
  service_id: number;
  service_name: string;
  company_name: string | null;
  total_cents: number;
  company_share_cents: number;
  customer_share_cents: number;
  delivery_min_days: number | null;
  delivery_max_days: number | null;
  status: 'offered' | 'chosen' | 'discarded';
}

interface QuotedOption {
  service_id: number;
  service_name: string;
  company_name: string | null;
  total_cents: number;
  delivery_min_days: number | null;
  delivery_max_days: number | null;
}

interface QuoteResponse {
  options: QuotedOption[];
  unavailable: { service_id: number; service_name: string; reason: string }[];
  environment: 'sandbox' | 'production';
}

export function deliveryLabel(min: number | null, max: number | null) {
  if (min === null && max === null) return 'Prazo não informado';
  if (min === null || max === null || min === max) return `${min ?? max} ${(min ?? max) === 1 ? 'dia útil' : 'dias úteis'}`;
  return `${min} a ${max} dias úteis`;
}

const serviceLabel = (o: { company_name: string | null; service_name: string }) =>
  o.company_name && !o.service_name.toLowerCase().includes(o.company_name.toLowerCase()) ? `${o.company_name} ${o.service_name}` : o.service_name;

export function useFreightOptions(orderId: string, enabled = true) {
  return useQuery({
    queryKey: ['freight-options', orderId],
    enabled,
    queryFn: async () =>
      must(await supabase.from('freight_options').select('*').eq('order_id', orderId).in('status', ['offered', 'chosen']).order('total_cents')) as FreightOptionRow[],
  });
}

/** Equipe: cota na SuperFrete e envia as opções marcadas para o cliente escolher. */
export function SuperFreteQuotePanel({ orderId, onDone }: { orderId: string; onDone: () => Promise<unknown> }) {
  const settings = useSettings();
  const pct = settings.number('freight.subsidy_pct', 30);
  const offered = useFreightOptions(orderId);
  const [quote, setQuote] = useState<QuoteResponse | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function runQuote() {
    setLoading(true);
    setError(null);
    try {
      const result = await api<QuoteResponse>(`/api/staff/orders/${orderId}/freight-quote`, { method: 'POST', body: {} });
      setQuote(result);
      setSelected(new Set(result.options.map((o) => o.service_id)));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function send() {
    if (!quote) return;
    setSending(true);
    setError(null);
    try {
      const options = quote.options.filter((o) => selected.has(o.service_id));
      await rpc('publish_freight_options', { p_order: orderId, p_options: options });
      toast.success(`${options.length} ${options.length === 1 ? 'opção enviada' : 'opções enviadas'} ao cliente.`);
      setQuote(null);
      await Promise.all([offered.refetch(), onDone()]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  }

  const waiting = (offered.data ?? []).filter((o) => o.status === 'offered');

  return (
    <div className="space-y-4">
      {waiting.length > 0 && !quote && (
        <div className="border bg-background p-3 text-sm">
          <p className="mb-2 font-medium">Aguardando o cliente escolher entre:</p>
          <ul className="space-y-1 text-muted-foreground">
            {waiting.map((o) => (
              <li key={o.id} className="flex justify-between gap-3">
                <span>
                  {serviceLabel(o)} · {deliveryLabel(o.delivery_min_days, o.delivery_max_days)}
                </span>
                <span className="tabular">{formatMoney(o.total_cents)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {quote ? (
        <div className="space-y-3">
          {quote.environment === 'sandbox' && (
            <p className="text-xs text-warning">Ambiente de testes da SuperFrete: os valores servem só para validar o fluxo.</p>
          )}
          {quote.options.length === 0 ? (
            <p className="text-sm text-warning">Nenhum serviço disponível para esta caixa. Confira peso e medidas ou cote manualmente.</p>
          ) : (
            <ul className="divide-y border">
              {quote.options.map((o) => {
                const split = splitFreight(o.total_cents, pct);
                const checked = selected.has(o.service_id);
                return (
                  <li key={o.service_id}>
                    <label className="flex cursor-pointer items-center gap-3 p-3 text-sm">
                      <Checkbox
                        checked={checked}
                        onCheckedChange={(value) => {
                          const next = new Set(selected);
                          if (value === true) next.add(o.service_id);
                          else next.delete(o.service_id);
                          setSelected(next);
                        }}
                      />
                      <span className="flex-1">
                        <span className="block font-medium">{serviceLabel(o)}</span>
                        <span className="text-xs text-muted-foreground">{deliveryLabel(o.delivery_min_days, o.delivery_max_days)}</span>
                      </span>
                      <span className="text-right">
                        <span className="tabular block">{formatMoney(o.total_cents)}</span>
                        <span className="tabular text-xs text-muted-foreground">cliente paga {formatMoney(split.customer)}</span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
          {quote.unavailable.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Indisponíveis: {quote.unavailable.map((u) => `${u.service_name} (${u.reason})`).join('; ')}.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <SubmitButton pending={sending} disabled={selected.size === 0} onClick={() => void send()}>
              Enviar {selected.size} {selected.size === 1 ? 'opção' : 'opções'} ao cliente
            </SubmitButton>
            <Button variant="ghost" onClick={() => setQuote(null)}>
              Cancelar
            </Button>
          </div>
        </div>
      ) : (
        <SubmitButton pending={loading} onClick={() => void runQuote()}>
          <Truck className="size-4" /> {waiting.length ? 'Cotar de novo na SuperFrete' : 'Cotar na SuperFrete'}
        </SubmitButton>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

/** Cliente: escolhe uma das opções enviadas pela equipe. A escolha já aprova o frete. */
export function ChooseFreightOption({ options, onDone }: { options: FreightOptionRow[]; onDone: () => Promise<unknown> }) {
  const [selected, setSelected] = useState<string>(options[0]?.id ?? '');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const settings = useSettings();
  const pct = settings.number('freight.subsidy_pct', 30);
  const hours = settings.number('payment.window_hours', 48);

  async function choose() {
    setPending(true);
    setError(null);
    try {
      await rpc('choose_freight_option', { p_option: selected });
      toast.success('Frete escolhido. O pagamento foi liberado.');
      await onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-sm">Escolha como quer receber. A Alta Decants paga {pct}% do frete; o valor abaixo já é a sua parte.</p>
      <div role="radiogroup" aria-label="Opções de frete" className="divide-y border">
        {options.map((o) => (
          <label key={o.id} className={cn('flex cursor-pointer items-center gap-3 p-3 text-sm', selected === o.id && 'bg-accent')}>
            <input type="radio" name="freight-option" value={o.id} checked={selected === o.id} onChange={() => setSelected(o.id)} className="accent-primary" />
            <span className="flex-1">
              <span className="block font-medium">{serviceLabel(o)}</span>
              <span className="text-xs text-muted-foreground">{deliveryLabel(o.delivery_min_days, o.delivery_max_days)}</span>
            </span>
            <span className="text-right">
              <span className="tabular block text-primary">{formatMoney(o.customer_share_cents)}</span>
              <span className="tabular text-xs text-muted-foreground line-through">{formatMoney(o.total_cents)}</span>
            </span>
          </label>
        ))}
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <SubmitButton pending={pending} disabled={!selected} onClick={() => void choose()}>
        Escolher este frete
      </SubmitButton>
      <p className="text-xs text-muted-foreground">Ao escolher, o pagamento fica disponível por {hours} horas.</p>
    </div>
  );
}
