import { useCallback, useEffect, useSyncExternalStore } from 'react';

/**
 * Identidades visuais dos painéis. A estrutura é a mesma; mudam cores, fontes e arredondamento.
 * Os valores de cada tema ficam em index.css, em :root[data-panel-theme="…"].
 * "claro" é a versão clara do Clássico, usada pelo modo claro do portal do cliente.
 */
export type PanelTheme = 'classico' | 'claro' | 'marfim' | 'salvia' | 'chumbo' | 'wordpress';

const SCHEME_OF: Record<PanelTheme, 'dark' | 'light'> = { classico: 'dark', claro: 'light', marfim: 'light', salvia: 'light', chumbo: 'light', wordpress: 'light' };

/** Temas oferecidos no seletor da administração. */
export const PANEL_THEMES: { id: PanelTheme; label: string; description: string; swatches: [string, string, string] }[] = [
  { id: 'classico', label: 'Clássico', description: 'Ônix e ouro, cantos retos', swatches: ['#0a0908', '#c9a24a', '#e8d9b0'] },
  { id: 'marfim', label: 'Marfim', description: 'Branco e ocre, arredondado', swatches: ['#fbf9f4', '#9c7408', '#3a2f17'] },
  { id: 'salvia', label: 'Sálvia', description: 'Branco e verde, arredondado', swatches: ['#f7faf7', '#2f6f4e', '#173323'] },
  { id: 'chumbo', label: 'Chumbo', description: 'Branco e grafite, arredondado', swatches: ['#f6f7f8', '#3b4148', '#111418'] },
  { id: 'wordpress', label: 'WordPress', description: 'Cores do painel do WP, sem serifa', swatches: ['#f0f0f1', '#2271b1', '#1d2327'] },
];

/** Portal do cliente: um único layout, só claro ou escuro. */
export type PortalScheme = 'dark' | 'light';
export const PORTAL_THEME: Record<PortalScheme, PanelTheme> = { dark: 'classico', light: 'claro' };

/**
 * Preferência salva no navegador e sincronizada entre abas. Sem armazenamento disponível
 * (navegação privada), vale até recarregar.
 */
function createStoredChoice<T extends string>(key: string, isValid: (value: unknown) => value is T, fallback: () => T) {
  const listeners = new Set<() => void>();
  let memory: T | null = null;

  const read = (): T => {
    if (memory) return memory;
    try {
      const value = window.localStorage.getItem(key);
      return isValid(value) ? value : fallback();
    } catch {
      return fallback();
    }
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    const onStorage = (event: StorageEvent) => {
      if (event.key !== key) return;
      memory = null;
      listener();
    };
    window.addEventListener('storage', onStorage);
    return () => {
      listeners.delete(listener);
      window.removeEventListener('storage', onStorage);
    };
  };
  const write = (next: T) => {
    memory = next;
    try {
      window.localStorage.setItem(key, next);
    } catch {
      // Sem armazenamento: só nesta sessão.
    }
    listeners.forEach((listener) => listener());
  };

  return function useStoredChoice() {
    const value = useSyncExternalStore(subscribe, read, fallback);
    const set = useCallback((next: T) => write(next), []);
    return [value, set] as const;
  };
}

const isPanelTheme = (value: unknown): value is PanelTheme => PANEL_THEMES.some((theme) => theme.id === value);
const isScheme = (value: unknown): value is PortalScheme => value === 'dark' || value === 'light';
const systemScheme = (): PortalScheme => {
  try {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
};

/** Tema escolhido para o painel da administração. */
export const usePanelTheme = createStoredChoice<PanelTheme>('alta:panel-theme', isPanelTheme, () => 'classico');

/** Claro ou escuro no portal do cliente. Na primeira visita, segue o sistema do aparelho. */
export const usePortalScheme = createStoredChoice<PortalScheme>('alta:portal-scheme', isScheme, systemScheme);

// Tema aplicado agora na página (null fora dos painéis), lido pelos avisos (toasts).
const appliedListeners = new Set<() => void>();
let applied: PanelTheme | null = null;
const setApplied = (theme: PanelTheme | null) => {
  applied = theme;
  appliedListeners.forEach((listener) => listener());
};

/** Aplica um tema no documento enquanto o componente estiver montado; null não aplica nada. */
export function useApplyPanelTheme(theme: PanelTheme | null, portal = false) {
  useEffect(() => {
    if (!theme) return;
    const root = document.documentElement;
    if (theme === 'classico') root.removeAttribute('data-panel-theme');
    else root.setAttribute('data-panel-theme', theme);
    // O portal do cliente usa a fonte do painel administrativo (ver index.css).
    root.toggleAttribute('data-portal', portal);
    setApplied(theme);
    return () => {
      root.removeAttribute('data-panel-theme');
      root.removeAttribute('data-portal');
      setApplied(null);
    };
  }, [theme, portal]);
}

/** Claro ou escuro, conforme o tema aplicado agora (usado pelos avisos/toasts). */
export function useAppliedScheme(): 'dark' | 'light' {
  const current = useSyncExternalStore(
    (listener) => {
      appliedListeners.add(listener);
      return () => appliedListeners.delete(listener);
    },
    () => applied,
    () => null,
  );
  return current ? SCHEME_OF[current] : 'dark';
}
