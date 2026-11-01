import { formatMoney } from '@alta/shared';
import { MessageCircle } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { BottleMark, Vial } from '@/components/brand';
import { EmptyState, ErrorState, LoadingState } from '@/components/common';
import { Button } from '@/components/ui/button';
import { AVAILABILITY_LABEL, useProductBySlug, usePublishedProducts } from '@/features/catalog/api';
import { CatalogCard } from '@/features/catalog/product-card';
import { useSettings, whatsappLink } from '@/lib/settings';
import { cn } from '@/lib/utils';

function NotesRow({ label, notes }: { label: string; notes: string[] }) {
  if (!notes.length) return null;
  return (
    <div className="grid grid-cols-[6rem_1fr] gap-3 border-b py-3 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{notes.join(', ')}</dd>
    </div>
  );
}

export default function ProductPage() {
  const { slug = '' } = useParams();
  const query = useProductBySlug(slug);
  const all = usePublishedProducts();
  const settings = useSettings();
  const [imageIndex, setImageIndex] = useState(0);

  if (query.isLoading) return <LoadingState className="mx-auto max-w-5xl p-8" />;
  if (query.isError) return <div className="p-8"><ErrorState message={(query.error as Error).message} onRetry={() => query.refetch()} /></div>;
  const product = query.data;
  if (!product) {
    return (
      <div className="mx-auto max-w-3xl p-8">
        <EmptyState
          title="Perfume não encontrado"
          description="Este perfume não está disponível no catálogo."
          action={
            <Button asChild variant="outline" size="sm">
              <Link to="/catalogo">Ver catálogo</Link>
            </Button>
          }
        />
      </div>
    );
  }

  const images = product.images ?? [];
  const image = images[imageIndex] ?? images[0];
  const volumes = product.volumes ?? [];
  const max = Math.max(30, ...volumes.map((v) => v.volume_ml));
  const whatsapp = whatsappLink(settings.text('company.whatsapp'), `Olá! Tenho interesse no perfume ${product.name}${product.brand ? ` (${product.brand.name})` : ''}.`);
  const related = (all.data ?? [])
    .filter((p) => p.id !== product.id && (p.family_id === product.family_id || p.brand_id === product.brand_id))
    .slice(0, 4);

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 md:px-8">
      <nav className="mb-8 text-xs text-muted-foreground" aria-label="Trilha">
        <Link to="/catalogo" className="hover:text-foreground">
          Catálogo
        </Link>{' '}
        / <span>{product.name}</span>
      </nav>

      <div className="grid gap-10 lg:grid-cols-2 lg:gap-16">
        <div>
          <div className="flex aspect-[4/5] items-center justify-center overflow-hidden bg-card">
            {image ? <img src={image.url} alt={image.alt ?? product.name} className="size-full object-cover" /> : <BottleMark className="size-28" />}
          </div>
          {images.length > 1 && (
            <div className="mt-3 flex gap-2 overflow-x-auto">
              {images.map((img, index) => (
                <button
                  key={img.id}
                  onClick={() => setImageIndex(index)}
                  aria-label={`Ver imagem ${index + 1}`}
                  className={cn('size-16 shrink-0 overflow-hidden border', index === imageIndex ? 'border-primary' : 'border-transparent')}
                >
                  <img src={img.url} alt="" className="size-full object-cover" />
                </button>
              ))}
            </div>
          )}
        </div>

        <div>
          <p className="eyebrow">{product.brand?.name}</p>
          <h1 className="display mt-3 text-5xl md:text-6xl">{product.name}</h1>
          <p className="mt-3 text-sm text-muted-foreground">
            {[product.concentration, product.family?.name, product.category?.name, AVAILABILITY_LABEL[product.availability]].filter(Boolean).join(' · ')}
          </p>
          {product.description && <p className="mt-7 leading-relaxed whitespace-pre-line text-muted-foreground">{product.description}</p>}

          {volumes.length > 0 && (
            <div className="mt-9">
              <h2 className="eyebrow mb-4">Volumes disponíveis</h2>
              <ul className="flex flex-wrap gap-6">
                {volumes.map((volume) => (
                  <li key={volume.id} className={cn('flex items-end gap-2', !volume.available && 'opacity-40')}>
                    <Vial ml={volume.volume_ml} max={max} className="h-10 w-3.5" />
                    <span>
                      <span className="tabular block text-sm">{volume.volume_ml} ml</span>
                      <span className="tabular block text-xs text-muted-foreground">
                        {!volume.available ? 'Esgotado' : volume.price_cents !== null ? formatMoney(volume.price_cents) : 'Sob consulta'}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {(product.notes_top.length > 0 || product.notes_heart.length > 0 || product.notes_base.length > 0) && (
            <dl className="mt-9 border-t">
              <NotesRow label="Topo" notes={product.notes_top} />
              <NotesRow label="Coração" notes={product.notes_heart} />
              <NotesRow label="Fundo" notes={product.notes_base} />
            </dl>
          )}

          {product.additional_info && <p className="mt-6 text-sm whitespace-pre-line text-muted-foreground">{product.additional_info}</p>}

          {whatsapp && (
            <Button asChild size="lg" className="mt-9 w-full sm:w-auto">
              <a href={whatsapp} target="_blank" rel="noreferrer">
                <MessageCircle className="size-4" /> Consultar ou adquirir pelo WhatsApp
              </a>
            </Button>
          )}
        </div>
      </div>

      {related.length > 0 && (
        <section className="mt-24 border-t pt-12">
          <h2 className="display mb-8 text-3xl">Você também pode gostar</h2>
          <div className="grid grid-cols-2 gap-x-4 gap-y-10 md:gap-x-6 lg:grid-cols-4">
            {related.map((item) => (
              <CatalogCard key={item.id} product={item} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
