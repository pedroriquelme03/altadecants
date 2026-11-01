import { Link } from 'react-router-dom';
import { BottleMark, Vial } from '@/components/brand';
import { ProductCard, ProductCardContent, ProductCardHeader, ProductCardImage, ProductCardSubtitle, ProductCardTitle } from '@/components/ui/product-card';
import type { Product } from '@/lib/types';
import { AVAILABILITY_LABEL } from './api';

export function CatalogCard({ product }: { product: Product }) {
  const image = product.images?.[0];
  const volumes = product.volumes ?? [];
  const max = Math.max(30, ...volumes.map((v) => v.volume_ml));
  return (
    <ProductCard className="group relative">
      <ProductCardImage src={image?.url} alt={image?.alt ?? product.name} fallback={<BottleMark />}>
        {product.availability !== 'available' && (
          <span className="absolute top-3 left-3 bg-background/85 px-2 py-1 text-xs text-gold-light">{AVAILABILITY_LABEL[product.availability]}</span>
        )}
      </ProductCardImage>
      <ProductCardContent>
        <ProductCardHeader>
          <ProductCardSubtitle className="eyebrow text-[0.65rem]">{product.brand?.name ?? 'Alta Decants'}</ProductCardSubtitle>
          <ProductCardTitle className="display mt-1.5 text-xl">
            <Link to={`/catalogo/${product.slug}`} className="after:absolute after:inset-0 group-hover:text-gold-light">
              {product.name}
            </Link>
          </ProductCardTitle>
          {volumes.length > 0 && (
            <div className="mt-3 flex items-end gap-3">
              {volumes.map((volume) => (
                <span key={volume.id} className="flex items-end gap-1">
                  <Vial ml={volume.volume_ml} max={max} className="h-6 w-2" />
                  <span className="tabular text-[11px] text-muted-foreground">{volume.volume_ml}ml</span>
                </span>
              ))}
            </div>
          )}
        </ProductCardHeader>
      </ProductCardContent>
    </ProductCard>
  );
}
