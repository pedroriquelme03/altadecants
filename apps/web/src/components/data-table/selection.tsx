import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';
import type { SelectionState } from './use-row-selection';

/** Caixa "selecionar todos" das linhas visíveis, com estado parcial. */
export function SelectAllCheckbox({ state, onChange, label = 'Selecionar todos desta página', className }: { state: SelectionState; onChange: (selected: boolean) => void; label?: string; className?: string }) {
  return (
    <Checkbox
      className={className}
      checked={state === 'all' ? true : state === 'some' ? 'indeterminate' : false}
      // Parcial ou vazio marca todos; só desmarca quando todos já estão marcados.
      onCheckedChange={() => onChange(state !== 'all')}
      aria-label={label}
    />
  );
}

/**
 * Barra fixa no rodapé com a contagem e as ações em lote. Aparece só com algo selecionado.
 * Respeita o menu lateral dos painéis (lg:left-60).
 */
export function BulkActionBar({ count, onClear, children, itemLabel = ['item selecionado', 'itens selecionados'] }: { count: number; onClear: () => void; children?: ReactNode; itemLabel?: [string, string] }) {
  if (count === 0) return null;
  return (
    <div role="region" aria-label="Ações para os itens selecionados" className="fixed inset-x-0 bottom-0 z-30 border-t bg-popover/95 backdrop-blur lg:left-60">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 md:px-8">
        <p className="tabular text-sm" aria-live="polite">
          {count} {count === 1 ? itemLabel[0] : itemLabel[1]}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {children}
          <Button variant="ghost" size="sm" onClick={onClear}>
            <X className="size-4" /> Limpar seleção
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Espaço no fim da página para a barra fixa não cobrir a última linha nem a paginação. */
export function BulkActionSpacer({ active, className }: { active: boolean; className?: string }) {
  return active ? <div aria-hidden className={cn('h-24', className)} /> : null;
}
