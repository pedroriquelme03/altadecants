import { formatDateTime, formatMoney, splitFreight } from '@alta/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Truck } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { SubmitButton } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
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
  subsidy_pct: number | string;
  created_at: string;
  status: 'offered' | 'chosen' | 'discarded' | 'rejected';
}

export type FreightRejectReason = 'price_high' | 'delivery_slow' | 'give_up' | 'other';
export const REJECT_REASON_LABEL: Record<FreightRejectReason, string> = {
  price_high: 'Valor do frete muito alto',
  delivery_slow: 'Tempo de entrega muito longo',
  give_up: 'Desisti do envio',
  other: 'Outro motivo',
};

export interface FreightRejectionRow {
  id: string;
  order_id: string;
  reason: FreightRejectReason;
  note: string | null;
  created_at: string;
}

export function useFreightRejections(orderId: string, enabled = true) {
  return useQuery({
    queryKey: ['freight-rejections', orderId],
    enabled,
    queryFn: async () =>
      must(await supabase.from('freight_rejections').select('*').eq('order_id', orderId).order('created_at', { ascending: false }).limit(10)) as FreightRejectionRow[],
  });
}

/** Equipe: mostra a última recusa do cliente, quando ainda não houve nova cotação depois dela. */
export function FreightRejectionNotice({ orderId, after }: { orderId: string; after?: string | null }) {
  const rejections = useFreightRejections(orderId);
  const last = rejections.data?.[0];
  if (!last || (after && new Date(after) > new Date(last.created_at))) return null;
  return (
    <div className="border border-warning/50 p-3 text-sm">
      <p className="font-medium text-warning">Cliente recusou o frete em {formatDateTime(last.created_at)}</p>
      <p className="text-muted-foreground">
        {REJECT_REASON_LABEL[last.reason]}
        {last.note ? ` — ${last.note}` : ''}
      </p>
      <p className="mt-1 text-xs text-muted-foreground">Cote de novo e, se quiser, aumente o desconto da empresa antes de reenviar. Se o cliente desistiu, cancele o pedido.</p>
    </div>
  );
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

// A última cotação fica guardada no navegador para não se perder ao sair da tela.
const QUOTE_TTL_MS = 12 * 60 * 60 * 1000;
interface SavedQuote {
  quote: QuoteResponse;
  selected: number[];
  at: number;
}
const quoteKey = (orderId: string) => `superfrete-quote:${orderId}`;

function loadQuote(orderId: string): SavedQuote | null {
  try {
    const saved = JSON.parse(localStorage.getItem(quoteKey(orderId)) ?? 'null') as SavedQuote | null;
    if (!saved || Date.now() - saved.at > QUOTE_TTL_MS) return null;
    return saved;
  } catch {
    return null;
  }
}

function saveQuote(orderId: string, value: SavedQuote | null) {
  try {
    if (value) localStorage.setItem(quoteKey(orderId), JSON.stringify(value));
    else localStorage.removeItem(quoteKey(orderId));
  } catch {
    // Sem armazenamento disponível: a cotação vale só enquanto a tela estiver aberta.
  }
}

/** Equipe: cota na SuperFrete e envia as opções marcadas para o cliente escolher. */
export function SuperFreteQuotePanel({ orderId, onDone }: { orderId: string; onDone: () => Promise<unknown> }) {
  const settings = useSettings();
  const pct = settings.number('freight.subsidy_pct', 30);
  const offered = useFreightOptions(orderId);
  const rejections = useFreightRejections(orderId);
  const [discount, setDiscount] = useState<string>('');
  const effectivePct = discount.trim() === '' ? pct : Number(discount.replace(',', '.'));
  const discountValid = Number.isFinite(effectivePct) && effectivePct >= 0 && effectivePct <= 100;
  const [saved] = useState(() => loadQuote(orderId));
  const [quote, setQuoteState] = useState<QuoteResponse | null>(saved?.quote ?? null);
  const [quotedAt, setQuotedAt] = useState<number | null>(saved?.at ?? null);
  const [selected, setSelectedState] = useState<Set<number>>(new Set(saved?.selected ?? []));

  function setQuote(next: QuoteResponse | null, nextSelected = new Set<number>()) {
    const at = Date.now();
    setQuoteState(next);
    setSelectedState(nextSelected);
    setQuotedAt(next ? at : null);
    saveQuote(orderId, next ? { quote: next, selected: [...nextSelected], at } : null);
  }

  function setSelected(next: Set<number>) {
    setSelectedState(next);
    if (quote && quotedAt) saveQuote(orderId, { quote, selected: [...next], at: quotedAt });
  }
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function runQuote() {
    setLoading(true);
    setError(null);
    try {
      const result = await api<QuoteResponse>(`/api/staff/orders/${orderId}/freight-quote`, { method: 'POST', body: {} });
      setQuote(result, new Set(result.options.map((o) => o.service_id)));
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
      await rpc('publish_freight_options', { p_order: orderId, p_options: options, p_subsidy_pct: effectivePct });
      toast.success(`${options.length} ${options.length === 1 ? 'opção enviada' : 'opções enviadas'} ao cliente.`);
      setQuote(null);
      setDiscount('');
      await Promise.all([offered.refetch(), rejections.refetch(), onDone()]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  }

  const waiting = (offered.data ?? []).filter((o) => o.status === 'offered');

  const lastOfferAt = waiting.reduce<string | null>((max, o) => (!max || o.created_at > max ? o.created_at : max), null);

  return (
    <div className="space-y-4">
      <FreightRejectionNotice orderId={orderId} after={lastOfferAt} />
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
          {quotedAt && <p className="text-xs text-muted-foreground">Cotado em {formatDateTime(new Date(quotedAt).toISOString())}.</p>}
          {quote.environment === 'sandbox' && (
            <p className="text-xs text-warning">Ambiente de testes da SuperFrete: os valores servem só para validar o fluxo.</p>
          )}
          {quote.options.length === 0 ? (
            <p className="text-sm text-warning">Nenhum serviço disponível para esta caixa. Confira peso e medidas ou cote manualmente.</p>
          ) : (
            <ul className="divide-y border">
              {quote.options.map((o) => {
                const split = splitFreight(o.total_cents, discountValid ? effectivePct : pct);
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
          <label className="flex flex-wrap items-center gap-2 text-sm">
            <span>Desconto da empresa no frete (%)</span>
            <input
              type="number"
              min={0}
              max={100}
              step={1}
              inputMode="decimal"
              value={discount}
              placeholder={String(pct)}
              onChange={(e) => setDiscount(e.target.value)}
              className="h-8 w-20 border bg-background px-2 text-sm tabular"
              aria-label="Desconto da empresa no frete"
            />
            <span className="text-xs text-muted-foreground">Padrão {pct}%. Aumente quando o cliente recusar pelo valor.</span>
          </label>
          {!discountValid && <p className="text-xs text-destructive">Informe um desconto entre 0 e 100%.</p>}
          {quote.unavailable.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Indisponíveis: {quote.unavailable.map((u) => `${u.service_name} (${u.reason})`).join('; ')}.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <SubmitButton pending={sending} disabled={selected.size === 0 || !discountValid} onClick={() => void send()}>
              Enviar {selected.size} {selected.size === 1 ? 'opção' : 'opções'} ao cliente
            </SubmitButton>
            <Button variant="outline" disabled={loading} onClick={() => void runQuote()}>
              Cotar de novo
            </Button>
            <Button variant="ghost" onClick={() => setQuote(null)}>
              Descartar cotação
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
export function ChooseFreightOption({ orderId, options, onDone }: { orderId: string; options: FreightOptionRow[]; onDone: () => Promise<unknown> }) {
  const [selected, setSelected] = useState<string>(options[0]?.id ?? '');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const settings = useSettings();
  const pct = Number(options[0]?.subsidy_pct ?? settings.number('freight.subsidy_pct', 30));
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
      <div className="flex flex-wrap gap-2">
        <SubmitButton pending={pending} disabled={!selected} onClick={() => void choose()}>
          Escolher este frete
        </SubmitButton>
        <RejectFreightButton orderId={orderId} onDone={onDone} />
      </div>
      <p className="text-xs text-muted-foreground">Ao escolher, o pagamento fica disponível por {hours} horas.</p>
    </div>
  );
}

/** Cliente: recusa o frete informando o motivo. A equipe revisa e pode reenviar com desconto maior. */
export function RejectFreightButton({ orderId, onDone }: { orderId: string; onDone: () => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<FreightRejectReason | ''>('');
  const [note, setNote] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const client = useQueryClient();

  async function submit() {
    setPending(true);
    setError(null);
    try {
      await rpc('reject_freight', { p_order: orderId, p_reason: reason, p_note: note.trim() || null });
      toast.success('Recusa enviada. A equipe vai revisar o frete.');
      setOpen(false);
      await Promise.all([client.invalidateQueries({ queryKey: ['freight-rejections', orderId] }), client.invalidateQueries({ queryKey: ['freight-options', orderId] }), onDone()]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(value) => !pending && setOpen(value)}>
      <DialogTrigger asChild>
        <Button variant="outline">Recusar frete</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Recusar frete</DialogTitle>
          <DialogDescription>Conte o motivo. A equipe revisa e pode enviar uma nova proposta.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <label className="block space-y-1.5 text-sm">
            <span>Motivo</span>
            <select value={reason} onChange={(e) => setReason(e.target.value as FreightRejectReason)} className="h-9 w-full border bg-background px-2 text-sm">
              <option value="" disabled>
                Selecione…
              </option>
              {(Object.keys(REJECT_REASON_LABEL) as FreightRejectReason[]).map((key) => (
                <option key={key} value={key}>
                  {REJECT_REASON_LABEL[key]}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1.5 text-sm">
            <span>{reason === 'other' ? 'Qual o motivo?' : 'Comentário (opcional)'}</span>
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={500} />
          </label>
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" disabled={pending} onClick={() => setOpen(false)}>
            Voltar
          </Button>
          <SubmitButton pending={pending} disabled={!reason || (reason === 'other' && !note.trim())} onClick={() => void submit()}>
            Enviar recusa
          </SubmitButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
