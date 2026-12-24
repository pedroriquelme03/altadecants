import { formatDateTime, staffSchema } from '@alta/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ActionDialog, EmptyState, Field, KeyValue, NativeSelect, PageHeader, Panel, QueryState, SoftBadge, SubmitButton, TextField } from '@/components/common';
import { BulkActionBar, BulkActionSpacer, type DataColumn, DataTable, DataTablePagination, usePagedQuery, usePagination, useRowSelection } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/lib/auth';
import { api, must, rpc, supabase } from '@/lib/client';
import { downloadCsv } from '@/lib/csv';

const TEMPLATE_LABEL: Record<string, string> = {
  email_verification: 'Verificação de cadastro',
  password_recovery: 'Recuperação de senha',
  staff_invite: 'Convite da equipe',
  account_approved: 'Aprovação de conta',
  freight_available: 'Frete disponível',
  payment_reminder: 'Lembrete de pagamento',
  payment_confirmed: 'Pagamento confirmado',
  order_cancelled_unpaid: 'Cancelamento por inadimplência',
  order_posted: 'Postagem e rastreamento',
  order_ready_pickup: 'Pronto para retirada',
  order_out_for_delivery: 'Saiu para entrega',
};

type EmailRow = { id: string; template: string; to_email: string; subject: string | null; status: string; attempts: number; last_error: string | null; sent_at: string | null; created_at: string };

const EMAIL_STATUS_LABEL: Record<string, string> = { sent: 'Enviado', failed: 'Falha', pending: 'Na fila', sending: 'Enviando', skipped: 'Ignorado' };

