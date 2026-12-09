import { Check, Moon, Palette, Sun } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { PANEL_THEMES, usePanelTheme, usePortalScheme } from '@/lib/panel-theme';
import { cn } from '@/lib/utils';

/** Seletor da identidade visual do painel da administração (cores, fontes e arredondamento). */
export function PanelThemeSwitcher({ className }: { className?: string }) {
  const [theme, setTheme] = usePanelTheme();
  const current = PANEL_THEMES.find((option) => option.id === theme);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className={cn('text-muted-foreground', className)} aria-label="Escolher tema do painel">
          <Palette className="size-4" />
          <span>Tema: {current?.label}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-64">
        <DropdownMenuLabel className="eyebrow">Tema do painel</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {PANEL_THEMES.map((option) => (
          <DropdownMenuItem key={option.id} onSelect={() => setTheme(option.id)} className="items-center gap-3 py-2">
            <span aria-hidden className="flex shrink-0 overflow-hidden rounded-full ring-1 ring-border">
              {option.swatches.map((color) => (
                <span key={color} className="block h-5 w-2.5" style={{ background: color }} />
              ))}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm">{option.label}</span>
              <span className="block text-xs text-muted-foreground">{option.description}</span>
            </span>
            <Check className={cn('size-4 shrink-0', theme === option.id ? 'text-primary' : 'opacity-0')} />
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Alternância claro/escuro do portal do cliente (única personalização permitida). */
export function SchemeToggle({ className }: { className?: string }) {
  const [scheme, setScheme] = usePortalScheme();
  const toLight = scheme === 'dark';
  return (
    <Button
      variant="ghost"
      size="sm"
      className={cn('text-muted-foreground', className)}
      onClick={() => setScheme(toLight ? 'light' : 'dark')}
      aria-label={toLight ? 'Usar tema claro' : 'Usar tema escuro'}
    >
      {toLight ? <Sun className="size-4" /> : <Moon className="size-4" />}
      <span>{toLight ? 'Tema claro' : 'Tema escuro'}</span>
    </Button>
  );
}
