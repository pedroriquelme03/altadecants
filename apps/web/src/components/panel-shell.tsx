/**
 * Layout "Moderno" dos painéis.
 * Estrutura adaptada de 21st.dev — isaiahbjork/app-dashboard-shell (Dashboard Shell):
 * menu lateral recolhível em trilho de ícones, gaveta no celular, barra superior com
 * trilha de navegação, busca com atalho "/" e central de pendências.
 */
import { Bell, Check, LayoutTemplate, LogOut, Menu, PanelLeftClose, PanelLeftOpen, Search, X } from 'lucide-react';
import { type ReactNode, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { LoadingState } from '@/components/common';
import type { PanelNavItem } from '@/components/layouts';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { useAuth } from '@/lib/auth';
import { PANEL_LAYOUT_OPTIONS, usePanelLayoutTheme } from '@/lib/panel-layout';
import { cn } from '@/lib/utils';

const COLLAPSE_KEY = 'alta:panel-collapsed';

function readCollapsed() {
  try {
    return window.localStorage.getItem(COLLAPSE_KEY) === '1';
  } catch {
    return false;
  }
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '';
  return (first + last).toUpperCase() || '?';
}

function matches(item: PanelNavItem, pathname: string) {
  if (item.end) return pathname === item.to;
  return pathname === item.to || pathname.startsWith(`${item.to}/`);
}

/** Agrupa itens consecutivos pelo campo `group`, preservando a ordem do menu. */
function groupItems(items: PanelNavItem[]) {
  const groups: { label?: string; items: PanelNavItem[] }[] = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (last && last.label === item.group) last.items.push(item);
    else groups.push({ label: item.group, items: [item] });
  }
  return groups;
}

