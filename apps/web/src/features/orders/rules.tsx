import { formatDateTime, formatMoney } from '@alta/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { SubmitButton } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { must, rpc, supabase } from '@/lib/client';
import { useSettings } from '@/lib/settings';
import type { OrderRow } from '@/lib/types';

/**
 * Cliente: as regras do envio aparecem em popup sempre que a página de um pedido em andamento é aberta.
 * Cada aceite fica registrado no histórico do cliente.
 */
export function ShipmentRulesDialog({ order, onDone }: { order: OrderRow; onDone: () => Promise<unknown> }) {
  const navigate = useNavigate();
  const active = !['posted', 'delivered', 'cancelled'].includes(order.status);
  const [open, setOpen] = useState(active);
  const [agree, setAgree] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const text = useQuery({
    queryKey: ['shipment-rules-text'],
    enabled: open,
    queryFn: () => rpc<string>('shipment_rules_text'),
  });

  async function accept() {
    setPending(true);
    setError(null);
    try {
      await rpc('accept_shipment_rules', { p_order: order.id, p_accept: true });
      setOpen(false);
      await onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open}>
      <DialogContent showCloseButton={false} onEscapeKeyDown={(e) => e.preventDefault()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Regras do envio</DialogTitle>
          <DialogDescription>Pedido {order.number}. Leia e confirme para continuar.</DialogDescription>
        </DialogHeader>
        <p className="text-sm leading-relaxed">{text.data ?? 'Carregando as regras…'}</p>
        <label className="flex items-start gap-3 text-sm">
          <Checkbox checked={agree} onCheckedChange={(c) => setAgree(c === true)} className="mt-0.5" />
          <span>Li as regras e estou de acordo.</span>
        </label>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={() => navigate('/portal/envios')}>
            Voltar aos meus envios
          </Button>
          <SubmitButton pending={pending} disabled={!agree || !text.data} onClick={() => void accept()}>
            Li e aceito
          </SubmitButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Cliente: aviso de valor ao clicar em Solicitar envio (cobertura acima do limite e análise da produção). */
export function useValueNotice(total: number) {
  const settings = useSettings();
  const coverageLimit = settings.number('coverage.limit_cents', 100000);
  const reviewLimit = settings.number('review.limit_cents', 200000);
  return {
    needed: total > coverageLimit,
    review: total > reviewLimit,
    coverageText: settings.text('coverage.text'),
    reviewText: settings.text('review.text'),
  };
}

export function ValueNoticeDialog({
  open,
  total,
  pending,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  total: number;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const notice = useValueNotice(total);
  const [agree, setAgree] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(value) => !value && !pending && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{notice.review ? 'Pedido de valor alto' : 'Aviso sobre o valor do envio'}</DialogTitle>
          <DialogDescription>
            Valor dos produtos deste envio: <span className="tabular text-foreground">{formatMoney(total)}</span>
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm leading-relaxed">
          {notice.coverageText && <p>{notice.coverageText}</p>}
          {notice.review && <p className="border border-warning/50 p-3">{notice.reviewText}</p>}
        </div>
        <label className="flex items-start gap-3 text-sm">
          <Checkbox checked={agree} onCheckedChange={(c) => setAgree(c === true)} className="mt-0.5" />
          <span>Estou ciente e concordo.</span>
        </label>
        <DialogFooter>
          <Button variant="ghost" disabled={pending} onClick={onCancel}>
            Voltar e dividir o envio
          </Button>
          <SubmitButton pending={pending} disabled={!agree} onClick={onConfirm}>
            Concordo, solicitar envio
          </SubmitButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface RuleAcceptanceRow {
  id: string;
  order_id: string | null;
  kind: 'shipment_rules' | 'coverage' | 'high_value';
  text: string;
  text_version: string | null;
  accepted_at: string;
  orders: { number: string } | null;
}

const KIND_LABEL: Record<RuleAcceptanceRow['kind'], string> = {
  shipment_rules: 'Regras do envio',
  coverage: 'Aviso de cobertura (acima do limite)',
  high_value: 'Aviso de análise da produção',
};

/** Equipe: histórico de aceites do cliente, de um pedido ou de todos. */
export function RuleAcceptances({ customerId, orderId }: { customerId?: string; orderId?: string }) {
  const query = useQuery({
    queryKey: ['rule-acceptances', customerId ?? null, orderId ?? null],
    queryFn: async () => {
      let q = supabase.from('rule_acceptances').select('id, order_id, kind, text, text_version, accepted_at, orders(number)').order('accepted_at', { ascending: false }).limit(200);
      if (customerId) q = q.eq('customer_id', customerId);
      if (orderId) q = q.eq('order_id', orderId);
      return must(await q) as unknown as RuleAcceptanceRow[];
    },
  });
  if (query.isLoading) return <p className="text-sm text-muted-foreground">Carregando…</p>;
  const rows = query.data ?? [];
  if (!rows.length) return <p className="text-sm text-muted-foreground">Nenhum aceite registrado.</p>;
  return (
    <ul className="divide-y text-sm">
      {rows.map((row) => (
        <li key={row.id} className="py-2">
          <details>
            <summary className="flex cursor-pointer flex-wrap justify-between gap-2">
              <span>
                {KIND_LABEL[row.kind]}
                {!orderId && row.orders?.number ? <span className="text-muted-foreground"> · {row.orders.number}</span> : null}
              </span>
              <span className="tabular text-xs text-muted-foreground">{formatDateTime(row.accepted_at)}</span>
            </summary>
            <p className="mt-2 text-xs text-muted-foreground">
              {row.text}
              {row.text_version ? ` (versão ${row.text_version})` : ''}
            </p>
          </details>
        </li>
      ))}
    </ul>
  );
}
