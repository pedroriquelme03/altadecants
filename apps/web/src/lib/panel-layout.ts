import { useCallback, useSyncExternalStore } from 'react';

/** Layouts disponíveis para os painéis internos. "classico" é o layout original do sistema. */
export type PanelLayoutTheme = 'classico' | 'moderno';

export const PANEL_LAYOUT_OPTIONS: { id: PanelLayoutTheme; label: string; description: string }[] = [
  { id: 'classico', label: 'Clássico', description: 'Menu lateral fixo, visual original' },
  { id: 'moderno', label: 'Moderno', description: 'Menu recolhível, barra superior e busca' },
];

const STORAGE_KEY = 'alta:panel-layout';
const listeners = new Set<() => void>();
let memory: PanelLayoutTheme | null = null;

function read(): PanelLayoutTheme {
  if (memory) return memory;
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value === 'moderno' ? 'moderno' : 'classico';
  } catch {
    return 'classico';
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY) return;
    memory = null;
    listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

/** Preferência de layout do painel, salva por navegador e sincronizada entre abas. */
export function usePanelLayoutTheme() {
  const theme = useSyncExternalStore(subscribe, read, () => 'classico' as PanelLayoutTheme);
  const setTheme = useCallback((next: PanelLayoutTheme) => {
    memory = next;
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Sem armazenamento disponível: a escolha vale só até recarregar.
    }
    listeners.forEach((listener) => listener());
  }, []);
  return [theme, setTheme] as const;
}