export function EmailLogPage() {
  const [status, setStatus] = useState('');
  const pagination = usePagination({ resetKey: status });
  const selection = useRowSelection<EmailRow>((row) => row.id, { resetKey: status });
  const query = usePagedQuery<EmailRow>(['emails', status], pagination, ({ from, to }) => {
    let q = supabase
      .from('email_outbox')
      .select('id, template, to_email, subject, status, attempts, last_error, sent_at, created_at', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(from, to);
    if (status) q = q.eq('status', status as 'sent');
    return q;
  });
  const columns: DataColumn<EmailRow>[] = [
    {
      id: 'template',
      header: 'Mensagem',
      primary: true,
      className: 'whitespace-normal',
      cell: (row) => (
        <>
          {TEMPLATE_LABEL[row.template] ?? row.template}
          {row.last_error && <span className="block max-w-sm truncate text-xs text-destructive" title={row.last_error}>{row.last_error}</span>}
        </>
      ),
    },
    { id: 'to', header: 'Destinatário', className: 'text-xs', cell: (row) => row.to_email },
    {
      id: 'status',
      header: 'Situação',
      cell: (row) => <SoftBadge tone={row.status === 'sent' ? 'ok' : row.status === 'failed' ? 'bad' : 'warn'}>{EMAIL_STATUS_LABEL[row.status] ?? row.status}</SoftBadge>,
    },
    { id: 'attempts', header: 'Tentativas', className: 'tabular text-right', cell: (row) => row.attempts },
    { id: 'date', header: 'Data', className: 'tabular text-xs text-muted-foreground', cell: (row) => formatDateTime(row.sent_at ?? row.created_at) },
  ];

  function exportSelected() {
    downloadCsv(
      'emails-selecionados.csv',
      ['Mensagem', 'Destinatário', 'Assunto', 'Situação', 'Tentativas', 'Erro', 'Criado em', 'Enviado em'],
      selection.rows.map((row) => [TEMPLATE_LABEL[row.template] ?? row.template, row.to_email, row.subject, EMAIL_STATUS_LABEL[row.status] ?? row.status, row.attempts, row.last_error, formatDateTime(row.created_at), row.sent_at ? formatDateTime(row.sent_at) : '']),
    );
  }

  return (
    <div>
      <PageHeader title="E-mails enviados" description="Histórico, tentativas e falhas das notificações automáticas." />
      <NativeSelect className="mb-6 max-w-xs" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filtrar por situação">
        <option value="">Todas as situações</option>
        <option value="sent">Enviados</option>
        <option value="pending">Na fila</option>
        <option value="failed">Com falha</option>
      </NativeSelect>
      <QueryState query={query} isEmpty={(data) => data.total === 0} empty={<EmptyState title="Nenhum e-mail registrado" />}>
        {(data) => (
          <>
            <DataTable rows={data.rows} columns={columns} getRowId={(row) => row.id} selection={selection} rowLabel={(row) => `e-mail para ${row.to_email}`} />
            <DataTablePagination pagination={pagination} total={data.total} loading={query.isPlaceholderData} itemLabel="e-mails" />
          </>
        )}
      </QueryState>
      <BulkActionSpacer active={selection.count > 0} />
      <BulkActionBar count={selection.count} onClear={selection.clear} itemLabel={['e-mail selecionado', 'e-mails selecionados']}>
        <Button size="sm" variant="outline" onClick={exportSelected}>
          <Download className="size-4" /> Exportar CSV
        </Button>
      </BulkActionBar>
    </div>
  );
}

interface AuditRow {
  id: number;
  actor_id: string | null;
  actor_role: string;
  action: string;
  entity: string;
  entity_id: string | null;
  before_data: unknown;
  after_data: unknown;
  created_at: string;
}

const ENTITY_LABEL: Record<string, string> = {
  profiles: 'Usuário',
  customers: 'Cliente',
  customer_addresses: 'Endereço',
  address_change_requests: 'Alteração de endereço',
  products: 'Perfume',
  brands: 'Marca',
  categories: 'Categoria',
  olfactory_families: 'Família olfativa',
  stock_items: 'Estoque',
  reservations: 'Reserva',
  quotes: 'Cotação',
  charges: 'Cobrança',
  payment_reviews: 'Análise de pagamento',
  cancellation_requests: 'Cancelamento',
  shipping_labels: 'Etiqueta',
  trackings: 'Rastreio',
  boxes: 'Embalagem',
  settings: 'Configuração',
  import_batches: 'Importação',
  sheet_records: 'Controle',
};

const ACTION_LABEL: Record<string, string> = { insert: 'Criação', update: 'Alteração', delete: 'Exclusão', cpf_revealed: 'CPF revelado', import_commit: 'Importação confirmada' };

export function AuditPage() {
  const [entity, setEntity] = useState('');
  const [search, setSearch] = useState('');
  const [detail, setDetail] = useState<AuditRow | null>(null);
  const filters = { entity, search: search.trim() };
  const pagination = usePagination({ resetKey: filters });
  const selection = useRowSelection<AuditRow>((row) => row.id, { resetKey: filters });
  const query = usePagedQuery<AuditRow>(['audit', filters], pagination, ({ from, to }) => {
    let q = supabase.from('audit_logs').select('*', { count: 'exact' }).order('id', { ascending: false }).range(from, to);
    if (filters.entity) q = q.eq('entity', filters.entity);
    if (filters.search) q = q.eq('entity_id', filters.search);
    return q;
  });
  const users = useQuery({
    queryKey: ['audit-users'],
    queryFn: async () => must(await supabase.from('profiles').select('id, full_name')) as { id: string; full_name: string }[],
  });
  const nameOf = (id: string | null) => users.data?.find((u) => u.id === id)?.full_name ?? '';

  const columns: DataColumn<AuditRow>[] = [
    { id: 'date', header: 'Data', className: 'tabular text-xs whitespace-nowrap text-muted-foreground', cell: (row) => formatDateTime(row.created_at) },
    {
      id: 'actor',
      header: 'Autor',
      className: 'text-xs',
      cell: (row) => (
        <>
          {nameOf(row.actor_id) || row.actor_role}
          <span className="block text-muted-foreground">{row.actor_role}</span>
        </>
      ),
    },
    { id: 'action', header: 'Ação', primary: true, cell: (row) => `${ACTION_LABEL[row.action] ?? row.action} · ${ENTITY_LABEL[row.entity] ?? row.entity}` },
    {
      id: 'entity',
      header: 'Registro',
      className: 'text-xs',
      cell: (row) => <span className="tabular block max-w-[12rem] truncate text-muted-foreground">{row.entity_id}</span>,
    },
    {
      id: 'detail',
      header: <span className="sr-only">Detalhes</span>,
      mobileLabel: null,
      cell: (row) => (
        <Button variant="ghost" size="sm" onClick={() => setDetail(row)}>
          Detalhes
        </Button>
      ),
    },
  ];

  function exportSelected() {
    downloadCsv(
      'auditoria-selecionados.csv',
      ['Data', 'Autor', 'Perfil', 'Ação', 'Tipo', 'Registro', 'Antes', 'Depois'],
      selection.rows.map((row) => [
        formatDateTime(row.created_at),
        nameOf(row.actor_id),
        row.actor_role,
        ACTION_LABEL[row.action] ?? row.action,
        ENTITY_LABEL[row.entity] ?? row.entity,
        row.entity_id,
        row.before_data ? JSON.stringify(row.before_data) : '',
        row.after_data ? JSON.stringify(row.after_data) : '',
      ]),
    );
  }

  return (
    <div>
      <PageHeader title="Auditoria" description="Quem alterou o quê, quando, com os valores antes e depois." />
      <div className="mb-6 grid gap-3 sm:grid-cols-2">
        <NativeSelect value={entity} onChange={(e) => setEntity(e.target.value)} aria-label="Filtrar por tipo">
          <option value="">Todos os tipos</option>
          {Object.entries(ENTITY_LABEL).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </NativeSelect>
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Identificador do registro" aria-label="Identificador do registro" />
      </div>
      <QueryState query={query} isEmpty={(data) => data.total === 0} empty={<EmptyState title="Nenhum registro encontrado" />}>
        {(data) => (
          <>
            <DataTable
              rows={data.rows}
              columns={columns}
              getRowId={(row) => row.id}
              selection={selection}
              rowLabel={(row) => `${ACTION_LABEL[row.action] ?? row.action} de ${formatDateTime(row.created_at)}`}
            />
            <DataTablePagination pagination={pagination} total={data.total} loading={query.isPlaceholderData} />
          </>
        )}
      </QueryState>
      <BulkActionSpacer active={selection.count > 0} />
      <BulkActionBar count={selection.count} onClear={selection.clear} itemLabel={['registro selecionado', 'registros selecionados']}>
        <Button size="sm" variant="outline" onClick={exportSelected}>
          <Download className="size-4" /> Exportar CSV
        </Button>
      </BulkActionBar>
      <Dialog open={Boolean(detail)} onOpenChange={(o) => !o && setDetail(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="display text-2xl">{detail && (ENTITY_LABEL[detail.entity] ?? detail.entity)}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            {(['before_data', 'after_data'] as const).map((key) => (
              <div key={key} className="min-w-0">
                <p className="eyebrow mb-2">{key === 'before_data' ? 'Antes' : 'Depois'}</p>
                {/* Quebra as linhas longas em vez de criar rolagem horizontal no modal. */}
                <pre className="tabular max-h-[50svh] overflow-y-auto bg-background p-3 text-xs break-all whitespace-pre-wrap">{detail?.[key] ? JSON.stringify(detail[key], null, 2) : '—'}</pre>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

interface SettingRow {
  key: string;
  value: unknown;
  description: string | null;
}

const SETTING_GROUPS: { title: string; keys: { key: string; label: string; type?: 'text' | 'number' | 'textarea' | 'list'; hint?: string }[] }[] = [
  {
    title: 'Dados da empresa',
    keys: [
      { key: 'company.name', label: 'Nome' },
      { key: 'company.legal_name', label: 'Razão social' },
      { key: 'company.document', label: 'CNPJ' },
      { key: 'company.city', label: 'Cidade' },
      { key: 'company.origin_cep', label: 'CEP de origem das remessas', hint: 'Usado na cotação automática da SuperFrete. Somente números.' },
      { key: 'company.sender_street', label: 'Remetente: rua', hint: 'Endereço impresso na etiqueta da SuperFrete.' },
      { key: 'company.sender_number', label: 'Remetente: número' },
      { key: 'company.sender_complement', label: 'Remetente: complemento' },
      { key: 'company.sender_district', label: 'Remetente: bairro' },
      { key: 'company.sender_city', label: 'Remetente: cidade' },
      { key: 'company.sender_state', label: 'Remetente: UF', hint: 'Duas letras, ex.: PR.' },
      { key: 'company.email', label: 'E-mail de contato' },
      { key: 'company.whatsapp', label: 'WhatsApp comercial', hint: 'Somente dígitos, com DDI: 5545999990000' },
      { key: 'company.whatsapp_shipping', label: 'WhatsApp do Setor de Envios', hint: 'Somente dígitos, com DDI' },
      { key: 'company.instagram', label: 'Instagram' },
      { key: 'home.hero_image', label: 'Imagem principal da home', hint: 'Endereço da fotografia. Em branco, usa a imagem provisória.' },
      { key: 'home.about_image', label: 'Imagem da seção Sobre' },
    ],
  },
  {
    title: 'Política de frete e seguro',
    keys: [
      { key: 'freight.subsidy_pct', label: 'Subsídio da empresa (%)', type: 'number' },
      { key: 'coverage.limit_cents', label: 'Limite do seguro por caixa (centavos)', type: 'number' },
      { key: 'coverage.text', label: 'Texto do aviso de seguro', type: 'textarea', hint: 'Ao alterar, atualize a versão: ela é registrada em cada aceite.' },
      { key: 'coverage.text_version', label: 'Versão do texto' },
      { key: 'review.limit_cents', label: 'Análise da produção acima de (centavos)', type: 'number', hint: 'Pedidos acima deste valor só seguem depois de liberados pela equipe.' },
      { key: 'review.text', label: 'Aviso de análise mostrado ao cliente', type: 'textarea' },
      { key: 'rules.text_version', label: 'Versão das regras do envio', hint: 'Registrada em cada aceite das regras.' },
    ],
  },
  {
    title: 'Retirada em Foz do Iguaçu',
    keys: [
      { key: 'pickup.address', label: 'Endereço para retirada', hint: 'Mostrado ao cliente de Foz que escolhe retirar. Em branco, ele é orientado a combinar pelo WhatsApp.' },
      { key: 'pickup.hours', label: 'Dias e horários para retirada', hint: 'Ex.: segunda a sexta, das 9h às 18h.' },
    ],
  },
  {
    title: 'Pagamento do frete',
    keys: [
      { key: 'payment.reminder_after_hours', label: 'Enviar lembrete após (horas)', type: 'number' },
      { key: 'payment.card_fee_notice', label: 'Aviso sobre taxas de cartão', type: 'textarea' },
    ],
  },
  {
    title: 'Parâmetros operacionais',
    keys: [
      { key: 'sla.prep_business_days', label: 'Meta de preparação (dias úteis)', type: 'number' },
      { key: 'sla.post_business_days', label: 'Separação e despacho após pagamento (dias úteis)', type: 'number', hint: 'Aparece nas regras do envio mostradas ao cliente.' },
      { key: 'sla.holidays', label: 'Feriados', type: 'list', hint: 'Datas AAAA-MM-DD separadas por vírgula.' },
      { key: 'legal.terms_version', label: 'Versão dos termos e da privacidade' },
    ],
  },
];

function SettingsForm({ rows }: { rows: SettingRow[] }) {
  const client = useQueryClient();
  const [pending, setPending] = useState<string | null>(null);
  const valueOf = (key: string) => rows.find((r) => r.key === key)?.value;

  async function save(group: (typeof SETTING_GROUPS)[number], event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setPending(group.title);
    try {
      for (const field of group.keys) {
        const raw = String(data.get(field.key) ?? '').trim();
        const value = field.type === 'number' ? Number(raw) : field.type === 'list' ? raw.split(',').map((v) => v.trim()).filter(Boolean) : raw;
        if (JSON.stringify(value) !== JSON.stringify(valueOf(field.key))) {
          await rpc('update_setting', { p_key: field.key, p_value: value });
        }
      }
      await Promise.all([client.invalidateQueries({ queryKey: ['all-settings'] }), client.invalidateQueries({ queryKey: ['public-settings'] })]);
      toast.success('Configurações salvas.');
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="space-y-6">
      {SETTING_GROUPS.map((group) => (
        <Panel key={group.title} title={group.title}>
          <form onSubmit={(e) => void save(group, e)} className="grid gap-4 sm:grid-cols-2">
            {group.keys.map((field) => {
              const value = valueOf(field.key);
              return field.type === 'textarea' ? (
                <Field key={field.key} label={field.label} id={field.key} hint={field.hint} className="sm:col-span-2">
                  <Textarea id={field.key} name={field.key} defaultValue={String(value ?? '')} rows={3} />
                </Field>
              ) : (
                <TextField key={field.key} name={field.key} label={field.label} hint={field.hint} type={field.type === 'number' ? 'number' : 'text'} step="any" defaultValue={Array.isArray(value) ? value.join(', ') : String(value ?? '')} />
              );
            })}
            <div className="sm:col-span-2">
              <SubmitButton type="submit" pending={pending === group.title}>
                Salvar
              </SubmitButton>
            </div>
          </form>
        </Panel>
      ))}
    </div>
  );
}

interface StaffRow {
  id: string;
  full_name: string;
  email: string;
  role: 'admin' | 'operator';
  active: boolean;
  created_at: string;
}

function UsersPanel() {
  const { profile } = useAuth();
  const client = useQueryClient();
  const query = useQuery({ queryKey: ['staff'], queryFn: () => api<{ staff: StaffRow[] }>('/api/admin/staff').then((r) => r.staff) });
  const refresh = () => client.invalidateQueries({ queryKey: ['staff'] });
  return (
    <Panel
      title="Usuários e permissões"
      actions={
        <ActionDialog
          trigger={
            <Button size="sm" variant="outline">
              <Plus className="size-4" /> Adicionar usuário
            </Button>
          }
          title="Adicionar usuário da equipe"
          description="A pessoa recebe um e-mail para definir a senha. Perfil: admin ou operator."
          fields={[
            { name: 'full_name', label: 'Nome completo', required: true },
            { name: 'email', label: 'E-mail', required: true },
            { name: 'role', label: 'Perfil', required: true, defaultValue: 'operator', hint: 'operator: envios · admin: acesso completo' },
          ]}
          submitLabel="Adicionar usuário"
          successMessage="Usuário criado e convite enviado."
          onSubmit={async (values) => {
            const parsed = staffSchema.safeParse(values);
            if (!parsed.success) throw new Error('Confira o e-mail e o perfil (admin ou operator).');
            await api('/api/admin/staff', { body: parsed.data });
            await refresh();
          }}
        />
      }
    >
      <QueryState query={query} rows={2} empty={<p className="text-sm text-muted-foreground">Nenhum usuário.</p>}>
        {(rows) => (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nome</TableHead>
                  <TableHead>E-mail</TableHead>
                  <TableHead>Perfil</TableHead>
                  <TableHead>Acesso</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((user) => {
                  const self = user.id === profile?.id;
                  const change = async (role: string, active: boolean) => {
                    try {
                      await rpc('admin_set_profile', { p_user: user.id, p_role: role, p_active: active });
                      await refresh();
                      toast.success('Permissão atualizada.');
                    } catch (e) {
                      toast.error((e as Error).message);
                    }
                  };
                  return (
                    <TableRow key={user.id}>
                      <TableCell>{user.full_name}</TableCell>
                      <TableCell className="text-xs">{user.email}</TableCell>
                      <TableCell>
                        <NativeSelect className="w-44" value={user.role} disabled={self} aria-label={`Perfil de ${user.full_name}`} onChange={(e) => void change(e.target.value, user.active)}>
                          <option value="admin">Administrador</option>
                          <option value="operator">Operador de envios</option>
                        </NativeSelect>
                      </TableCell>
                      <TableCell>
                        <Button variant="ghost" size="sm" disabled={self} onClick={() => void change(user.role, !user.active)}>
                          {user.active ? 'Desativar' : 'Reativar'}
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </QueryState>
    </Panel>
  );
}

interface Integrations {
  payment: { provider: string; configured: boolean; handle: string | null; api_key_configured: boolean; webhook_configured: boolean };
  email: { provider: string; from: string; outbox: Record<string, number> };
  superfrete: { mode: string; environment?: 'sandbox' | 'production' };
  jobs: { enabled: boolean };
}

function IntegrationsPanel() {
  const query = useQuery({ queryKey: ['integrations'], queryFn: () => api<Integrations>('/api/admin/integrations') });
  return (
    <Panel title="Integrações">
      <p className="mb-3 text-xs text-muted-foreground">Credenciais ficam em variáveis de ambiente do servidor e nunca aparecem aqui.</p>
      <QueryState query={query} rows={3} isEmpty={() => false}>
        {(data) => (
          <dl>
            <KeyValue label="Pagamentos">
              {data.payment.configured ? <SoftBadge tone="ok">InfinitePay ativa</SoftBadge> : <SoftBadge tone="warn">Modo de testes: nenhuma cobrança real</SoftBadge>}
            </KeyValue>
            <KeyValue label="InfiniteTag">{data.payment.handle ?? 'Pendente'}</KeyValue>
            <KeyValue label="API Key da InfinitePay">{data.payment.api_key_configured ? 'Configurada' : 'Pendente: sem ela, o link de pagamento não expira'}</KeyValue>
            <KeyValue label="E-mails">{data.email.provider === 'resend' ? <SoftBadge tone="ok">Resend ativo</SoftBadge> : <SoftBadge tone="warn">Modo de testes: e-mails só no log</SoftBadge>}</KeyValue>
            <KeyValue label="Remetente">{data.email.from}</KeyValue>
            <KeyValue label="SuperFrete">
              {data.superfrete.mode === 'api' ? (
                <SoftBadge tone={data.superfrete.environment === 'production' ? 'ok' : 'warn'}>
                  Cotação automática {data.superfrete.environment === 'production' ? 'em produção' : 'em sandbox (testes)'}
                </SoftBadge>
              ) : (
                <SoftBadge tone="warn">Cotação manual: token não configurado</SoftBadge>
              )}
            </KeyValue>
            <KeyValue label="Tarefas de prazo">{data.jobs.enabled ? <SoftBadge tone="ok">Ativas</SoftBadge> : <SoftBadge tone="warn">Desativadas: acionadas externamente</SoftBadge>}</KeyValue>
          </dl>
        )}
      </QueryState>
    </Panel>
  );
}

export function SettingsPage() {
  const query = useQuery({
    queryKey: ['all-settings'],
    queryFn: async () => must(await supabase.from('settings').select('key, value, description')) as SettingRow[],
  });
  return (
    <div>
      <PageHeader title="Configurações" description="Parâmetros da operação. Cada alteração fica registrada na auditoria." />
      <Tabs defaultValue="params">
        <TabsList>
          <TabsTrigger value="params">Parâmetros</TabsTrigger>
          <TabsTrigger value="users">Usuários</TabsTrigger>
          <TabsTrigger value="integrations">Integrações</TabsTrigger>
        </TabsList>
        <TabsContent value="params" className="mt-6">
          <QueryState query={query} rows={6}>
            {(rows) => <SettingsForm rows={rows} />}
          </QueryState>
        </TabsContent>
        <TabsContent value="users" className="mt-6">
          <UsersPanel />
        </TabsContent>
        <TabsContent value="integrations" className="mt-6">
          <IntegrationsPanel />
        </TabsContent>
      </Tabs>
    </div>
  );
}
