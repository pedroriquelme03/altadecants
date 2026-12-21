import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { SubmitButton } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useAuth } from '@/lib/auth';
import { rpc } from '@/lib/client';

interface AccountRule {
  kind: string;
  title: string;
  text: string;
  version: string | null;
}

/** Regras aceitas ao criar a conta. O mesmo texto é gravado no histórico de aceites. */
export function useAccountRules() {
  return useQuery({ queryKey: ['account-rules'], queryFn: () => rpc<AccountRule[]>('account_rules') });
}

export function AccountRulesList() {
  const rules = useAccountRules();
  if (rules.isError) {
    return (
      <p className="border border-destructive/40 p-3 text-sm text-destructive" role="alert">
        Não foi possível carregar as regras.{' '}
        <button type="button" className="underline" onClick={() => void rules.refetch()}>
          Tentar de novo
        </button>
      </p>
    );
  }
  if (!rules.data) return <p className="text-sm text-muted-foreground">Carregando as regras…</p>;
  return (
    <ul className="space-y-3 border p-4 text-sm leading-relaxed">
      {rules.data.map((rule) => (
        <li key={rule.kind}>
          <strong className="block font-semibold">{rule.title}</strong>
          <span className="text-muted-foreground">{rule.text}</span>
        </li>
      ))}
    </ul>
  );
}

export function TermsLabel() {
  return (
    <span>
      Li e aceito todas as regras acima, os{' '}
      <Link to="/termos" target="_blank" className="text-primary underline">
        termos de uso
      </Link>{' '}
      e a{' '}
      <Link to="/privacidade" target="_blank" className="text-primary underline">
        política de privacidade
      </Link>
      .
    </span>
  );
}

/** Conta criada pela equipe: o cliente aceita termos e regras no primeiro acesso. */
export function FirstAccessRulesDialog() {
  const { customer, refresh, signOut } = useAuth();
  const rules = useAccountRules();
  const [agree, setAgree] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!customer || customer.terms_accepted_at) return null;

  async function accept() {
    setPending(true);
    setError(null);
    try {
      await rpc('accept_account_rules', { p_accept: true });
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open>
      <DialogContent showCloseButton={false} className="max-h-[92vh] overflow-y-auto" onEscapeKeyDown={(e) => e.preventDefault()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Regras da sua conta</DialogTitle>
          <DialogDescription>Leia e aceite para usar o portal.</DialogDescription>
        </DialogHeader>
        <AccountRulesList />
        <label className="flex items-start gap-3 text-sm">
          <Checkbox checked={agree} onCheckedChange={(c) => setAgree(c === true)} className="mt-0.5" />
          <TermsLabel />
        </label>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={() => void signOut()}>
            Sair
          </Button>
          <SubmitButton pending={pending} disabled={!agree || !rules.data} onClick={() => void accept()}>
            Li e aceito
          </SubmitButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
