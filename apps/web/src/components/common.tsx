import { CUSTOMER_STATUS_LABEL, type DeliveryMethod, type OrderStatus, orderStatusLabel } from '@alta/shared';
import type { UseQueryResult } from '@tanstack/react-query';
import { AlertTriangle, Inbox, Loader2 } from 'lucide-react';
import { type ComponentProps, type ReactNode, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

export function PageHeader({ eyebrow, title, description, actions }: { eyebrow?: string; title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-8 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
      <div>
        {eyebrow && <p className="eyebrow mb-2">{eyebrow}</p>}
        <h1 className="display text-3xl md:text-4xl">{title}</h1>
        {description && <p className="mt-2 max-w-2xl text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

export function LoadingState({ rows = 4, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn('space-y-3', className)} role="status" aria-label="Carregando">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-14 w-full bg-card" />
      ))}
    </div>
  );
}

export function EmptyState({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 border border-dashed py-14 px-6 text-center">
      <Inbox className="size-6 text-muted-foreground" />
      <p className="font-medium">{title}</p>
      {description && <p className="max-w-md text-sm text-muted-foreground">{description}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message?: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 border border-destructive/40 py-12 px-6 text-center" role="alert">
      <AlertTriangle className="size-6 text-destructive" />
      <p className="font-medium">Não foi possível carregar estas informações.</p>
      {message && <p className="max-w-md text-sm text-muted-foreground">{message}</p>}
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          Tentar novamente
        </Button>
      )}
    </div>
  );
}

/** Trata carregamento, erro e vazio de forma uniforme em todas as listagens. */
export function QueryState<T>({
  query,
  empty,
  isEmpty,
  rows,
  children,
}: {
  query: UseQueryResult<T>;
  empty?: ReactNode;
  isEmpty?: (data: T) => boolean;
  rows?: number;
  children: (data: T) => ReactNode;
}) {
  if (query.isLoading) return <LoadingState rows={rows} />;
  if (query.isError) return <ErrorState message={(query.error as Error).message} onRetry={() => query.refetch()} />;
  if (query.data === undefined) return null;
  const emptyCheck = isEmpty ?? ((d: T) => Array.isArray(d) && d.length === 0);
  if (emptyCheck(query.data) && empty) return <>{empty}</>;
  return <>{children(query.data)}</>;
}

const ORDER_TONE: Record<OrderStatus, string> = {
  requested: 'border-input text-foreground',
  picking: 'border-input text-foreground',
  awaiting_quote: 'border-input text-foreground',
  awaiting_payment: 'border-warning/60 text-warning',
  payment_review: 'border-warning/60 text-warning',
  paid: 'border-primary/60 text-primary',
  label_issued: 'border-primary/60 text-primary',
  posted: 'border-primary/60 text-gold-light',
  delivered: 'border-success/60 text-success',
  cancelled: 'border-destructive/50 text-destructive',
};

export function OrderStatusBadge({ status, method }: { status: OrderStatus; method?: DeliveryMethod }) {
  return (
    <Badge variant="outline" className={cn('rounded-sm font-normal whitespace-nowrap', ORDER_TONE[status])}>
      {orderStatusLabel(status, method)}
    </Badge>
  );
}

const CUSTOMER_TONE: Record<string, string> = {
  approved: 'border-success/60 text-success',
  pending_approval: 'border-warning/60 text-warning',
  correction_requested: 'border-warning/60 text-warning',
  rejected: 'border-destructive/50 text-destructive',
  blocked: 'border-destructive/50 text-destructive',
};

export function CustomerStatusBadge({ status }: { status: string }) {
  return (
    <Badge variant="outline" className={cn('rounded-sm font-normal whitespace-nowrap', CUSTOMER_TONE[status])}>
      {CUSTOMER_STATUS_LABEL[status] ?? status}
    </Badge>
  );
}

export function SoftBadge({ children, tone }: { children: ReactNode; tone?: 'ok' | 'warn' | 'bad' }) {
  return (
    <Badge
      variant="outline"
      className={cn(
        'rounded-sm font-normal whitespace-nowrap',
        tone === 'ok' && 'border-success/60 text-success',
        tone === 'warn' && 'border-warning/60 text-warning',
        tone === 'bad' && 'border-destructive/50 text-destructive',
      )}
    >
      {children}
    </Badge>
  );
}

