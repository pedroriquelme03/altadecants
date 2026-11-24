import { keepPreviousData, type QueryKey, useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';

export const PAGE_SIZES = [10, 25, 50, 100] as const;

export interface Pagination {
  /** Página atual, começando em 1. */
  page: number;
  pageSize: number;
  /** Intervalo inclusivo de linhas para o `.range()` do Supabase. */
  from: number;
  to: number;
  setPage: (page: number) => void;
  setPageSize: (size: number) => void;
}

/**
 * Página e tamanho da página guardados na URL (`?pagina=2&por=25`), para que voltar no navegador
 * ou compartilhar o link mantenha a posição. Use `param` diferente se houver duas listas na mesma tela.
 * Quando `resetKey` muda (filtros, busca), volta para a primeira página.
 */
export function usePagination({ defaultPageSize = 25, param = 'pagina', resetKey }: { defaultPageSize?: number; param?: string; resetKey?: unknown } = {}): Pagination {
  const [params, setParams] = useSearchParams();
  const sizeParam = param === 'pagina' ? 'por' : `${param}-por`;

  const rawSize = Number(params.get(sizeParam));
  const pageSize = (PAGE_SIZES as readonly number[]).includes(rawSize) ? rawSize : defaultPageSize;
  const rawPage = Number(params.get(param));
  const page = Number.isInteger(rawPage) && rawPage > 1 ? rawPage : 1;

  const update = useCallback(
    (changes: Record<string, number | null>) =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          for (const [key, value] of Object.entries(changes)) {
            if (value === null) next.delete(key);
            else next.set(key, String(value));
          }
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );

  const setPage = useCallback((next: number) => update({ [param]: next > 1 ? next : null }), [update, param]);
  const setPageSize = useCallback(
    (size: number) => update({ [sizeParam]: size === defaultPageSize ? null : size, [param]: null }),
    [update, sizeParam, param, defaultPageSize],
  );

  // Filtro novo: o resultado muda, então a página anterior deixa de fazer sentido.
  const serializedReset = JSON.stringify(resetKey ?? null);
  const previousReset = useRef(serializedReset);
  useEffect(() => {
    if (previousReset.current === serializedReset) return;
    previousReset.current = serializedReset;
    setPage(1);
  }, [serializedReset, setPage]);

  return useMemo(
    () => ({ page, pageSize, from: (page - 1) * pageSize, to: page * pageSize - 1, setPage, setPageSize }),
    [page, pageSize, setPage, setPageSize],
  );
}

export interface PageResult<T> {
  rows: T[];
  total: number;
}

type PageResponse = PromiseLike<{ data: unknown; error: { message: string } | null; count: number | null }>;

/**
 * Busca só a página atual no banco. `fetchPage` monta a consulta com `{ count: 'exact' }` no select
 * e aplica `.range(from, to)`. A página anterior continua na tela enquanto a próxima carrega.
 */
export function usePagedQuery<T>(
  queryKey: QueryKey,
  pagination: Pagination,
  fetchPage: (range: { from: number; to: number }) => PageResponse,
  options: { enabled?: boolean } = {},
) {
  const { page, pageSize, from, to, setPage } = pagination;
  const query = useQuery({
    queryKey: [...queryKey, 'page', page, pageSize],
    enabled: options.enabled,
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<PageResult<T>> => {
      const { data, error, count } = await fetchPage({ from, to });
      if (error) throw new Error(error.message);
      return { rows: (data ?? []) as T[], total: count ?? 0 };
    },
  });

  // Página além do fim (registros apagados, link antigo): vai para a última página que existe.
  const total = query.data?.total;
  useEffect(() => {
    if (total === undefined || query.isPlaceholderData) return;
    const last = Math.max(1, Math.ceil(total / pageSize));
    if (page > last) setPage(last);
  }, [total, page, pageSize, setPage, query.isPlaceholderData]);

  return query;
}
