import { PERFUME_TYPE_LABEL } from '@alta/shared';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, ArrowLeft, Eye, EyeOff, ImagePlus, Plus, Star, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { BottleMark } from '@/components/brand';
import { ActionDialog, EmptyState, ErrorState, Field, LoadingState, NativeSelect, PageHeader, Panel, QueryState, SoftBadge, SubmitButton, TextField } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { AVAILABILITY_LABEL, slugify, type Taxonomy, useAllProducts, useProductById, useTaxonomy } from '@/features/catalog/api';
import { must, supabase } from '@/lib/client';
import type { Product } from '@/lib/types';

const STATUS_LABEL: Record<string, string> = { draft: 'Rascunho', published: 'Publicado', hidden: 'Oculto' };
const toList = (value: string) => value.split(',').map((v) => v.trim()).filter(Boolean);

export function CatalogAdminPage() {
  const query = useAllProducts();
  const client = useQueryClient();
  const [search, setSearch] = useState('');

  async function patch(id: string, values: Partial<Product>) {
    const { error } = await supabase.from('products').update(values).eq('id', id);
    if (error) toast.error(error.message);
    await client.invalidateQueries({ queryKey: ['catalog'] });
  }

  const rows = (query.data ?? []).filter((p) => !search.trim() || `${p.name} ${p.code ?? ''} ${p.brand?.name ?? ''}`.toLowerCase().includes(search.toLowerCase()));

  return (
    <div>
      <PageHeader
        title="Catálogo"
        description="Perfumes exibidos no site. Este catálogo é separado do estoque individual dos clientes."
        actions={
          <Button asChild>
            <Link to="/admin/catalogo/novo">
              <Plus className="size-4" /> Cadastrar perfume
            </Link>
          </Button>
        }
      />
      <Tabs defaultValue="products">
        <TabsList className="max-w-full justify-start overflow-x-auto">
          <TabsTrigger value="products">Perfumes</TabsTrigger>
          <TabsTrigger value="brands">Marcas</TabsTrigger>
          <TabsTrigger value="categories">Categorias</TabsTrigger>
          <TabsTrigger value="families">Famílias olfativas</TabsTrigger>
        </TabsList>
        <TabsContent value="products" className="mt-6">
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar perfume, código ou marca" aria-label="Buscar no catálogo" className="mb-4 max-w-md" />
          <QueryState
            query={query}
            isEmpty={() => rows.length === 0}
            empty={
              <EmptyState
                title="Nenhum perfume cadastrado"
                description="Cadastre o primeiro perfume para ele aparecer no site."
                action={
                  <Button asChild size="sm" variant="outline">
                    <Link to="/admin/catalogo/novo">Cadastrar perfume</Link>
                  </Button>
                }
              />
            }
          >
            {() => (
              <div className="overflow-x-auto border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Perfume</TableHead>
                      <TableHead>Código</TableHead>
                      <TableHead>Tipo</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Disponibilidade</TableHead>
                      <TableHead className="text-right">Ações</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((product) => (
                      <TableRow key={product.id}>
                        <TableCell>
                          <div className="flex items-center gap-3">
                            <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden bg-background">
                              {product.images?.[0] ? <img src={product.images[0].url} alt="" className="size-full object-cover" /> : <BottleMark className="size-6" />}
                            </div>
                            <div>
                              <Link to={`/admin/catalogo/${product.id}`} className="text-primary hover:underline">
                                {product.name}
                              </Link>
                              <span className="block text-xs text-muted-foreground">{product.brand?.name ?? 'Sem marca'}</span>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="tabular text-sm">{product.code ?? '—'}</TableCell>
                        <TableCell className="text-sm">{PERFUME_TYPE_LABEL[product.perfume_type ?? ''] ?? '—'}</TableCell>
                        <TableCell>
                          <SoftBadge tone={product.status === 'published' ? 'ok' : undefined}>{STATUS_LABEL[product.status]}</SoftBadge>
                        </TableCell>
                        <TableCell className="text-sm">{AVAILABILITY_LABEL[product.availability]}</TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          <Button variant="ghost" size="icon" aria-label={product.is_featured ? 'Remover destaque' : 'Destacar'} title={product.is_featured ? 'Remover destaque' : 'Destacar'} onClick={() => patch(product.id, { is_featured: !product.is_featured })}>
                            <Star className={`size-4 ${product.is_featured ? 'fill-primary text-primary' : ''}`} />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={product.status === 'published' ? 'Ocultar' : 'Publicar'}
                            title={product.status === 'published' ? 'Ocultar' : 'Publicar'}
                            onClick={() => patch(product.id, { status: product.status === 'published' ? 'hidden' : 'published' })}
                          >
                            {product.status === 'published' ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </QueryState>
        </TabsContent>
        <TabsContent value="brands" className="mt-6">
          <TaxonomyManager table="brands" label="marca" />
        </TabsContent>
        <TabsContent value="categories" className="mt-6">
          <TaxonomyManager table="categories" label="categoria" />
        </TabsContent>
        <TabsContent value="families" className="mt-6">
          <TaxonomyManager table="olfactory_families" label="família olfativa" />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function TaxonomyManager({ table, label }: { table: Taxonomy; label: string }) {
  const query = useTaxonomy(table);
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: ['taxonomy', table] });
  const save = async (name: string, id?: string) => {
    const values = { name, slug: slugify(name) };
    const { error } = id ? await supabase.from(table).update(values).eq('id', id) : await supabase.from(table).insert(values);
    if (error) throw new Error(error.code === '23505' ? `Já existe ${label} com este nome.` : error.message);
    await refresh();
  };
  return (
    <div className="max-w-xl">
      <ActionDialog
        trigger={
          <Button variant="outline" size="sm" className="mb-4">
            <Plus className="size-4" /> Adicionar {label}
          </Button>
        }
        title={`Adicionar ${label}`}
        fields={[{ name: 'name', label: 'Nome', required: true }]}
        submitLabel="Adicionar"
        onSubmit={({ name }) => save(name!)}
      />
      <QueryState query={query} rows={3} empty={<p className="text-sm text-muted-foreground">Nenhum registro.</p>}>
        {(rows) => (
          <ul className="divide-y border-y">
            {rows.map((row) => (
              <li key={row.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                {row.name}
                <span className="flex gap-1">
                  <ActionDialog
                    trigger={<Button variant="ghost" size="sm">Renomear</Button>}
                    title={`Renomear ${label}`}
                    fields={[{ name: 'name', label: 'Nome', required: true, defaultValue: row.name }]}
                    submitLabel="Salvar"
                    onSubmit={({ name }) => save(name!, row.id)}
                  />
                  <ActionDialog
                    trigger={
                      <Button variant="ghost" size="icon" aria-label={`Excluir ${row.name}`}>
                        <Trash2 className="size-4" />
                      </Button>
                    }
                    title={`Excluir ${row.name}?`}
                    description="Perfumes vinculados ficam sem este campo."
                    destructive
                    submitLabel="Excluir"
                    onSubmit={async () => {
                      must(await supabase.from(table).delete().eq('id', row.id));
                      await refresh();
                    }}
                  />
                </span>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </div>
  );
}

interface VolumeDraft {
  key: string;
  volume_ml: string;
  price: string;
  available: boolean;
}

export function ProductEditPage() {
  const { id } = useParams();
  const isNew = !id || id === 'novo';
  const query = useProductById(isNew ? undefined : id);
  const brands = useTaxonomy('brands');
  const categories = useTaxonomy('categories');
  const families = useTaxonomy('olfactory_families');
  const navigate = useNavigate();
  const client = useQueryClient();
  const product = query.data;

  const [volumes, setVolumes] = useState<VolumeDraft[]>([]);
  const [images, setImages] = useState<{ id?: string; url: string; alt: string | null }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    if (product) {
      setVolumes((product.volumes ?? []).map((v) => ({ key: v.id, volume_ml: String(v.volume_ml), price: v.price_cents !== null ? (v.price_cents / 100).toFixed(2).replace('.', ',') : '', available: v.available })));
      setImages(product.images ?? []);
    }
  }, [product]);

  if (!isNew && query.isLoading) return <LoadingState />;
  if (!isNew && query.isError) return <ErrorState message={(query.error as Error).message} onRetry={() => query.refetch()} />;

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        if (!file.type.startsWith('image/')) throw new Error('Envie apenas imagens.');
        const path = `products/${crypto.randomUUID()}.${file.name.split('.').pop()}`;
        const { error: uploadError } = await supabase.storage.from('catalog').upload(path, file, { cacheControl: '31536000' });
        if (uploadError) throw uploadError;
        const url = supabase.storage.from('catalog').getPublicUrl(path).data.publicUrl;
        setImages((current) => [...current, { url, alt: null }]);
      }
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setUploading(false);
    }
  }

  function moveImage(index: number, delta: number) {
    setImages((current) => {
      const next = [...current];
      const [item] = next.splice(index, 1);
      next.splice(index + delta, 0, item!);
      return next;
    });
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const d = new FormData(event.currentTarget);
    const name = String(d.get('name')).trim();
    const values = {
      name,
      slug: String(d.get('slug') || slugify(name)),
      code: String(d.get('code') ?? '').trim() || null,
      perfume_type: d.get('perfume_type') || null,
      brand_id: d.get('brand_id') || null,
      category_id: d.get('category_id') || null,
      family_id: d.get('family_id') || null,
      concentration: d.get('concentration') || null,
      short_description: d.get('short_description') || null,
      description: d.get('description') || null,
      additional_info: d.get('additional_info') || null,
      notes_top: toList(String(d.get('notes_top'))),
      notes_heart: toList(String(d.get('notes_heart'))),
      notes_base: toList(String(d.get('notes_base'))),
      status: d.get('status'),
      availability: d.get('availability'),
      is_featured: d.get('is_featured') === 'on',
      sort_order: Number(d.get('sort_order')) || 0,
    };

    setPending(true);
    setError(null);
    try {
      const saved = isNew ? await supabase.from('products').insert(values).select('id').single() : await supabase.from('products').update(values).eq('id', id!).select('id').single();
      if (saved.error) throw new Error(saved.error.code === '23505' ? 'Já existe um perfume com este código ou endereço (slug).' : saved.error.message);
      const productId = saved.data.id as string;

      must(await supabase.from('product_volumes').delete().eq('product_id', productId));
      const volumeRows = volumes
        .filter((v) => Number(v.volume_ml.replace(',', '.')) > 0)
        .map((v) => ({ product_id: productId, volume_ml: Number(v.volume_ml.replace(',', '.')), price_cents: v.price ? Math.round(Number(v.price.replace(/\./g, '').replace(',', '.')) * 100) : null, available: v.available }));
      if (volumeRows.length) must(await supabase.from('product_volumes').insert(volumeRows));

      must(await supabase.from('product_images').delete().eq('product_id', productId));
      if (images.length) must(await supabase.from('product_images').insert(images.map((img, index) => ({ product_id: productId, url: img.url, alt: img.alt ?? name, sort_order: index }))));

      await client.invalidateQueries({ queryKey: ['catalog'] });
      toast.success('Perfume salvo.');
      navigate('/admin/catalogo');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }

  return (
    <div>
      <Link to="/admin/catalogo" className="mb-4 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5" /> Voltar ao catálogo
      </Link>
      <PageHeader title={isNew ? 'Cadastrar perfume' : (product?.name ?? 'Editar perfume')} />
      <form key={product?.id ?? 'new'} onSubmit={submit} className="grid gap-6 lg:grid-cols-[1.6fr_1fr]">
        <div className="space-y-6">
          <Panel title="Informações">
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField name="name" label="Nome" required defaultValue={product?.name} className="sm:col-span-2" />
              <TextField name="code" label="Código" hint="Opcional. Dá para buscar por ele na Nova venda." defaultValue={product?.code ?? ''} />
              <Field label="Tipo" id="perfume_type" hint="Preenche o tipo sozinho na Nova venda.">
                <NativeSelect id="perfume_type" name="perfume_type" defaultValue={product?.perfume_type ?? ''}>
                  <option value="">Selecione</option>
                  {Object.entries(PERFUME_TYPE_LABEL).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field label="Marca" id="brand_id">
                <NativeSelect id="brand_id" name="brand_id" defaultValue={product?.brand_id ?? ''}>
                  <option value="">Selecione</option>
                  {brands.data?.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field label="Categoria" id="category_id">
                <NativeSelect id="category_id" name="category_id" defaultValue={product?.category_id ?? ''}>
                  <option value="">Selecione</option>
                  {categories.data?.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field label="Família olfativa" id="family_id">
                <NativeSelect id="family_id" name="family_id" defaultValue={product?.family_id ?? ''}>
                  <option value="">Selecione</option>
                  {families.data?.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <TextField name="concentration" label="Concentração" placeholder="Eau de Parfum" defaultValue={product?.concentration ?? ''} />
              <Field label="Resumo" id="short_description" className="sm:col-span-2">
                <Input id="short_description" name="short_description" defaultValue={product?.short_description ?? ''} />
              </Field>
              <Field label="Descrição" id="description" className="sm:col-span-2">
                <Textarea id="description" name="description" rows={5} defaultValue={product?.description ?? ''} />
              </Field>
              <Field label="Informações adicionais" id="additional_info" className="sm:col-span-2">
                <Textarea id="additional_info" name="additional_info" defaultValue={product?.additional_info ?? ''} />
              </Field>
            </div>
          </Panel>
          <Panel title="Notas olfativas">
            <div className="space-y-4">
              <TextField name="notes_top" label="Notas de topo" hint="Separe por vírgula." defaultValue={product?.notes_top.join(', ')} />
              <TextField name="notes_heart" label="Notas de coração" defaultValue={product?.notes_heart.join(', ')} />
              <TextField name="notes_base" label="Notas de fundo" defaultValue={product?.notes_base.join(', ')} />
            </div>
          </Panel>
          <Panel
            title="Volumes"
            actions={
              <Button type="button" variant="outline" size="sm" onClick={() => setVolumes((v) => [...v, { key: crypto.randomUUID(), volume_ml: '', price: '', available: true }])}>
                <Plus className="size-4" /> Adicionar volume
              </Button>
            }
          >
            {volumes.length === 0 && <p className="text-sm text-muted-foreground">Nenhum volume informado.</p>}
            <ul className="space-y-3">
              {volumes.map((volume, index) => {
                const update = (patch: Partial<VolumeDraft>) => setVolumes((list) => list.map((v, i) => (i === index ? { ...v, ...patch } : v)));
                return (
                  <li key={volume.key} className="grid grid-cols-[1fr_1fr_auto_auto] items-end gap-3">
                    <TextField label="ml" inputMode="decimal" value={volume.volume_ml} onChange={(e) => update({ volume_ml: e.target.value })} />
                    <TextField label="Preço (opcional)" inputMode="decimal" value={volume.price} onChange={(e) => update({ price: e.target.value })} />
                    <label className="flex h-9 items-center gap-2 text-xs">
                      <Switch checked={volume.available} onCheckedChange={(c) => update({ available: c })} /> Disponível
                    </label>
                    <Button type="button" variant="ghost" size="icon" aria-label="Remover volume" onClick={() => setVolumes((list) => list.filter((_, i) => i !== index))}>
                      <Trash2 className="size-4" />
                    </Button>
                  </li>
                );
              })}
            </ul>
          </Panel>
        </div>
        <aside className="space-y-6">
          <Panel title="Publicação">
            <div className="space-y-4">
              <Field label="Status" id="status">
                <NativeSelect id="status" name="status" defaultValue={product?.status ?? 'draft'}>
                  {Object.entries(STATUS_LABEL).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field label="Disponibilidade" id="availability">
                <NativeSelect id="availability" name="availability" defaultValue={product?.availability ?? 'available'}>
                  {Object.entries(AVAILABILITY_LABEL).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="is_featured" defaultChecked={product?.is_featured} className="accent-[var(--primary)]" /> Destacar na home
              </label>
              <TextField name="sort_order" label="Ordem de exibição" type="number" defaultValue={product?.sort_order ?? 0} />
              <TextField name="slug" label="Endereço da página" hint="Gerado pelo nome se ficar em branco." defaultValue={product?.slug ?? ''} />
            </div>
          </Panel>
          <Panel title="Imagens">
            <ul className="space-y-2">
              {images.map((image, index) => (
                <li key={image.url} className="flex items-center gap-2">
                  <img src={image.url} alt="" className="size-14 object-cover" />
                  <span className="flex-1 text-xs text-muted-foreground">{index === 0 ? 'Imagem principal' : `Imagem ${index + 1}`}</span>
                  <Button type="button" variant="ghost" size="icon" disabled={index === 0} aria-label="Subir" onClick={() => moveImage(index, -1)}>
                    <ArrowUp className="size-4" />
                  </Button>
                  <Button type="button" variant="ghost" size="icon" disabled={index === images.length - 1} aria-label="Descer" onClick={() => moveImage(index, 1)}>
                    <ArrowDown className="size-4" />
                  </Button>
                  <Button type="button" variant="ghost" size="icon" aria-label="Remover imagem" onClick={() => setImages((list) => list.filter((_, i) => i !== index))}>
                    <Trash2 className="size-4" />
                  </Button>
                </li>
              ))}
            </ul>
            <label className="mt-3 flex cursor-pointer items-center justify-center gap-2 border border-dashed p-4 text-sm text-muted-foreground hover:text-foreground">
              <ImagePlus className="size-4" /> {uploading ? 'Enviando…' : 'Enviar imagens'}
              <input type="file" accept="image/*" multiple className="sr-only" onChange={(e) => void upload(e.target.files)} />
            </label>
          </Panel>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <SubmitButton type="submit" pending={pending} size="lg" className="w-full">
            Salvar perfume
          </SubmitButton>
        </aside>
      </form>
    </div>
  );
}
