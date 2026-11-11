import { useCallback, useEffect, useSyncExternalStore } from 'react';

/**
 * Identidades visuais do painel. A estrutura é a mesma; mudam cores, fontes e arredondamento.
 * Os valores de cada tema ficam em index.css, em :root[data-panel-theme="…"].
 */
export type PanelTheme = 'classico' | 'marfim' | 'salvia' | 'chumbo';

export const PANEL_THEMES: { id: PanelTheme; label: string; description: string; scheme: 'dark' | 'light'; swatches: [string, string, string] }[] = [
  { id: 'classico', label: 'Clássico', description: 'Ônix e ouro, cantos retos', scheme: 'dark', swatches: ['#0a0908', '#c9a24a', '#e8d9b0'] },
  { id: 'marfim', label: 'Marfim', description: 'Branco e ocre, arredondado', scheme: 'light', swatches: ['#fbf9f4', '#9c7408', '#3a2f17'] },
  { id: 'salvia', label: 'Sálvia', description: 'Branco e verde, arredondado', scheme: 'light', swatches: ['#f7faf7', '#2f6f4e', '#173323'] },
  { id: 'chumbo', label: 'Chumbo', description: 'Branco e grafite, arredondado', scheme: 'light', swatches: ['#f6f7f8', '#3b4148', '#111418'] },
];

const STORAGE_KEY = 'alta:panel-theme';
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());
let memory: PanelTheme | null = null;
/** Tema aplicado agora na página (null fora dos painéis que permitem escolher). */
let applied: PanelTheme | null = null;

function isTheme(value: unknown): value is PanelTheme {
  return PANEL_THEMES.some((theme) => theme.id === value);
}

function readChoice(): PanelTheme {
  if (memory) return memory;
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return isTheme(value) ? value : 'classico';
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

/** Tema escolhido para o painel, salvo por navegador e sincronizado entre abas. */
export function usePanelTheme() {
  const theme = useSyncExternalStore(subscribe, readChoice, () => 'classico' as PanelTheme);
  const setTheme = useCallback((next: PanelTheme) => {
    memory = next;
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Sem armazenamento disponível: a escolha vale só até recarregar.
    }
    notify();
  }, []);
  return [theme, setTheme] as const;
}

/** Aplica o tema escolhido no documento enquanto o painel estiver montado. */
export function useApplyPanelTheme(enabled: boolean) {
  const [theme] = usePanelTheme();
  useEffect(() => {
    if (!enabled) return;
    const root = document.documentElement;
    if (theme === 'classico') root.removeAttribute('data-panel-theme');
    else root.setAttribute('data-panel-theme', theme);
    applied = theme;
    notify();
    return () => {
      root.removeAttribute('data-panel-theme');
      applied = null;
      notify();
    };
  }, [enabled, theme]);
}

/** Claro ou escuro, conforme o tema aplicado agora (usado pelos avisos/toasts). */
export function useAppliedScheme(): 'dark' | 'light' {
  const current = useSyncExternalStore(subscribe, () => applied, () => null);
  return PANEL_THEMES.find((theme) => theme.id === current)?.scheme ?? 'dark';
}
