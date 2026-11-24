import { formatDateTime, IMPORT_FIELDS, type ImportKind, STOCK_PAYMENT_LABEL, STOCK_PRODUCTION_LABEL } from '@alta/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Upload } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { EmptyState, Field, NativeSelect, PageHeader, Panel, QueryState, SoftBadge, StatCard, SubmitButton } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api, must, supabase } from '@/lib/client';

interface SheetInfo {
  name: string;
  headers: string[];
  row_count: number;
  sample: Record<string, string>[];
}

interface UploadResult {
  id: string;
  file_name: string;
  sheets: SheetInfo[];
  already_imported_at: string | null;
  suggestions: Record<ImportKind, Record<string, Record<string, string>>>;
}

interface Report {
  totals: { total: number; created: number; updated: number; ignored: number; protected: number; error: number };
  rows: { row: number; result: string; messages: string[]; summary: Record<string, unknown> }[];
  unmapped_values: { payment_status: string[]; production_status: string[] };
  unlinked_customers: string[];
  file_already_imported: boolean;
  sheets?: Record<string, number>;
}

const RESULT_LABEL: Record<string, string> = { created: 'Novo', updated: 'Atualização', ignored: 'Ignorado', protected: 'Protegido', error: 'Erro' };

function ReportView({ report, committed }: { report: Report; committed: boolean }) {
  const [filter, setFilter] = useState<string>('attention');
  const rows = report.rows.filter((r) => (filter === 'attention' ? r.messages.length > 0 : filter === 'all' ? true : r.result === filter));
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <StatCard label="Linhas" value={report.totals.total} />
        <StatCard label={committed ? 'Importados' : 'Novos'} value={report.totals.created} />
        <StatCard label={committed ? 'Atualizados' : 'A atualizar'} value={report.totals.updated} />
        <StatCard label="Ignorados" value={report.totals.ignored} />
        <StatCard label="Protegidos" value={report.totals.protected} hint="Movimentados no sistema" />
        <StatCard label="Erros" value={report.totals.error} tone={report.totals.error ? 'bad' : undefined} />
      </div>
      {report.sheets && (
        <p className="border p-3 text-sm text-muted-foreground">
          <strong className="text-foreground">Abas lidas:</strong>{" "}
          {Object.entries(report.sheets)
            .map(([sheet, count]) => `${sheet} (${count})`)
            .join(" · ")}
        </p>
      )}
      {report.unlinked_customers.length > 0 && (
        <p className="border p-3 text-sm text-muted-foreground">
          <strong className="text-foreground">{report.unlinked_customers.length} clientes sem conta:</strong> os itens ficam guardados e são vinculados quando o cadastro de cada cliente for aprovado. {report.unlinked_customers.slice(0, 12).join(', ')}
          {report.unlinked_customers.length > 12 ? '…' : ''}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <NativeSelect className="w-56" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filtrar linhas">
          <option value="attention">Linhas com avisos</option>
          <option value="all">Todas as linhas</option>
          {Object.entries(RESULT_LABEL).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </NativeSelect>
        <span className="tabular text-xs text-muted-foreground">{rows.length} linhas</span>
      </div>
      {rows.length > 0 && (
        <div className="max-h-96 overflow-auto border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Linha</TableHead>
                <TableHead>Resultado</TableHead>
                <TableHead>Registro</TableHead>
                <TableHead>Mensagens</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.slice(0, 500).map((row, index) => (
                <TableRow key={index}>
                  <TableCell className="tabular">{row.row}</TableCell>
                  <TableCell>
                    <SoftBadge tone={row.result === 'error' ? 'bad' : row.result === 'protected' ? 'warn' : row.result === 'created' || row.result === 'updated' ? 'ok' : undefined}>{RESULT_LABEL[row.result]}</SoftBadge>
                  </TableCell>
                  <TableCell className="text-xs">{Object.values(row.summary).filter((v) => typeof v === 'string').join(' · ')}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{row.messages.join(' ')}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

export function ImporterPage() {
  const client = useQueryClient();
  const [batch, setBatch] = useState<UploadResult | null>(null);
  const [kind, setKind] = useState<ImportKind>('sales');
  const [sheet, setSheet] = useState('');
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [paymentMap, setPaymentMap] = useState<Record<string, string>>({});
  const [productionMap, setProductionMap] = useState<Record<string, string>>({});
  const [quantityIsVolume, setQuantityIsVolume] = useState(false);
  const [skipDuplicates, setSkipDuplicates] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const [committed, setCommitted] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const history = useQuery({
    queryKey: ['imports'],
    queryFn: async () =>
      must(await supabase.from('import_batches').select('id, file_name, kind, sheet_name, status, total_rows, created_count, updated_count, ignored_count, protected_count, error_count, committed_at, created_at').order('created_at', { ascending: false }).limit(50)) as {
        id: string;
        file_name: string;
        kind: string | null;
        status: string;
        total_rows: number;
        created_count: number;
        updated_count: number;
        ignored_count: number;
        protected_count: number;
        error_count: number;
        committed_at: string | null;
        created_at: string;
      }[],
  });

  const current = batch?.sheets.find((s) => s.name === sheet);
  const fields = IMPORT_FIELDS[kind] as Record<string, { label: string; required: boolean }>;

  function chooseSheet(name: string, k: ImportKind = kind, source: UploadResult | null = batch) {
    setSheet(name);
    setMapping(source?.suggestions[k]?.[name] ?? {});
    setReport(null);
  }

  const reset = () => {
    setBatch(null);
    setSheet('');
    setMapping({});
    setReport(null);
    setCommitted(false);
    setPaymentMap({});
    setProductionMap({});
    setError(null);
  };

  async function upload(file: File | undefined) {
    if (!file) return;
    reset();
    setPending('upload');
    try {
      const form = new FormData();
      form.append('file', file);
      const result = await api<UploadResult>('/api/admin/imports', { formData: form });
      setBatch(result);
      const firstName = result.sheets[0]?.name ?? '';
      chooseSheet(firstName, kind, result);
      await client.invalidateQueries({ queryKey: ['imports'] });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(null);
    }
  }

  const config = () => ({
    kind,
    sheet,
    mapping: Object.fromEntries(Object.entries(mapping).filter(([, v]) => v)),
    value_maps: { payment_status: paymentMap, production_status: productionMap },
    options: { quantity_is_volume: quantityIsVolume, skip_file_duplicates: skipDuplicates },
  });

  async function validate() {
    setPending('validate');
    setError(null);
    try {
      setReport(await api<Report>(`/api/admin/imports/${batch!.id}/validate`, { body: config() }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(null);
    }
  }

  async function commit() {
    setPending('commit');
    setError(null);
    try {
      setReport(await api<Report>(`/api/admin/imports/${batch!.id}/commit`, { body: config() }));
      setCommitted(true);
      toast.success('Importação concluída.');
      await Promise.all(['imports', 'stock', 'customers', 'overview', 'sheet-records'].map((k) => client.invalidateQueries({ queryKey: [k] })));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(null);
    }
  }

  async function discard() {
    if (batch) await api(`/api/admin/imports/${batch.id}/discard`, { method: 'POST' }).catch(() => {});
    reset();
    await client.invalidateQueries({ queryKey: ['imports'] });
  }

  return (
    <div>
      <PageHeader title="Importar planilha" description="Traga clientes e vendas do Excel. Depois de importados, os dados passam a ser controlados aqui: uma nova planilha nunca sobrescreve reservas ou movimentações do sistema." />

      {!batch && (
        <label className="flex cursor-pointer flex-col items-center gap-3 border border-dashed py-14 text-center transition-colors hover:border-primary">
          <Upload className="size-6 text-primary" />
          <span>{pending === 'upload' ? 'Lendo a planilha…' : 'Selecione o arquivo .xlsx'}</span>
          <span className="text-xs text-muted-foreground">Até 15 MB. O arquivo é lido no servidor e nada é gravado antes da sua confirmação.</span>
          <input type="file" accept=".xlsx" className="sr-only" disabled={Boolean(pending)} onChange={(e) => void upload(e.target.files?.[0])} />
        </label>
      )}
      {error && (
        <p className="mt-4 border border-destructive/40 p-3 text-sm text-destructive" role="alert">
          {error}
        </p>
      )}

      {batch && (
        <div className="space-y-6">
          {batch.already_imported_at && !committed && (
            <p className="flex items-center gap-2 border border-warning/50 p-3 text-sm text-warning">
              <AlertTriangle className="size-4 shrink-0" /> Este mesmo arquivo já foi importado em {formatDateTime(batch.already_imported_at)}. Registros iguais serão ignorados.
            </p>
          )}
          {!committed && (
            <>
              <Panel title={`1. Aba e tipo de dado — ${batch.file_name}`}>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Aba" id="sheet">
                    <NativeSelect id="sheet" value={sheet} onChange={(e) => chooseSheet(e.target.value)}>
                      {batch.sheets.map((s) => (
                        <option key={s.name} value={s.name}>
                          {s.name} ({s.row_count} linhas)
                        </option>
                      ))}
                    </NativeSelect>
                  </Field>
                  <Field label="Esta aba contém" id="kind">
                    <NativeSelect
                      id="kind"
                      value={kind}
                      onChange={(e) => {
                        const k = e.target.value as ImportKind;
                        setKind(k);
                        chooseSheet(sheet, k);
                      }}
                    >
                      <option value="sales">Vendas / estoque dos clientes</option>
                      <option value="customers">Cadastro de clientes</option>
                      <option value="controls">Controles: demais abas da planilha Alta Decants</option>
                    </NativeSelect>
                  </Field>
                </div>
                {current && current.sample.length > 0 && (
                  <div className="mt-5 max-h-64 overflow-auto border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          {current.headers.map((h) => (
                            <TableHead key={h} className="whitespace-nowrap">
                              {h}
                            </TableHead>
                          ))}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {current.sample.map((row, i) => (
                          <TableRow key={i}>
                            {current.headers.map((h) => (
                              <TableCell key={h} className="text-xs whitespace-nowrap">
                                {row[h] ?? ''}
                              </TableCell>
                            ))}
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </Panel>

              <Panel title={kind === 'controls' ? '2. Abas de controle' : '2. Correspondência de colunas'}>
                {kind === 'controls' && (
                  <p className="text-sm text-muted-foreground">
                    ENVIOS, COMPRAS, CAIXA TRW, CAIXA C6, FLUXO DE CAIXA, EXTRAS (strikes, créditos, descontos e ponto), FRETE e Programação Nicho são lidas pelo nome da aba, sem escolher colunas, e vão para Controles. Da aba Vendas - DesAra vem o R$/ml de custo das vendas já importadas: importe a aba VENDAS antes. Linhas já importadas são ignoradas.
                  </p>
                )}
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {Object.entries(fields).map(([field, def]) => (
                    <Field key={field} label={`${def.label}${def.required ? ' *' : ''}`} id={field}>
                      <NativeSelect
                        id={field}
                        value={mapping[field] ?? ''}
                        onChange={(e) => {
                          setMapping((m) => ({ ...m, [field]: e.target.value }));
                          setReport(null);
                        }}
                      >
                        <option value="">Não importar</option>
                        {current?.headers.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </NativeSelect>
                    </Field>
                  ))}
                </div>
                {kind === 'sales' && (
                  <div className="mt-5 space-y-2 text-sm">
                    <label className="flex items-center gap-3">
                      <Checkbox checked={quantityIsVolume} onCheckedChange={(c) => { setQuantityIsVolume(c === true); setReport(null); }} /> A coluna de quantidade representa os ml do decant
                    </label>
                    <label className="flex items-center gap-3">
                      <Checkbox checked={skipDuplicates} onCheckedChange={(c) => { setSkipDuplicates(c === true); setReport(null); }} /> Ignorar linhas idênticas dentro da planilha
                    </label>
                  </div>
                )}
                <SubmitButton pending={pending === 'validate'} className="mt-5" onClick={validate}>
                  Validar registros
                </SubmitButton>
              </Panel>

              {report && (report.unmapped_values.payment_status.length > 0 || report.unmapped_values.production_status.length > 0) && (
                <Panel title="3. Valores que precisam de correspondência">
                  <div className="grid gap-4 sm:grid-cols-2">
                    {report.unmapped_values.payment_status.map((value) => (
                      <Field key={value} label={`Pagamento: "${value}"`} id={`p-${value}`}>
                        <NativeSelect id={`p-${value}`} value={paymentMap[value] ?? ''} onChange={(e) => setPaymentMap((m) => ({ ...m, [value]: e.target.value }))}>
                          <option value="">Selecione</option>
                          {Object.entries(STOCK_PAYMENT_LABEL).map(([v, l]) => (
                            <option key={v} value={v}>
                              {l}
                            </option>
                          ))}
                        </NativeSelect>
                      </Field>
                    ))}
                    {report.unmapped_values.production_status.map((value) => (
                      <Field key={value} label={`Produção: "${value}"`} id={`s-${value}`}>
                        <NativeSelect id={`s-${value}`} value={productionMap[value] ?? ''} onChange={(e) => setProductionMap((m) => ({ ...m, [value]: e.target.value }))}>
                          <option value="">Selecione</option>
                          {Object.entries(STOCK_PRODUCTION_LABEL).map(([v, l]) => (
                            <option key={v} value={v}>
                              {l}
                            </option>
                          ))}
                        </NativeSelect>
                      </Field>
                    ))}
                  </div>
                  <SubmitButton pending={pending === 'validate'} variant="outline" className="mt-4" onClick={validate}>
                    Validar novamente
                  </SubmitButton>
                </Panel>
              )}
            </>
          )}

          {report && (
            <Panel title={committed ? 'Relatório da importação' : 'Pré-visualização do resultado'}>
              {committed && (
                <p className="mb-4 flex items-center gap-2 text-sm text-success">
                  <CheckCircle2 className="size-4" /> Importação concluída e registrada no histórico.
                </p>
              )}
              <ReportView report={report} committed={committed} />
              <div className="mt-5 flex flex-wrap gap-2">
                {committed ? (
                  <>
                    <Button onClick={reset}>Importar outra planilha</Button>
                    <Button asChild variant="outline">
                      <Link to={kind === 'controls' ? '/admin/controles' : kind === 'sales' ? '/admin/vendas' : '/admin/clientes'}>{kind === 'controls' ? 'Ver controles' : kind === 'sales' ? 'Ver vendas' : 'Ver clientes'}</Link>
                    </Button>
                  </>
                ) : (
                  <>
                    <SubmitButton pending={pending === 'commit'} onClick={commit} disabled={report.totals.created + report.totals.updated === 0}>
                      Confirmar importação
                    </SubmitButton>
                    <Button variant="ghost" onClick={discard}>
                      Descartar
                    </Button>
                  </>
                )}
              </div>
              {!committed && report.totals.error > 0 && <p className="mt-2 text-xs text-muted-foreground">Linhas com erro ficam de fora e aparecem no relatório. Corrija a planilha e importe de novo: o que já entrou é reconhecido.</p>}
            </Panel>
          )}
        </div>
      )}

      <section className="mt-12">
        <h2 className="display mb-4 text-2xl text-gold-light">Histórico de importações</h2>
        <QueryState query={history} rows={2} empty={<EmptyState title="Nenhuma importação realizada" />}>
          {(rows) => (
            <div className="overflow-x-auto border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Arquivo</TableHead>
                    <TableHead>Tipo</TableHead>
                    <TableHead>Situação</TableHead>
                    <TableHead className="text-right">Novos</TableHead>
                    <TableHead className="text-right">Atualizados</TableHead>
                    <TableHead className="text-right">Ignorados</TableHead>
                    <TableHead className="text-right">Protegidos</TableHead>
                    <TableHead className="text-right">Erros</TableHead>
                    <TableHead>Data</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((b) => (
                    <TableRow key={b.id}>
                      <TableCell>{b.file_name}</TableCell>
                      <TableCell>{b.kind === 'sales' ? 'Vendas' : b.kind === 'customers' ? 'Clientes' : b.kind === 'controls' ? 'Controles' : '—'}</TableCell>
                      <TableCell>{b.status === 'committed' ? 'Concluída' : b.status === 'discarded' ? 'Descartada' : 'Não confirmada'}</TableCell>
                      <TableCell className="tabular text-right">{b.created_count}</TableCell>
                      <TableCell className="tabular text-right">{b.updated_count}</TableCell>
                      <TableCell className="tabular text-right">{b.ignored_count}</TableCell>
                      <TableCell className="tabular text-right">{b.protected_count}</TableCell>
                      <TableCell className="tabular text-right">{b.error_count}</TableCell>
                      <TableCell className="tabular text-xs text-muted-foreground">{formatDateTime(b.committed_at ?? b.created_at)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </QueryState>
      </section>
    </div>
  );
}
