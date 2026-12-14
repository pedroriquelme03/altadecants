import { formatMoney } from '@alta/shared';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink, Printer } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { SubmitButton } from '@/components/common';
import { api } from '@/lib/client';

export interface SuperFreteLabel {
  superfrete_id: string;
  service_id: number;
  status: 'pending' | 'released' | 'generated' | 'posted' | 'delivered' | 'canceled';
  price_cents: number;
  tracking: string | null;
  print_url: string | null;
  last_error: string | null;
}

export function useSuperFreteLabel(orderId: string, enabled = true) {
  return useQuery({
    queryKey: ['superfrete-label', orderId],
    enabled,
    queryFn: async () => (await api<{ label: SuperFreteLabel | null }>(`/api/staff/orders/${orderId}/superfrete-label`, { method: 'GET' })).label,
  });
}

/** Equipe: gera, paga (saldo da carteira SuperFrete) e registra a etiqueta do pedido pago. */
export function GenerateSuperFreteLabel({ orderId, onDone }: { orderId: string; onDone: () => Promise<unknown> }) {
  const label = useSuperFreteLabel(orderId);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function generate() {
    setPending(true);
    setError(null);
    try {
      const result = await api<{ label: SuperFreteLabel; registered: boolean }>(`/api/staff/orders/${orderId}/superfrete-label`, { method: 'POST', body: {} });
      await label.refetch();
      if (result.registered) {
        toast.success('Etiqueta gerada e registrada no pedido.');
        await onDone();
      } else {
        toast.warning('Etiqueta criada na SuperFrete, mas ainda não foi paga.');
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }

  const current = label.data;
  const waitingPayment = current?.status === 'pending';

  return (
    <div className="space-y-3">
      {waitingPayment ? (
        <div className="border border-warning/50 p-3 text-sm">
          <p className="font-medium">Etiqueta criada na SuperFrete ({formatMoney(current.price_cents)}), aguardando pagamento.</p>
          {current.last_error && <p className="mt-1 text-warning">{current.last_error}</p>}
          <p className="mt-1 text-muted-foreground">Recarregue a carteira ou pague a etiqueta no app da SuperFrete e clique de novo abaixo para concluir.</p>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Gera a etiqueta do serviço escolhido pelo cliente, paga com o saldo da carteira da SuperFrete e já registra no pedido.</p>
      )}
      <SubmitButton pending={pending} onClick={() => void generate()}>
        <Printer className="size-4" /> {waitingPayment ? 'Já paguei: concluir etiqueta' : 'Gerar etiqueta na SuperFrete'}
      </SubmitButton>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

/** Mostra o PDF e o rastreio da etiqueta gerada pela SuperFrete. */
export function SuperFreteLabelSummary({ orderId }: { orderId: string }) {
  const label = useSuperFreteLabel(orderId);
  const current = label.data;
  if (!current || current.status === 'pending' || current.status === 'canceled') return null;
  return (
    <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 border bg-background p-3 text-sm">
      {current.print_url && (
        <a href={current.print_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-primary underline-offset-4 hover:underline">
          <ExternalLink className="size-4" /> Imprimir etiqueta (PDF)
        </a>
      )}
      <span className="text-muted-foreground">Custo {formatMoney(current.price_cents)}</span>
      <span className="text-muted-foreground">Rastreio: {current.tracking ?? 'gerado pela transportadora após o pagamento'}</span>
    </div>
  );
}
