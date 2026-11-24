import { ChevronLeft, ChevronRight } from 'lucide-react';
import { NativeSelect } from '@/components/common';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { PAGE_SIZES, type Pagination } from './use-paged-query';

/** Números exibidos: primeira, última e vizinhas da atual, com reticências nos saltos. */
function pageWindow(page: number, last: number): (number | 'gap')[] {
  const wanted = new Set([1, last, page - 1, page, page + 1].filter((p) => p >= 1 && p <= last));
  const sorted = [...wanted].sort((a, b) => a - b);
  const result: (number | 'gap')[] = [];
  sorted.forEach((p, i) => {
    if (i > 0 && p - sorted[i - 1]! > 1) result.push('gap');
    result.push(p);
  });
  return result;
}

const number = new Intl.NumberFormat('pt-BR');

/** Rodapé de paginação padrão das listagens. */
export function DataTablePagination({
  pagination,
  total,
  loading,
  className,
  itemLabel = 'registros',
}: {
  pagination: Pagination;
  total: number;
  /** Desabilita a navegação enquanto a próxima página carrega. */
  loading?: boolean;
  className?: string;
  /** Plural usado no resumo ("12 pedidos"). */
  itemLabel?: string;
}) {
  const { page, pageSize, setPage, setPageSize } = pagination;
  const last = Math.max(1, Math.ceil(total / pageSize));
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);

  return (
    <nav aria-label="Paginação" className={cn('mt-4 flex flex-col gap-3 text-sm sm:flex-row sm:items-center sm:justify-between', className)}>
      <p className="tabular text-muted-foreground" aria-live="polite">
        {total === 0 ? `Nenhum ${itemLabel.replace(/s$/, '')}` : `${number.format(first)}–${number.format(end)} de ${number.format(total)} ${itemLabel}`}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-muted-foreground">
          <span className="whitespace-nowrap">Por página</span>
          <NativeSelect className="h-8 w-auto" value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))} aria-label="Itens por página">
            {PAGE_SIZES.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </NativeSelect>
        </label>
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon" className="size-8" disabled={loading || page <= 1} onClick={() => setPage(page - 1)} aria-label="Página anterior">
            <ChevronLeft className="size-4" />
          </Button>
          {/* No celular, só o indicador; a partir de sm, os números. */}
          <span className="tabular px-2 text-muted-foreground sm:hidden">
            {page} / {last}
          </span>
          <span className="hidden items-center gap-1 sm:flex">
            {pageWindow(page, last).map((item, i) =>
              item === 'gap' ? (
                <span key={`gap-${i}`} className="px-1 text-muted-foreground" aria-hidden>
                  …
                </span>
              ) : (
                <Button
                  key={item}
                  variant={item === page ? 'default' : 'ghost'}
                  size="sm"
                  className="tabular h-8 min-w-8 px-2"
                  disabled={loading && item !== page}
                  aria-current={item === page ? 'page' : undefined}
                  aria-label={`Página ${item}`}
                  onClick={() => setPage(item)}
                >
                  {item}
                </Button>
              ),
            )}
          </span>
          <Button variant="outline" size="icon" className="size-8" disabled={loading || page >= last} onClick={() => setPage(page + 1)} aria-label="Próxima página">
            <ChevronRight className="size-4" />
          </Button>
        </div>
      </div>
    </nav>
  );
}
