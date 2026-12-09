import type { LucideIcon } from 'lucide-react';
import { ChevronDown, LogOut, Menu, MessageCircle } from 'lucide-react';
import { type ReactNode, Suspense, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { Logo, MlRuler } from '@/components/brand';
import { PanelThemeSwitcher, SchemeToggle } from '@/components/panel-theme-switcher';
import { LoadingState } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { homeFor, useAuth } from '@/lib/auth';
import { PORTAL_THEME, useApplyPanelTheme, usePanelTheme, usePortalScheme } from '@/lib/panel-theme';
import { useSettings, whatsappLink } from '@/lib/settings';
import { cn } from '@/lib/utils';

const PUBLIC_NAV = [
  { href: '/', label: 'Início' },
  { href: '/catalogo', label: 'Catálogo' },
  { href: '/#sobre', label: 'Sobre nós' },
  { href: '/#como-funciona', label: 'Como funciona' },
  { href: '/#contato', label: 'Contato' },
];

function SiteHeader() {
  const { session, profile } = useAuth();
  const [open, setOpen] = useState(false);
  const account = session ? { href: homeFor(profile?.role), label: 'Minha conta' } : { href: '/entrar', label: 'Entrar na minha conta' };
  return (
    <header className="sticky top-0 z-40 border-b border-border/70 bg-background/85 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-6 px-4 md:px-8">
        <Logo />
        <nav className="hidden items-center gap-7 lg:flex" aria-label="Principal">
          {PUBLIC_NAV.map((item) => (
            <Link key={item.href} to={item.href} className="text-sm text-muted-foreground transition-colors hover:text-foreground">
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-2">
          <Button asChild size="sm" variant="outline" className="hidden sm:inline-flex">
            <Link to={account.href}>{account.label}</Link>
          </Button>
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Abrir menu">
                <Menu className="size-5" />
              </Button>
            </SheetTrigger>
            <SheetContent side="right" className="bg-background">
              <SheetHeader>
                <SheetTitle className="display text-xl tracking-[0.2em] text-gold-light">ALTA DECANTS</SheetTitle>
              </SheetHeader>
              <nav className="flex flex-col gap-1 px-4" aria-label="Menu">
                {PUBLIC_NAV.map((item) => (
                  <Link key={item.href} to={item.href} onClick={() => setOpen(false)} className="border-b py-3.5 text-lg">
                    {item.label}
                  </Link>
                ))}
                <Button asChild className="mt-5">
                  <Link to={account.href} onClick={() => setOpen(false)}>
                    {account.label}
                  </Link>
                </Button>
              </nav>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  );
}

// Estrutura adaptada de 21st.dev — shadcnui-blocks/footer-01
function SiteFooter() {
  const settings = useSettings();
  const whatsapp = whatsappLink(settings.text('company.whatsapp'));
  const instagram = settings.text('company.instagram');
  const legalName = settings.text('company.legal_name');
  const document = settings.text('company.document');
  const sections = [
    {
      title: 'Navegação',
      links: [
        { title: 'Catálogo', href: '/catalogo' },
        { title: 'Como funciona', href: '/#como-funciona' },
        { title: 'Sobre nós', href: '/#sobre' },
        { title: 'Dúvidas frequentes', href: '/#faq' },
      ],
    },
    {
      title: 'Minha conta',
      links: [
        { title: 'Entrar', href: '/entrar' },
        { title: 'Criar minha conta', href: '/criar-conta' },
        { title: 'Recuperar senha', href: '/recuperar-senha' },
      ],
    },
    {
      title: 'Legal',
      links: [
        { title: 'Política de privacidade', href: '/privacidade' },
        { title: 'Termos de uso', href: '/termos' },
      ],
    },
  ];
  return (
    <footer className="border-t">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 md:grid-cols-[1.4fr_repeat(3,1fr)] md:px-8">
        <div>
          <Logo />
          <p className="mt-4 max-w-xs text-sm text-muted-foreground">Decants árabes, designer e nicho. {settings.text('company.city')}.</p>
          <div className="mt-4 flex gap-4 text-sm">
            {instagram && (
              <a href={instagram} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                Instagram
              </a>
            )}
            {whatsapp && (
              <a href={whatsapp} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                WhatsApp
              </a>
            )}
          </div>
        </div>
        {sections.map(({ title, links }) => (
          <div key={title}>
            <h2 className="eyebrow">{title}</h2>
            <ul className="mt-5 space-y-3 text-sm">
              {links.map((link) => (
                <li key={link.href}>
                  <Link to={link.href} className="text-muted-foreground transition-colors hover:text-foreground">
                    {link.title}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t">
        <div className="mx-auto flex max-w-7xl flex-col justify-between gap-2 px-4 py-6 text-xs text-muted-foreground sm:flex-row md:px-8">
          <span>
            © {new Date().getFullYear()} {legalName || 'Alta Decants'}
            {document ? ` — CNPJ ${document}` : ''}
          </span>
          <span>Alta Decants é revendedora independente. As marcas citadas pertencem aos seus titulares.</span>
        </div>
      </div>
    </footer>
  );
}

export function PublicLayout({ ruler }: { ruler?: boolean }) {
  return (
    <div className="flex min-h-svh flex-col">
      <SiteHeader />
      {ruler && <MlRuler />}
      <main className="flex-1">
        <Suspense fallback={<LoadingState className="mx-auto max-w-5xl p-8" />}>
          <Outlet />
        </Suspense>
      </main>
      <SiteFooter />
    </div>
  );
}

export interface PanelNavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  badge?: number;
  /** Grupo do menu lateral (título acima dos itens). Itens seguidos com o mesmo grupo ficam juntos. */
  section?: string;
}

const NAV_COLLAPSED_KEY = 'alta:nav-collapsed';

function readCollapsedSections(): string[] {
  try {
    const value = JSON.parse(window.localStorage.getItem(NAV_COLLAPSED_KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((v) => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function isItemActive(item: PanelNavItem, pathname: string) {
  return item.end ? pathname === item.to : pathname === item.to || pathname.startsWith(`${item.to}/`);
}

function NavItem({ item, compact, onNavigate }: { item: PanelNavItem; compact: boolean; onNavigate?: () => void }) {
  return (
    <NavLink
      to={item.to}
      end={item.end}
      onClick={onNavigate}
      className={({ isActive }) =>
        cn(
          'flex items-center gap-3 border-l-2 px-3 text-sm transition-colors',
          compact ? 'py-2' : 'py-2.5',
          isActive ? 'border-primary bg-accent text-gold-light' : 'border-transparent text-muted-foreground hover:bg-muted hover:text-foreground',
        )
      }
    >
      <item.icon className="size-4 shrink-0" />
      <span className="flex-1">{item.label}</span>
      {Boolean(item.badge) && <span className="tabular rounded-sm bg-primary px-1.5 text-xs text-primary-foreground">{item.badge}</span>}
    </NavLink>
  );
}

/** Menu lateral. Com grupos (section), cada grupo tem título e pode ser recolhido; o grupo da tela aberta fica sempre visível. */
function PanelNav({ items, onNavigate }: { items: PanelNavItem[]; onNavigate?: () => void }) {
  const location = useLocation();
  const [collapsed, setCollapsed] = useState<string[]>(readCollapsedSections);
  const grouped = items.some((i) => i.section);
  if (!grouped) {
    return (
      <nav className="flex flex-col gap-0.5" aria-label="Painel">
        {items.map((item) => (
          <NavItem key={item.to} item={item} compact={false} onNavigate={onNavigate} />
        ))}
      </nav>
    );
  }

  const groups: { section?: string; items: PanelNavItem[] }[] = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (last && last.section === item.section) last.items.push(item);
    else groups.push({ section: item.section, items: [item] });
  }
  const toggle = (section: string) => {
    setCollapsed((current) => {
      const next = current.includes(section) ? current.filter((s) => s !== section) : [...current, section];
      try {
        window.localStorage.setItem(NAV_COLLAPSED_KEY, JSON.stringify(next));
      } catch {
        // preferência só nesta sessão
      }
      return next;
    });
  };

  return (
    <nav className="flex flex-col gap-3" aria-label="Painel">
      {groups.map((group, index) => {
        if (!group.section) {
          return (
            <div key={`top-${index}`} className="flex flex-col gap-0.5">
              {group.items.map((item) => (
                <NavItem key={item.to} item={item} compact onNavigate={onNavigate} />
              ))}
            </div>
          );
        }
        const section = group.section;
        const hasActive = group.items.some((item) => isItemActive(item, location.pathname));
        const open = hasActive || !collapsed.includes(section);
        const badges = group.items.reduce((sum, item) => sum + (item.badge ?? 0), 0);
        const id = `nav-${section.normalize('NFD').replace(/[^a-zA-Z]+/g, '-').toLowerCase()}`;
        return (
          <div key={section}>
            <button
              type="button"
              onClick={() => toggle(section)}
              disabled={hasActive}
              aria-expanded={open}
              aria-controls={id}
              className="flex w-full items-center gap-2 px-3 pb-1 text-left disabled:cursor-default"
            >
              <span className="eyebrow flex-1 text-[0.66rem]">{section}</span>
              {!open && badges > 0 && <span className="tabular rounded-sm bg-primary px-1.5 text-xs text-primary-foreground">{badges}</span>}
              {!hasActive && <ChevronDown className={cn('size-3.5 text-muted-foreground transition-transform', !open && '-rotate-90')} aria-hidden />}
            </button>
            {open && (
              <div id={id} className="flex flex-col gap-0.5">
                {group.items.map((item) => (
                  <NavItem key={item.to} item={item} compact onNavigate={onNavigate} />
                ))}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}

interface PanelLayoutProps {
  title: string;
  items: PanelNavItem[];
  footer?: ReactNode;
  /**
   * Personalização visual salva no navegador: 'panel' escolhe entre os temas da administração;
   * 'scheme' só alterna claro/escuro (portal do cliente). Sem valor, fica no Clássico.
   */
  themeChoice?: 'panel' | 'scheme';
}

/** Estrutura compartilhada por portal, operação e administração. */
export function PanelLayout({ title, items, footer, themeChoice }: PanelLayoutProps) {
  const [panelTheme] = usePanelTheme();
  const [portalScheme] = usePortalScheme();
  useApplyPanelTheme(themeChoice === 'panel' ? panelTheme : themeChoice === 'scheme' ? PORTAL_THEME[portalScheme] : null);
  const { signOut, profile, customer } = useAuth();
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const name = customer?.full_name ?? profile?.full_name ?? '';

  const sidebar = (
    <div data-panel-sidebar className="flex h-full flex-col gap-6 p-4">
      <div>
        <Logo withText={false} className="mb-3" />
        <p className="eyebrow">{title}</p>
      </div>
      <div className="scrollbar-hidden -mx-1 min-h-0 flex-1 overflow-y-auto px-1">
        <PanelNav items={items} onNavigate={() => setOpen(false)} />
      </div>
      <div className="mt-auto space-y-3">
        {footer}
        {themeChoice === 'panel' && <PanelThemeSwitcher className="-ml-2" />}
        {themeChoice === 'scheme' && <SchemeToggle className="-ml-2" />}
        <div className="border-t pt-3">
          <p className="truncate text-sm">{name}</p>
          <button onClick={() => void signOut()} className="mt-1 inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground">
            <LogOut className="size-3.5" /> Sair
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-svh">
      <aside className="sticky top-0 hidden h-svh w-60 shrink-0 border-r bg-sidebar lg:block">{sidebar}</aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b bg-background/90 px-4 backdrop-blur lg:hidden">
          <Logo withText={false} />
          <p className="eyebrow">{title}</p>
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Abrir menu">
                <Menu className="size-5" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-72 bg-sidebar p-0">
              <SheetHeader className="sr-only">
                <SheetTitle>Menu</SheetTitle>
              </SheetHeader>
              {sidebar}
            </SheetContent>
          </Sheet>
        </header>
        <main key={location.pathname} className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 md:px-8">
          <Suspense fallback={<LoadingState />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
    </div>
  );
}

export function WhatsappButton({ href, label = 'Falar com o Setor de Envios', className }: { href: string | null; label?: string; className?: string }) {
  if (!href) return null;
  return (
    <Button asChild variant="outline" className={className}>
      <a href={href} target="_blank" rel="noreferrer">
        <MessageCircle className="size-4" /> {label}
      </a>
    </Button>
  );
}
