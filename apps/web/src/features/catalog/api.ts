import { useQuery } from '@tanstack/react-query';
import { must, supabase } from '@/lib/client';
import type { Product } from '@/lib/types';

const SELECT = `*,
  brand:brands(id, name),
  category:categories(id, name),
  family:olfactory_families(id, name),
  images:product_images(id, url, alt, sort_order),
  volumes:product_volumes(id, volume_ml, price_cents, available)`;

function normalize(product: Product): Product {
  return {
    ...product,
    images: [...(product.images ?? [])].sort((a, b) => a.sort_order - b.sort_order),
    volumes: [...(product.volumes ?? [])].sort((a, b) => a.volume_ml - b.volume_ml),
  };
}

export function usePublishedProducts() {
  return useQuery({
    queryKey: ['catalog', 'published'],
    queryFn: async () => {
      const rows = must(await supabase.from('products').select(SELECT).eq('status', 'published').order('sort_order').order('name')) as Product[];
      return rows.map(normalize);
    },
  });
}

export function useProductBySlug(slug: string) {
  return useQuery({
    queryKey: ['catalog', 'slug', slug],
    queryFn: async () => {
      const row = must(await supabase.from('products').select(SELECT).eq('slug', slug).maybeSingle()) as Product | null;
      return row ? normalize(row) : null;
    },
  });
}

export function useAllProducts() {
  return useQuery({
    queryKey: ['catalog', 'all'],
    queryFn: async () => {
      const rows = must(await supabase.from('products').select(SELECT).order('updated_at', { ascending: false })) as Product[];
      return rows.map(normalize);
    },
  });
}

export function useProductById(id: string | undefined) {
  return useQuery({
    queryKey: ['catalog', 'id', id],
    enabled: Boolean(id),
    queryFn: async () => normalize(must(await supabase.from('products').select(SELECT).eq('id', id!).single()) as Product),
  });
}

export type Taxonomy = 'brands' | 'categories' | 'olfactory_families';

export function useTaxonomy(table: Taxonomy) {
  return useQuery({
    queryKey: ['taxonomy', table],
    queryFn: async () => must(await supabase.from(table).select('id, name, slug').order('name')) as { id: string; name: string; slug: string }[],
  });
}

export function slugify(value: string) {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export const AVAILABILITY_LABEL: Record<string, string> = {
  available: 'Disponível',
  on_request: 'Sob consulta',
  unavailable: 'Indisponível',
};
