import { formatDate } from '@alta/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Pencil, Plus, Target } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Navigate, NavLink, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ActionDialog, EmptyState, Field, NativeSelect, PageHeader, QueryState, StatCard, SubmitButton, TextField } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { must, rpc, supabase } from '@/lib/client';
import {
  BOOK_GROUPS,
  BOOKS,
  type Book,
  type BookData,
  type BookField,
  type BookValue,
  bookById,
  formatHours,
  parseDecimal,
  parseSignedMoney,
} from '@/lib/sheet-books';
import { cn } from '@/lib/utils';

interface SheetRecord {
  id: string;
  book: string;
  data: BookData;
  created_at: string;
  updated_at: string;
}

const PAGE = 200;
const META_KEY = 'controles.nicho_meta_cents';
const moneyFmt = (cents: number, currency = 'BRL') => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency });
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

function display(field: BookField, value: BookValue) {
  if (value === null || value === undefined || value === '') return field.type === 'check' ? '' : '—';
  switch (field.type) {
    case 'money':
      return typeof value === 'number' ? moneyFmt(value) : String(value);
    case 'usd':
      return typeof value === 'number' ? moneyFmt(value, 'USD') : String(value);
    case 'date':
      return formatDate(String(value));
    case 'number':
      return typeof value === 'number' ? value.toLocaleString('pt-BR') : String(value);
    case 'check':
      return value ? <Check className="mx-auto size-4 text-primary" aria-label="OK" /> : '';
    default:
      return String(value);
  }
}

function displayComputed(format: string, value: number | string | null) {
  if (value === null) return '—';
  if (typeof value === 'string') return value;
  if (format === 'money') return moneyFmt(value);
  if (format === 'percent') return `${Math.round(value * 100)}%`;
  if (format === 'hours') return formatHours(value);
  return String(value);
}

const isNumeric = (f: BookField) => f.type === 'money' || f.type === 'usd' || f.type === 'number';

export function ControlsPage() {
  const { book: bookId } = useParams();
  const book = bookById(bookId);
  if (!book) return <Navigate to={`/admin/controles/${BOOKS[0]!.id}`} replace />;
  return <BookView key={book.id} book={book} />;
}

