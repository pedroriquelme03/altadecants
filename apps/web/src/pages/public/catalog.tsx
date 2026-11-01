import { X } from 'lucide-react';
import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { EmptyState, NativeSelect, PageHeader, QueryState } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AVAILABILITY_LABEL, usePublishedProducts } from '@/features/catalog/api';
import { CatalogCard } from '@/features/catalog/product-card';
import type { Product } from '@/lib/types';

const normalize = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const allNotes = (p: Product) => [...p.notes_top, ...p.notes_heart, ...p.notes_base];

function unique(values: (string | null | undefined)[]) {
  return [...new Set(values.filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

export default function CatalogPage() {
  const query = usePublishedProducts();
  const [params, setParams] = useSearchParams();
  const search = params.get('busca') ?? '';
  const brand = params.get('marca') ?? '';
  const note = params.get('fragrancia') ?? '';
  const family = params.get('familia') ?? '';
  const availability = params.get('disponibilidade') ?? '';

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  const products = query.data ?? [];
  const options = useMemo(
    () => ({
      brands: unique(products.map((p) => p.brand?.name)),
      families: unique(products.map((p) => p.family?.name)),
      notes: unique(products.flatMap(allNotes)),
    }),
    [products],
  );

  const filtered = useMemo(() => {
    const term = normalize(search);
    return products.filter(
      (p) =>
        (!term || normalize(`${p.name} ${p.brand?.name ?? ''} ${allNotes(p).join(' ')}`).includes(term)) &&
        (!brand || p.brand?.name === brand) &&
        (!family || p.family?.name === family) &&
        (!note || allNotes(p).includes(note)) &&
        (!availability || p.availability === availability),
    );
  }, [products, search, brand, family, note, availability]);

  const hasFilters = Boolean(search || brand || note || family || availability);

  return (
    <div className="mx-auto max-w-7xl px-4 py-12 md:px-8">
      <PageHeader title="Catálogo" description="Decants árabes, designer e nicho. Consulte disponibilidade e volumes com a nossa equipe." />

      <div className="mb-10 grid gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_1fr]">
        <Input value={search} onChange={(e) => setParam('busca', e.target.value)} placeholder="Buscar por perfume, marca ou nota" aria-label="Buscar no catálogo" />
        <NativeSelect value={brand} onChange={(e) => setParam('marca', e.target.value)} aria-label="Filtrar por marca">
          <option value="">Todas as marcas</option>
          {options.brands.map((v) => (
            <option key={v}>{v}</option>
          ))}
        </NativeSelect>
        <NativeSelect value={note} onChange={(e) => setParam('fragrancia', e.target.value)} aria-label="Filtrar por fragrância">
          <option value="">Todas as fragrâncias</option>
          {options.notes.map((v) => (
            <option key={v}>{v}</option>
          ))}
        </NativeSelect>
        <NativeSelect value={family} onChange={(e) => setParam('familia', e.target.value)} aria-label="Filtrar por família olfativa">
          <option value="">Todas as famílias</option>
          {options.families.map((v) => (
            <option key={v}>{v}</option>
          ))}
        </NativeSelect>
        <NativeSelect value={availability} onChange={(e) => setParam('disponibilidade', e.target.value)} aria-label="Filtrar por disponibilidade">
          <option value="">Disponibilidade</option>
          {Object.entries(AVAILABILITY_LABEL).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </NativeSelect>
      </div>

      <QueryState
        query={query}
        rows={3}
        empty={<EmptyState title="O catálogo está sendo preparado" description="Em breve as fragrâncias aparecerão aqui. Enquanto isso, fale com a nossa equipe." />}
      >
        {() =>
          filtered.length === 0 ? (
            <EmptyState
              title="Nenhum perfume encontrado"
              description="Ajuste a busca ou os filtros para ver mais fragrâncias."
              action={
                hasFilters && (
                  <Button variant="outline" size="sm" onClick={() => setParams({}, { replace: true })}>
                    <X className="size-4" /> Limpar filtros
                  </Button>
                )
              }
            />
          ) : (
            <>
              <p className="tabular mb-6 text-xs text-muted-foreground">
                {filtered.length} {filtered.length === 1 ? 'perfume' : 'perfumes'}
              </p>
              <div className="grid grid-cols-2 gap-x-4 gap-y-10 md:grid-cols-3 md:gap-x-6 lg:grid-cols-4">
                {filtered.map((product) => (
                  <CatalogCard key={product.id} product={product} />
                ))}
              </div>
            </>
          )
        }
      </QueryState>
    </div>
  );
}