/** Seletor do layout do painel (Clássico / Moderno), usado nos dois layouts. */
export function PanelLayoutSwitcher({ compact, className, side = 'bottom' }: { compact?: boolean; className?: string; side?: 'top' | 'bottom' }) {
  const [theme, setTheme] = usePanelLayoutTheme();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size={compact ? 'icon' : 'sm'} className={cn('text-muted-foreground', className)} aria-label="Escolher layout do painel">
          <LayoutTemplate className="size-4" />
          {!compact && <span>Layout</span>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side={side} align={side === 'top' ? 'start' : 'end'} className="w-64">
        <DropdownMenuLabel className="eyebrow">Layout do painel</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {PANEL_LAYOUT_OPTIONS.map((option) => (
          <DropdownMenuItem key={option.id} onSelect={() => setTheme(option.id)} className="items-start gap-3 py-2">
            <Check className={cn('mt-0.5 size-4', theme === option.id ? 'text-primary' : 'opacity-0')} />
            <span>
              <span className="block text-sm">{option.label}</span>
              <span className="block text-xs text-muted-foreground">{option.description}</span>
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ShellNav({ items, collapsed, onNavigate }: { items: PanelNavItem[]; collapsed: boolean; onNavigate?: () => void }) {
  return (
    <nav aria-label="Painel" className={cn('flex-1 overflow-y-auto py-3', collapsed ? 'px-2' : 'px-2.5')}>
      {groupItems(items).map((group, index) => (
        <div key={group.label ?? index} className={cn(index > 0 && 'mt-5')}>
          {group.label &&
            (collapsed ? (
              <div aria-hidden className="mx-auto mb-2 h-px w-6 bg-border" />
            ) : (
              <h2 className="mb-1.5 px-2.5 font-mono text-[10.5px] uppercase tracking-[0.14em] text-muted-foreground/80">{group.label}</h2>
            ))}
          <ul className="flex flex-col gap-0.5">
            {group.items.map((item) => {
              const link = (
                <NavLink
                  to={item.to}
                  end={item.end}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    cn(
                      'group relative flex h-9 items-center gap-2.5 rounded-md text-[13.5px] transition-colors',
                      collapsed ? 'justify-center px-0' : 'px-2.5',
                      isActive
                        ? 'bg-card font-medium text-foreground shadow-[0_0_0_1px_var(--border)]'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      {isActive && <span aria-hidden className="absolute -left-2.5 top-2 h-5 w-[3px] rounded-r-full bg-primary" />}
                      <item.icon aria-hidden className={cn('size-[17px] shrink-0', isActive ? 'text-primary' : 'text-muted-foreground group-hover:text-foreground')} />
                      {collapsed ? (
                        <span className="sr-only">{item.label}</span>
                      ) : (
                        <>
                          <span className="min-w-0 flex-1 truncate">{item.label}</span>
                          {Boolean(item.badge) && <span className="tabular rounded-sm bg-primary/15 px-1.5 py-px text-[11px] text-gold-light">{item.badge}</span>}
                        </>
                      )}
                      {collapsed && Boolean(item.badge) && <span aria-hidden className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-primary" />}
                    </>
                  )}
                </NavLink>
              );
              return (
                <li key={item.to}>
                  {collapsed ? (
                    <Tooltip>
                      <TooltipTrigger asChild>{link}</TooltipTrigger>
                      <TooltipContent side="right">
                        {item.label}
                        {item.badge ? ` · ${item.badge}` : ''}
                      </TooltipContent>
                    </Tooltip>
                  ) : (
                    link
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function ShellSidebar({
  title,
  items,
  footer,
  collapsed,
  mode,
  onToggleCollapsed,
  onNavigate,
  onClose,
}: {
  title: string;
  items: PanelNavItem[];
  footer?: ReactNode;
  collapsed: boolean;
  mode: 'rail' | 'drawer';
  onToggleCollapsed: () => void;
  onNavigate?: () => void;
  onClose?: () => void;
}) {
  const { signOut, profile, customer, session } = useAuth();
  const name = customer?.full_name ?? profile?.full_name ?? '';
  const email = session?.user.email ?? '';

  return (
    <div className="flex h-full flex-col">
      <div className={cn('flex h-14 shrink-0 items-center gap-2 border-b', collapsed ? 'justify-center px-2' : 'px-3')}>
        <Link to="/" className={cn('flex min-w-0 items-center gap-2.5 rounded-md p-1 transition-colors hover:bg-muted', !collapsed && 'flex-1')} aria-label="Alta Decants — início">
          <img src="/logo.svg" alt="" className="size-8 shrink-0" />
          {!collapsed && (
            <span className="min-w-0 flex-1">
              <span className="display block truncate text-[15px] tracking-[0.18em] text-gold-light">ALTA DECANTS</span>
              <span className="block truncate text-[11.5px] leading-tight text-muted-foreground">{title}</span>
            </span>
          )}
        </Link>
        {mode === 'drawer' && (
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Fechar menu">
            <X className="size-4" />
          </Button>
        )}
      </div>

      <ShellNav items={items} collapsed={collapsed} onNavigate={onNavigate} />

      <div className={cn('shrink-0 border-t p-2.5', collapsed && 'px-2')}>
        {!collapsed && footer && <div className="mb-2.5">{footer}</div>}
        <div className={cn('flex items-center gap-1', collapsed && 'flex-col')}>
          <div className={cn('flex min-w-0 items-center gap-2.5 p-1.5', !collapsed && 'flex-1')} title={collapsed ? name : undefined}>
            <span aria-hidden className="tabular grid size-7 shrink-0 place-items-center rounded-full bg-accent text-[11px] text-gold-light ring-1 ring-border">
              {initials(name)}
            </span>
            {!collapsed && (
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-medium leading-tight">{name}</span>
                {email && <span className="block truncate text-[11.5px] leading-tight text-muted-foreground">{email}</span>}
              </span>
            )}
          </div>
          <Button variant="ghost" size="icon" className="size-8 text-muted-foreground" onClick={() => void signOut()} aria-label="Sair" title="Sair">
            <LogOut className="size-4" />
          </Button>
          {mode === 'rail' && (
            <Button
              variant="ghost"
              size="icon"
              className="size-8 text-muted-foreground"
              onClick={onToggleCollapsed}
              aria-expanded={!collapsed}
              aria-label={collapsed ? 'Expandir menu' : 'Recolher menu'}
              title={collapsed ? 'Expandir menu' : 'Recolher menu'}
            >
              {collapsed ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Busca rápida entre as seções do painel. "/" foca o campo de qualquer lugar. */
function QuickSearch({ items }: { items: PanelNavItem[] }) {
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);

  const results = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('pt-BR').normalize('NFD').replace(/\p{M}/gu, '');
    if (!q) return items;
    return items.filter((item) => item.label.toLocaleLowerCase('pt-BR').normalize('NFD').replace(/\p{M}/gu, '').includes(q));
  }, [items, query]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      event.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const go = (item: PanelNavItem | undefined) => {
    if (!item) return;
    navigate(item.to);
    setQuery('');
    setOpen(false);
    inputRef.current?.blur();
  };

  return (
    <div className="relative">
      <label className="group relative flex items-center">
        <span className="sr-only">Buscar seção do painel</span>
        <Search aria-hidden className="pointer-events-none absolute left-2.5 size-[15px] text-muted-foreground" />
        <input
          ref={inputRef}
          type="search"
          value={query}
          role="combobox"
          aria-expanded={open}
          aria-controls="panel-quick-search"
          onFocus={() => {
            setOpen(true);
            setHighlight(0);
          }}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onChange={(event) => {
            setQuery(event.target.value);
            setHighlight(0);
            setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setHighlight((h) => Math.min(h + 1, results.length - 1));
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setHighlight((h) => Math.max(h - 1, 0));
            } else if (event.key === 'Enter') {
              event.preventDefault();
              go(results[highlight]);
            } else if (event.key === 'Escape') {
              setQuery('');
              inputRef.current?.blur();
            }
          }}
          placeholder="Ir para…"
          className="h-8 w-[200px] rounded-md border bg-card pl-8 pr-8 text-[13px] outline-none transition-[border-color,width] duration-200 placeholder:text-muted-foreground focus:w-[240px] focus-visible:border-primary [&::-webkit-search-cancel-button]:hidden"
        />
        <kbd className="tabular pointer-events-none absolute right-2 rounded-sm border px-1 text-[10px] text-muted-foreground group-focus-within:opacity-0">/</kbd>
      </label>
      {open && (
        <ul id="panel-quick-search" role="listbox" className="absolute right-0 top-10 z-50 max-h-80 w-64 overflow-y-auto rounded-md border bg-popover p-1 shadow-lg">
          {results.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">Nenhuma seção encontrada.</li>}
          {results.map((item, index) => (
            <li key={item.to} role="option" aria-selected={index === highlight}>
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setHighlight(index)}
                onClick={() => go(item)}
                className={cn('flex w-full items-center gap-2.5 rounded-sm px-2.5 py-2 text-left text-sm', index === highlight ? 'bg-accent text-gold-light' : 'text-foreground')}
              >
                <item.icon className="size-4 shrink-0 text-muted-foreground" />
                <span className="flex-1 truncate">{item.label}</span>
                {item.group && <span className="text-[11px] text-muted-foreground">{item.group}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Central de pendências: soma os contadores do menu e leva direto à seção. */
function PendingBell({ items }: { items: PanelNavItem[] }) {
  const pending = items.filter((item) => Boolean(item.badge));
  const total = pending.reduce((sum, item) => sum + (item.badge ?? 0), 0);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="relative text-muted-foreground" aria-label={total ? `Pendências, ${total}` : 'Pendências'}>
          <Bell className="size-4" />
          {total > 0 && <span aria-hidden className="absolute right-2 top-2 size-1.5 rounded-full bg-primary ring-2 ring-background" />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="eyebrow">Pendências</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {pending.length === 0 ? (
          <p className="px-2 py-3 text-sm text-muted-foreground">Nada pendente agora.</p>
        ) : (
          pending.map((item) => (
            <DropdownMenuItem key={item.to} asChild>
              <Link to={item.to} className="flex items-center gap-2.5">
                <item.icon className="size-4 text-muted-foreground" />
                <span className="flex-1">{item.label}</span>
                <span className="tabular rounded-sm bg-primary px-1.5 text-xs text-primary-foreground">{item.badge}</span>
              </Link>
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function PanelShellModern({ title, items, footer, allowLayoutChoice }: { title: string; items: PanelNavItem[]; footer?: ReactNode; allowLayoutChoice?: boolean }) {
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const active = useMemo(
    () => items.filter((item) => matches(item, location.pathname)).sort((a, b) => b.to.length - a.to.length)[0],
    [items, location.pathname],
  );

  const toggleCollapsed = () => {
    setCollapsed((value) => {
      try {
        window.localStorage.setItem(COLLAPSE_KEY, value ? '0' : '1');
      } catch {
        // preferência só nesta sessão
      }
      return !value;
    });
  };

  return (
    <TooltipProvider delayDuration={200}>
      <div className="flex min-h-svh">
        <aside
          aria-label="Menu principal"
          className={cn(
            'sticky top-0 hidden h-svh shrink-0 border-r bg-sidebar transition-[width] duration-[260ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none lg:block',
            collapsed ? 'w-16' : 'w-[244px]',
          )}
        >
          <ShellSidebar title={title} items={items} footer={footer} collapsed={collapsed} mode="rail" onToggleCollapsed={toggleCollapsed} />
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b bg-background/90 px-3 backdrop-blur md:px-5">
            <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setDrawerOpen(true)} aria-label="Abrir menu" aria-expanded={drawerOpen}>
              <Menu className="size-5" />
            </Button>
            <nav aria-label="Trilha" className="min-w-0">
              <ol className="flex min-w-0 items-center gap-1.5 text-[13px]">
                <li className="hidden truncate text-muted-foreground sm:block">{title}</li>
                {active && (
                  <>
                    <li aria-hidden className="hidden text-muted-foreground/60 sm:block">
                      /
                    </li>
                    <li aria-current="page" className="truncate font-medium">
                      {active.label}
                    </li>
                  </>
                )}
              </ol>
            </nav>
            <div className="ml-auto flex items-center gap-1">
              <div className="hidden md:block">
                <QuickSearch items={items} />
              </div>
              <PendingBell items={items} />
              {allowLayoutChoice && <PanelLayoutSwitcher compact />}
            </div>
          </header>

          <main key={location.pathname} className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 md:px-8">
            <Suspense fallback={<LoadingState />}>
              <Outlet />
            </Suspense>
          </main>
        </div>

        <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
          <SheetContent side="left" className="w-[280px] bg-sidebar p-0 [&>button]:hidden">
            <SheetHeader className="sr-only">
              <SheetTitle>Menu</SheetTitle>
            </SheetHeader>
            <ShellSidebar
              title={title}
              items={items}
              footer={footer}
              collapsed={false}
              mode="drawer"
              onToggleCollapsed={toggleCollapsed}
              onNavigate={() => setDrawerOpen(false)}
              onClose={() => setDrawerOpen(false)}
            />
          </SheetContent>
        </Sheet>
      </div>
    </TooltipProvider>
  );
}
