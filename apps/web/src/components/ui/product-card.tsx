// Adaptado de 21st.dev — deltacomponents/product-card
import * as React from 'react';
import { cn } from '@/lib/utils';

type ProductCardSize = 'sm' | 'default' | 'lg';
const ProductCardContext = React.createContext<{ size: ProductCardSize; animated: boolean } | null>(null);

function useProductCardContext() {
  const context = React.useContext(ProductCardContext);
  if (!context) throw new Error('ProductCard compound components must be used within <ProductCard>');
  return context;
}

const imagePadding: Record<ProductCardSize, string> = { sm: 'p-4', default: 'p-8', lg: 'p-12' };
const contentPadding: Record<ProductCardSize, string> = { sm: 'px-0.5 py-2', default: 'px-1 py-3', lg: 'px-2 py-4' };

interface ProductCardProps extends React.ComponentProps<'div'> {
  size?: ProductCardSize;
  animated?: boolean;
}

function ProductCard({ className, size = 'default', animated = true, children, ...props }: ProductCardProps) {
  return (
    <ProductCardContext.Provider value={{ size, animated }}>
      <div data-slot="product-card" className={cn('w-full overflow-hidden', className)} {...props}>
        {children}
      </div>
    </ProductCardContext.Provider>
  );
}

interface ProductCardImageProps extends React.ComponentProps<'div'> {
  src?: string | null;
  alt: string;
  imageClassName?: string;
  fallback?: React.ReactNode;
}

function ProductCardImage({ className, src, alt, imageClassName, fallback, children, ...props }: ProductCardImageProps) {
  const { size, animated } = useProductCardContext();
  return (
    <div
      data-slot="product-card-image"
      className={cn('group/card-image relative aspect-[4/5] w-full overflow-hidden bg-card transition-colors', className)}
      {...props}
    >
      {src ? (
        <img
          data-slot="product-card-img"
          src={src}
          alt={alt}
          loading="lazy"
          className={cn(
            'absolute inset-0 h-full w-full object-cover',
            animated && 'transition-transform duration-(--motion-slow) ease-spring group-hover/card-image:scale-[1.04]',
            imageClassName,
          )}
        />
      ) : (
        <div className={cn('absolute inset-0 flex items-center justify-center', imagePadding[size])}>{fallback}</div>
      )}
      {children}
    </div>
  );
}

function ProductCardContent({ className, children, ...props }: React.ComponentProps<'div'>) {
  const { size } = useProductCardContext();
  return (
    <div data-slot="product-card-content" className={cn('flex items-start justify-between gap-2', contentPadding[size], className)} {...props}>
      {children}
    </div>
  );
}

function ProductCardHeader({ className, children, ...props }: React.ComponentProps<'div'>) {
  return (
    <div data-slot="product-card-header" className={cn('min-w-0 flex-1', className)} {...props}>
      {children}
    </div>
  );
}

function ProductCardTitle({ className, children, ...props }: React.ComponentProps<'h3'>) {
  return (
    <h3 data-slot="product-card-title" className={cn('text-foreground font-medium', className)} {...props}>
      {children}
    </h3>
  );
}

function ProductCardSubtitle({ className, children, ...props }: React.ComponentProps<'p'>) {
  return (
    <p data-slot="product-card-subtitle" className={cn('text-muted-foreground', className)} {...props}>
      {children}
    </p>
  );
}

export { ProductCard, ProductCardImage, ProductCardContent, ProductCardHeader, ProductCardTitle, ProductCardSubtitle };
