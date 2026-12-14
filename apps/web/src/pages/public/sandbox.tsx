import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { SubmitButton } from '@/components/common';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/client';

/** Checkout simulado: usado em desenvolvimento e em produção com PAYMENT_TEST_MODE, enquanto a InfinitePay não está ligada. */
export default function SandboxCheckoutPage() {
  const [params] = useSearchParams();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nsu = params.get('nsu') ?? '';

  async function pay(method: 'pix' | 'credit_card') {
    setPending(true);
    setError(null);
    try {
      const { redirect_url: url } = await api<{ redirect_url: string }>('/api/sandbox/pay', { body: { nsu, method } });
      window.location.assign(url);
    } catch (e) {
      setError((e as Error).message);
      setPending(false);
    }
  }

  return (
    <div className="flex min-h-svh items-center justify-center p-4">
      <div className="max-w-md border border-warning/60 p-8">
        <p className="eyebrow text-warning">Ambiente de testes</p>
        <h1 className="display mt-3 text-3xl">Simular pagamento</h1>
        <p className="mt-3 text-sm text-muted-foreground">Nenhum valor é cobrado. Quando a InfinitePay for ligada, o cliente vai para o checkout dela.</p>
        <p className="tabular mt-3 text-xs">{nsu}</p>
        {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
        <div className="mt-6 flex flex-wrap gap-2">
          <SubmitButton pending={pending} onClick={() => void pay('pix')}>
            Simular Pix
          </SubmitButton>
          <Button variant="outline" disabled={pending} onClick={() => void pay('credit_card')}>
            Simular cartão
          </Button>
        </div>
      </div>
    </div>
  );
}