function BookTabs({ active }: { active: string }) {
  return (
    <nav aria-label="Abas da planilha" className="mb-6 space-y-3">
      {BOOK_GROUPS.map((group) => (
        <div key={group.label} className="flex flex-wrap items-center gap-1.5">
          <span className="eyebrow mr-2 w-24 shrink-0">{group.label}</span>
          {group.ids.map((id) => {
            const b = bookById(id)!;
            return (
              <NavLink
                key={id}
                to={`/admin/controles/${id}`}
                className={cn(
                  'rounded-md border px-3 py-1.5 text-sm transition-colors',
                  id === active ? 'border-primary bg-accent text-gold-light' : 'border-transparent text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                {b.title}
              </NavLink>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

function BookView({ book }: { book: Book }) {
  const [params, setParams] = useSearchParams();
  const search = params.get('busca') ?? '';
  const month = params.get('mes') ?? '';
  const [limit, setLimit] = useState(PAGE);
  const [editing, setEditing] = useState<SheetRecord | null | 'new'>(null);
  const client = useQueryClient();

  const query = useQuery({
    queryKey: ['sheet-records', book.id],
    queryFn: async () => must(await supabase.from('sheet_records').select('id, book, data, created_at, updated_at').eq('book', book.id).order('created_at', { ascending: false }).limit(10000)) as SheetRecord[],
  });
  const meta = useQuery({
    queryKey: ['setting', META_KEY],
    enabled: book.id === 'programacao_nicho',
    queryFn: async () => (must(await supabase.from('settings').select('value').eq('key', META_KEY).maybeSingle()) as { value: number } | null)?.value ?? null,
  });

  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
    setLimit(PAGE);
  };

  const sorted = useMemo(() => {
    const list = [...(query.data ?? [])];
    if (book.dateKey) {
      const k = book.dateKey;
      list.sort((a, b) => String(b.data[k] ?? '').localeCompare(String(a.data[k] ?? '')) || b.created_at.localeCompare(a.created_at));
    }
    return list;
  }, [query.data, book.dateKey]);
  const months = useMemo(
    () => (book.dateKey ? [...new Set(sorted.map((r) => String(r.data[book.dateKey!] ?? '').slice(0, 7)).filter((m) => /^\d{4}-\d{2}$/.test(m)))] : []),
    [sorted, book.dateKey],
  );
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return sorted
      .filter((r) => !term || book.searchKeys.some((k) => String(r.data[k] ?? '').toLowerCase().includes(term)))
      .filter((r) => !month || !book.dateKey || String(r.data[book.dateKey] ?? '').startsWith(month));
  }, [sorted, search, month, book]);

  const summary = book.summary?.(rows.map((r) => r.data), { nichoMetaCents: typeof meta.data === 'number' ? meta.data : null }) ?? [];
  const columns = book.fields.filter((f) => !f.hideInTable);
  const refresh = () => client.invalidateQueries({ queryKey: ['sheet-records', book.id] });

  return (
    <div>
      <PageHeader
        eyebrow="Controles"
        title={book.title}
        description={
          <>
            {book.description} <span className="text-muted-foreground/80">Aba da planilha: {book.tab}.</span>
          </>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            {book.id === 'programacao_nicho' && <MetaButton current={typeof meta.data === 'number' ? meta.data : null} />}
            <Button onClick={() => setEditing('new')}>
              <Plus className="size-4" /> Novo registro
            </Button>
          </div>
        }
      />
      <BookTabs active={book.id} />

      {summary.length > 0 && (
        <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {summary.map((s) => (
            <StatCard key={s.label} label={s.label} value={s.value} hint={s.hint} tone={s.tone} />
          ))}
        </div>
      )}

      <div className="mb-4 grid gap-2 sm:grid-cols-3">
        <Input placeholder="Buscar" value={search} onChange={(e) => set('busca', e.target.value)} aria-label="Buscar" className="sm:col-span-2" />
        {book.dateKey && (
          <NativeSelect value={month} onChange={(e) => set('mes', e.target.value)} aria-label="Mês">
            <option value="">Todos os meses</option>
            {months.map((m) => (
              <option key={m} value={m}>
                {new Date(`${m}-01T12:00:00`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}
              </option>
            ))}
          </NativeSelect>
        )}
      </div>

      <QueryState query={query}>
        {() =>
          rows.length === 0 ? (
            <EmptyState title="Nenhum registro" description="Cadastre em Novo registro. Os campos são os mesmos da aba da planilha." />
          ) : (
            <>
              <div className="overflow-x-auto border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      {columns.map((f) => (
                        <TableHead key={f.key} className={cn(isNumeric(f) && 'text-right', f.type === 'check' && 'text-center')}>
                          {f.label}
                        </TableHead>
                      ))}
                      {book.computed?.map((c) => (
                        <TableHead key={c.key} className={c.format === 'text' ? '' : 'text-right'}>
                          {c.label}
                        </TableHead>
                      ))}
                      <TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.slice(0, limit).map((r) => (
                      <TableRow key={r.id}>
                        {columns.map((f) => (
                          <TableCell
                            key={f.key}
                            className={cn(isNumeric(f) && 'tabular text-right', f.type === 'date' && 'tabular whitespace-nowrap', f.type === 'check' && 'text-center', (f.type === 'text' || f.type === 'longtext') && 'max-w-64 truncate')}
                            title={f.type === 'text' || f.type === 'longtext' ? String(r.data[f.key] ?? '') : undefined}
                          >
                            {display(f, r.data[f.key] ?? null)}
                          </TableCell>
                        ))}
                        {book.computed?.map((c) => {
                          const v = c.value(r.data);
                          return (
                            <TableCell key={c.key} className={cn(c.format !== 'text' && 'tabular text-right', typeof v === 'number' && v < 0 && 'text-destructive')}>
                              {displayComputed(c.format, v)}
                            </TableCell>
                          );
                        })}
                        <TableCell>
                          <Button variant="ghost" size="icon" onClick={() => setEditing(r)} aria-label="Editar registro">
                            <Pencil className="size-4" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              {rows.length > limit && (
                <div className="mt-4 text-center">
                  <Button variant="outline" onClick={() => setLimit((l) => l + PAGE)}>
                    Mostrar mais ({rows.length - limit} restantes)
                  </Button>
                </div>
              )}
            </>
          )
        }
      </QueryState>

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="display text-2xl">
              {editing === 'new' ? 'Novo registro' : 'Editar registro'} · {book.title}
            </DialogTitle>
          </DialogHeader>
          {editing !== null && (
            <RecordForm
              key={editing === 'new' ? 'new' : editing.id}
              book={book}
              record={editing === 'new' ? null : editing}
              onDone={async () => {
                await refresh();
                setEditing(null);
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function toInputValue(field: BookField, value: BookValue): string {
  if (value === null || value === undefined) return '';
  if ((field.type === 'money' || field.type === 'usd') && typeof value === 'number') return (value / 100).toFixed(2).replace('.', ',');
  if (field.type === 'number' && typeof value === 'number') return String(value).replace('.', ',');
  return String(value);
}

function RecordForm({ book, record, onDone }: { book: Book; record: SheetRecord | null; onDone: () => Promise<void> }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checks, setChecks] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(book.fields.filter((f) => f.type === 'check').map((f) => [f.key, Boolean(record?.data[f.key] ?? f.defaultValue)])),
  );

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const data: BookData = { ...(record?.data ?? {}) };
    for (const f of book.fields) {
      if (f.type === 'check') {
        data[f.key] = checks[f.key] ?? false;
        continue;
      }
      const raw = String(form.get(f.key) ?? '').trim();
      let value: BookValue = raw || null;
      if (raw && (f.type === 'money' || f.type === 'usd')) {
        value = parseSignedMoney(raw);
        if (value === null || (!f.signed && value < 0)) {
          setError(`${f.label}: valor inválido.`);
          return;
        }
      } else if (raw && f.type === 'number') {
        value = parseDecimal(raw);
        if (value === null) {
          setError(`${f.label}: número inválido.`);
          return;
        }
      }
      if (f.required && (value === null || value === '')) {
        setError(`Preencha ${f.label}.`);
        return;
      }
      data[f.key] = value;
    }
    setPending(true);
    setError(null);
    try {
      if (record) must(await supabase.from('sheet_records').update({ data }).eq('id', record.id).select('id'));
      else must(await supabase.from('sheet_records').insert({ book: book.id, data }).select('id'));
      toast.success(record ? 'Registro atualizado.' : 'Registro salvo.');
      await onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }

  async function remove() {
    if (!record) return;
    must(await supabase.from('sheet_records').delete().eq('id', record.id).select('id'));
    toast.success('Registro excluído. A exclusão ficou na auditoria.');
    await onDone();
  }

  return (
    <>
    <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
      {book.fields.map((f) => {
        const initial = record ? record.data[f.key] ?? null : f.type === 'date' && f.required ? today() : (f.defaultValue ?? null);
        const span = f.type === 'longtext' || (f.type === 'text' && !f.suggestions && f.key !== 'cep') ? 'sm:col-span-2' : '';
        if (f.type === 'check') {
          return (
            <label key={f.key} className="flex items-center gap-2.5 text-sm">
              <Checkbox checked={checks[f.key] ?? false} onCheckedChange={(v) => setChecks((c) => ({ ...c, [f.key]: v === true }))} /> {f.label} ok
            </label>
          );
        }
        if (f.type === 'select') {
          return (
            <Field key={f.key} label={f.label} id={f.key} hint={f.hint}>
              <NativeSelect id={f.key} name={f.key} defaultValue={toInputValue(f, initial)} required={f.required}>
                {!f.required && <option value="">—</option>}
                {f.options!.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          );
        }
        if (f.type === 'longtext') {
          return (
            <Field key={f.key} label={f.label} id={f.key} hint={f.hint} className={span}>
              <Textarea id={f.key} name={f.key} rows={3} defaultValue={toInputValue(f, initial)} required={f.required} />
            </Field>
          );
        }
        const listId = f.suggestions ? `sugestoes-${book.id}-${f.key}` : undefined;
        return (
          <div key={f.key} className={span}>
            <TextField
              label={f.label}
              id={f.key}
              name={f.key}
              hint={f.hint}
              required={f.required}
              list={listId}
              autoComplete="off"
              type={f.type === 'date' ? 'date' : f.type === 'time' ? 'time' : 'text'}
              inputMode={isNumeric(f) ? 'decimal' : undefined}
              defaultValue={toInputValue(f, initial)}
            />
            {listId && (
              <datalist id={listId}>
                {f.suggestions!.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            )}
          </div>
        );
      })}
      {error && <p className="text-sm text-destructive sm:col-span-2">{error}</p>}
      <DialogFooter className="sm:col-span-2">
        <SubmitButton type="submit" pending={pending}>
          Salvar
        </SubmitButton>
      </DialogFooter>
    </form>
    {record && (
      <div className="mt-2 border-t pt-4">
        <ActionDialog
          trigger={
            <Button type="button" variant="ghost" className="text-destructive">
              Excluir registro
            </Button>
          }
          title="Excluir registro?"
          description="O registro sai da lista. A exclusão fica registrada na auditoria."
          submitLabel="Excluir"
          destructive
          onSubmit={remove}
        />
      </div>
    )}
    </>
  );
}

function MetaButton({ current }: { current: number | null }) {
  const client = useQueryClient();
  return (
    <ActionDialog
      trigger={
        <Button variant="outline">
          <Target className="size-4" /> Meta{current !== null ? `: ${moneyFmt(current)}` : ''}
        </Button>
      }
      title="Meta da Programação Nicho"
      description="Lucro líquido que a programação precisa somar no período."
      fields={[{ name: 'meta', label: 'Meta (R$)', defaultValue: current !== null ? (current / 100).toFixed(2).replace('.', ',') : '' }]}
      submitLabel="Salvar meta"
      successMessage="Meta salva."
      onSubmit={async (values) => {
        const cents = parseSignedMoney(values.meta ?? '');
        if (cents === null || cents < 0) throw new Error('Informe um valor válido.');
        await rpc('update_setting', { p_key: META_KEY, p_value: cents });
        await client.invalidateQueries({ queryKey: ['setting', META_KEY] });
      }}
    />
  );
}
