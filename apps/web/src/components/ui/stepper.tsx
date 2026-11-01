// Adaptado de 21st.dev — sean0205/stepper (versão somente leitura, usada na linha do tempo dos pedidos)
import { Check } from 'lucide-react';
import * as React from 'react';
import { cn } from '@/lib/utils';

type StepState = 'completed' | 'active' | 'inactive';

export function Stepper({ className, children }: React.ComponentProps<'ol'>) {
  return <ol className={cn('flex flex-col', className)}>{children}</ol>;
}

interface StepperItemProps {
  state: StepState;
  title: React.ReactNode;
  description?: React.ReactNode;
  last?: boolean;
}

export function StepperItem({ state, title, description, last }: StepperItemProps) {
  return (
    <li className="relative flex gap-3 pb-6 last:pb-0" aria-current={state === 'active' ? 'step' : undefined}>
      {!last && (
        <span aria-hidden className={cn('absolute top-6 bottom-0 left-[11px] w-px', state === 'completed' ? 'bg-primary' : 'bg-border')} />
      )}
      <span
        className={cn(
          'relative z-10 flex size-6 shrink-0 items-center justify-center rounded-full border text-xs',
          state === 'completed' && 'border-primary bg-primary text-primary-foreground',
          state === 'active' && 'border-primary text-primary shadow-[0_0_0_4px_color-mix(in_srgb,var(--primary)_18%,transparent)]',
          state === 'inactive' && 'border-input bg-background',
        )}
      >
        {state === 'completed' ? <Check className="size-3.5" /> : state === 'active' ? <span className="size-2 rounded-full bg-primary" /> : null}
      </span>
      <div className="mt-0.5 min-w-0">
        <p className={cn('text-sm leading-tight', state === 'inactive' ? 'text-muted-foreground' : 'font-medium')}>{title}</p>
        {description && <p className="tabular mt-1 text-xs text-muted-foreground">{description}</p>}
      </div>
    </li>
  );
}
