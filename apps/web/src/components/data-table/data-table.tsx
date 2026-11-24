import type { ReactNode } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { SelectAllCheckbox } from './selection';
import type { RowSelection } from './use-row-selection';

export interface DataColumn<T> {
  id: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  /** Classes da célula e do cabeçalho na tabela (ex.: 'text-right'). */
  className?: string;
  /**
   * No celular, cada linha vira um cartão. `primary` é o título do cartão; as demais aparecem como
   * "rótulo: valor" (o rótulo é `mobileLabel` ou o cabeçalho). `mobileLabel: null` mostra só o valor,
   * na linha inteira (botões de ação). `hideOnMobile` omite a coluna no cartão.
   */
  primary?: boolean;
  mobileLabel?: string | null;
  hideOnMobile?: boolean;
}

/**
 * Tabela padrão das listagens: coluna de seleção opcional e, abaixo de md, lista de cartões
 * (sem rolagem horizontal no celular). Carregamento, erro e vazio ficam com quem chama (QueryState).
 */
export function DataTable<T>({
  rows,
  columns,
  getRowId,
  selection,
  rowLabel,
  rowClassName,
  className,
}: {
  rows: T[];
  columns: DataColumn<T>[];
  getRowId: (row: T) => string | number;
  selection?: RowSelection<T>;
  /** Nome da linha para leitores de tela ("Selecionar pedido AD-1001"). */
  rowLabel?: (row: T) => string;
  rowClassName?: (row: T) => string | undefined;
  className?: string;
}) {
  const pageState = selection?.stateOf(rows) ?? 'none';
  const primary = columns.find((c) => c.primary) ?? columns[0];
  const details = columns.filter((c) => c !== primary && !c.hideOnMobile);
  const label = (row: T) => `Selecionar ${rowLabel?.(row) ?? 'linha'}`;

  return (
    <div className={className}>
      {/* Tabela: tablet e desktop */}
      <div className="hidden border md:block">
        <Table>
          <TableHeader>
            <TableRow>
              {selection && (
                <TableHead className="w-10 pl-3">
                  <SelectAllCheckbox state={pageState} onChange={(value) => selection.setMany(rows, value)} />
                </TableHead>
              )}
              {columns.map((column) => (
                <TableHead key={column.id} className={column.className}>
                  {column.header}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => {
              const checked = selection?.isSelected(row) ?? false;
              return (
                <TableRow key={getRowId(row)} data-state={checked ? 'selected' : undefined} className={rowClassName?.(row)}>
                  {selection && (
                    <TableCell className="w-10 pl-3">
                      <Checkbox checked={checked} onCheckedChange={(value) => selection.toggle(row, value === true)} aria-label={label(row)} />
                    </TableCell>
                  )}
                  {columns.map((column) => (
                    <TableCell key={column.id} className={column.className}>
                      {column.cell(row)}
                    </TableCell>
                  ))}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      {/* Cartões: celular */}
      <div className="md:hidden">
        {selection && rows.length > 0 && (
          <label className="mb-2 flex items-center gap-3 px-1 text-sm text-muted-foreground">
            <SelectAllCheckbox state={pageState} onChange={(value) => selection.setMany(rows, value)} />
            Selecionar todos desta página
          </label>
        )}
        <ul className="divide-y border">
          {rows.map((row) => {
            const checked = selection?.isSelected(row) ?? false;
            return (
              <li key={getRowId(row)} className={cn('flex gap-3 p-3', checked && 'bg-muted', rowClassName?.(row))}>
                {selection && <Checkbox className="mt-1" checked={checked} onCheckedChange={(value) => selection.toggle(row, value === true)} aria-label={label(row)} />}
                <div className="min-w-0 flex-1 space-y-1.5">
                  {primary && <div className="min-w-0 break-words font-medium">{primary.cell(row)}</div>}
                  {details.length > 0 && (
                    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                      {details.map((column) =>
                        column.mobileLabel === null ? (
                          <dd key={column.id} className="col-span-2 min-w-0 text-right">
                            {column.cell(row)}
                          </dd>
                        ) : (
                          <div key={column.id} className="contents">
                            <dt className="text-muted-foreground">{column.mobileLabel ?? column.header}</dt>
                            <dd className="min-w-0 break-words text-right">{column.cell(row)}</dd>
                          </div>
                        ),
                      )}
                    </dl>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