export function StatCard({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: string; tone?: 'warn' | 'bad' }) {
  return (
    <div className="border bg-card p-5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn('tabular mt-2 text-2xl', tone === 'warn' && 'text-warning', tone === 'bad' && 'text-destructive')}>{value}</p>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function Field({ label, error, hint, className, children, id }: { label: string; error?: string; hint?: string; className?: string; children: ReactNode; id?: string }) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && !error && <p className="text-xs text-muted-foreground">{hint}</p>}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

export function TextField({ label, error, hint, id, className, ...props }: { label: string; error?: string; hint?: string } & ComponentProps<typeof Input>) {
  const fieldId = id ?? props.name;
  return (
    <Field label={label} error={error} hint={hint} id={fieldId} className={className}>
      <Input id={fieldId} aria-invalid={Boolean(error)} {...props} />
    </Field>
  );
}

export function SubmitButton({ pending, children, ...props }: { pending?: boolean } & ComponentProps<typeof Button>) {
  return (
    <Button disabled={pending || props.disabled} {...props}>
      {pending && <Loader2 className="size-4 animate-spin" />}
      {children}
    </Button>
  );
}

export function NativeSelect({ className, ...props }: ComponentProps<'select'>) {
  return (
    <select
      className={cn('h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring [&>option]:bg-popover', className)}
      {...props}
    />
  );
}

export interface ActionField {
  name: string;
  label: string;
  type?: 'text' | 'textarea' | 'number' | 'url' | 'money';
  required?: boolean;
  placeholder?: string;
  defaultValue?: string;
  hint?: string;
}

/** Diálogo padrão de ação: coleta os campos, executa a regra e mostra o resultado. */
export function ActionDialog({
  trigger,
  title,
  description,
  fields = [],
  submitLabel,
  destructive,
  onSubmit,
  successMessage,
}: {
  trigger: ReactNode;
  title: string;
  description?: ReactNode;
  fields?: ActionField[];
  submitLabel: string;
  destructive?: boolean;
  onSubmit: (values: Record<string, string>) => Promise<unknown>;
  successMessage?: string;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const values = Object.fromEntries(fields.map((f) => [f.name, String(data.get(f.name) ?? '').trim()]));
    setPending(true);
    setError(null);
    try {
      await onSubmit(values);
      setOpen(false);
      if (successMessage) toast.success(successMessage);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <span
        className="contents"
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        {trigger}
      </span>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="display text-2xl">{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            {fields.map((field) =>
              field.type === 'textarea' ? (
                <Field key={field.name} label={field.label} id={field.name} hint={field.hint}>
                  <Textarea id={field.name} name={field.name} required={field.required} placeholder={field.placeholder} defaultValue={field.defaultValue} />
                </Field>
              ) : (
                <TextField
                  key={field.name}
                  name={field.name}
                  label={field.label}
                  hint={field.hint}
                  type={field.type === 'money' ? 'text' : (field.type ?? 'text')}
                  inputMode={field.type === 'money' ? 'decimal' : undefined}
                  required={field.required}
                  placeholder={field.placeholder}
                  defaultValue={field.defaultValue}
                />
              ),
            )}
            {error && (
              <p className="text-sm text-destructive" role="alert">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                Voltar
              </Button>
              <SubmitButton type="submit" pending={pending} variant={destructive ? 'destructive' : 'default'}>
                {submitLabel}
              </SubmitButton>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function KeyValue({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b py-2.5 text-sm last:border-b-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}

export function Panel({ title, actions, children, className }: { title?: string; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('border bg-card p-5', className)}>
      {(title || actions) && (
        <div className="mb-4 flex items-center justify-between gap-3">
          {title && <h2 className="display text-xl text-gold-light">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function formatAddress(a: { street: string; number: string; complement?: string | null; neighborhood: string; city: string; state: string; cep: string }) {
  return [`${a.street}, ${a.number}${a.complement ? ` — ${a.complement}` : ''}`, a.neighborhood, `${a.city}/${a.state}`, `CEP ${a.cep.replace(/^(\d{5})(\d{3})$/, '$1-$2')}`].join(' · ');
}
