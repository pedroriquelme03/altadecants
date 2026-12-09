import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export type SelectionState = 'all' | 'some' | 'none';

export interface RowSelection<T> {
  /** Linhas selecionadas, inclusive de outras páginas, na ordem em que foram marcadas. */
  rows: T[];
  count: number;
  isSelected: (row: T) => boolean;
  toggle: (row: T, selected?: boolean) => void;
  /** Marca ou desmarca um conjunto (ex.: a página atual). */
  setMany: (rows: T[], selected: boolean) => void;
  clear: () => void;
  /** Estado do "selecionar todos" para as linhas visíveis. */
  stateOf: (rows: T[]) => SelectionState;
}

/**
 * Seleção de linhas que sobrevive à troca de página. Guarda a linha inteira, para que as ações em
 * lote tenham os dados mesmo de linhas fora da página atual. Quando `resetKey` muda (filtros),
 * a seleção é limpa: o que estava marcado pode nem aparecer mais.
 */
export function useRowSelection<T>(getId: (row: T) => string | number, { resetKey }: { resetKey?: unknown } = {}): RowSelection<T> {
  const [selected, setSelected] = useState<Map<string | number, T>>(() => new Map());
  const idOf = useRef(getId);
  idOf.current = getId;

  const serializedReset = JSON.stringify(resetKey ?? null);
  const previousReset = useRef(serializedReset);
  useEffect(() => {
    if (previousReset.current === serializedReset) return;
    previousReset.current = serializedReset;
    setSelected(new Map());
  }, [serializedReset]);

  const toggle = useCallback((row: T, value?: boolean) => {
    setSelected((current) => {
      const id = idOf.current(row);
      const next = new Map(current);
      if (value ?? !next.has(id)) next.set(id, row);
      else next.delete(id);
      return next;
    });
  }, []);

  const setMany = useCallback((rows: T[], value: boolean) => {
    setSelected((current) => {
      const next = new Map(current);
      for (const row of rows) {
        const id = idOf.current(row);
        if (value) next.set(id, row);
        else next.delete(id);
      }
      return next;
    });
  }, []);

  const clear = useCallback(() => setSelected(new Map()), []);
  const isSelected = useCallback((row: T) => selected.has(idOf.current(row)), [selected]);
  const stateOf = useCallback(
    (rows: T[]): SelectionState => {
      if (rows.length === 0) return 'none';
      const marked = rows.filter((row) => selected.has(idOf.current(row))).length;
      return marked === 0 ? 'none' : marked === rows.length ? 'all' : 'some';
    },
    [selected],
  );

  return useMemo(
    () => ({ rows: [...selected.values()], count: selected.size, isSelected, toggle, setMany, clear, stateOf }),
    [selected, isSelected, toggle, setMany, clear, stateOf],
  );
}
