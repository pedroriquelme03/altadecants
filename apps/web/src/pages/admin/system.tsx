import { formatDateTime, staffSchema } from '@alta/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ActionDialog, EmptyState, Field, KeyValue, NativeSelect, PageHeader, Panel, QueryState, SoftBadge, SubmitButton, TextField } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/lib/auth';
import { api, must, rpc, supabase } from '@/lib/client';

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
};

export function EmailLogPage() {
  const [status, setStatus] = useState('');
  const query = useQuery({
    queryKey: ['emails', status],
    queryFn: async () => {
      let q = supabase.from('email_outbox').select('id, template, to_email, subject, status, attempts, last_error, sent_at, created_at').order('created_at', { ascending: false }).limit(300);
      if (status) q = q.eq('status', status as 'sent');
      return must(await q) as { id: string; template: string; to_email: string; subject: string | null; status: string; attempts: number; last_error: string | null; sent_at: string | null; created_at: string }[];
    },
  });
  return (
    <div>
      <PageHeader title="E-mails enviados" description="Histórico, tentativas e falhas das notificações automáticas." />
      <NativeSelect className="mb-6 max-w-xs" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filtrar por situação">
        <option value="">Todas as situações</option>
        <option value="sent">Enviados</option>
        <option value="pending">Na fila</option>
        <option value="failed">Com falha</option>
      </NativeSelect>
      <QueryState query={query} empty={<EmptyState title="Nenhum e-mail registrado" />}>
        {(rows) => (
          <div className="overflow-x-auto border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Mensagem</TableHead>
                  <TableHead>Destinatário</TableHead>
                  <TableHead>Situação</TableHead>
                  <TableHead className="text-right">Tentativas</TableHead>
                  <TableHead>Data</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>
                      {TEMPLATE_LABEL[row.template] ?? row.template}
                      {row.last_error && <span className="block max-w-sm truncate text-xs text-destructive" title={row.last_error}>{row.last_error}</span>}
                    </TableCell>
                    <TableCell className="text-xs">{row.to_email}</TableCell>
                    <TableCell>
                      <SoftBadge tone={row.status === 'sent' ? 'ok' : row.status === 'failed' ? 'bad' : 'warn'}>{row.status === 'sent' ? 'Enviado' : row.status === 'failed' ? 'Falha' : 'Na fila'}</SoftBadge>
                    </TableCell>
                    <TableCell className="tabular text-right">{row.attempts}</TableCell>
                    <TableCell className="tabular text-xs text-muted-foreground">{formatDateTime(row.sent_at ?? row.created_at)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </QueryState>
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
};

const ACTION_LABEL: Record<string, string> = { insert: 'Criação', update: 'Alteração', delete: 'Exclusão', cpf_revealed: 'CPF revelado', import_commit: 'Importação confirmada' };

export function AuditPage() {
  const [entity, setEntity] = useState('');
  const [search, setSearch] = useState('');
  const [detail, setDetail] = useState<AuditRow | null>(null);
  const query = useQuery({
    queryKey: ['audit', entity, search],
    queryFn: async () => {
      let q = supabase.from('audit_logs').select('*').order('id', { ascending: false }).limit(300);
      if (entity) q = q.eq('entity', entity);
      if (search.trim()) q = q.eq('entity_id', search.trim());
      return must(await q) as AuditRow[];
    },
  });
  const users = useQuery({
    queryKey: ['audit-users'],
    queryFn: async () => must(await supabase.from('profiles').select('id, full_name')) as { id: string; full_name: string }[],
  });
  const nameOf = (id: string | null) => users.data?.find((u) => u.id === id)?.full_name ?? '';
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
      <QueryState query={query} empty={<EmptyState title="Nenhum registro encontrado" />}>
        {(rows) => (
          <div className="overflow-x-auto border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Data</TableHead>
                  <TableHead>Autor</TableHead>
                  <TableHead>Ação</TableHead>
                  <TableHead>Registro</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="tabular text-xs whitespace-nowrap text-muted-foreground">{formatDateTime(row.created_at)}</TableCell>
                    <TableCell className="text-xs">
                      {nameOf(row.actor_id) || row.actor_role}
                      <span className="block text-muted-foreground">{row.actor_role}</span>
                    </TableCell>
                    <TableCell>{ACTION_LABEL[row.action] ?? row.action}</TableCell>
                    <TableCell className="text-xs">
                      {ENTITY_LABEL[row.entity] ?? row.entity}
                      <span className="tabular block max-w-[12rem] truncate text-muted-foreground">{row.entity_id}</span>
                    </TableCell>
                    <TableCell>
                      <Button variant="ghost" size="sm" onClick={() => setDetail(row)}>
                        Detalhes
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </QueryState>
      <Dialog open={Boolean(detail)} onOpenChange={(o) => !o && setDetail(null)}>
        <DialogContent className="max-h-[85svh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="display text-2xl">{detail && (ENTITY_LABEL[detail.entity] ?? detail.entity)}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            {(['before_data', 'after_data'] as const).map((key) => (
              <div key={key} className="min-w-0">
                <p className="eyebrow mb-2">{key === 'before_data' ? 'Antes' : 'Depois'}</p>
                <pre className="tabular overflow-x-auto bg-background p-3 text-xs">{detail?.[key] ? JSON.stringify(detail[key], null, 2) : '—'}</pre>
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
      { key: 'company.email', label: 'E-mail de contato' },
      { key: 'company.whatsapp', label: 'WhatsApp comercial', hint: 'Somente dígitos, com DDI: 5545999990000' },
      { key: 'company.whatsapp_shipping', label: 'WhatsApp do Setor de Envios', hint: 'Somente dígitos, com DDI' },
      { key: 'company.instagram', label: 'Instagram' },
      { key: 'home.hero_image', label: 'Imagem principal da home', hint: 'Endereço da fotografia. Em branco, usa a imagem provisória.' },
      { key: 'home.about_image', label: 'Imagem da seção Sobre' },
    ],
  },
  {
    title: 'Política de frete e cobertura',
    keys: [
      { key: 'freight.subsidy_pct', label: 'Subsídio da empresa (%)', type: 'number' },
      { key: 'coverage.limit_cents', label: 'Limite de cobertura por caixa (centavos)', type: 'number' },
      { key: 'coverage.text', label: 'Texto do aceite de cobertura', type: 'textarea', hint: 'Ao alterar, atualize a versão: ela é registrada em cada aceite.' },
      { key: 'coverage.text_version', label: 'Versão do texto' },
    ],
  },
  {
    title: 'Prazos de pagamento',
    keys: [
      { key: 'payment.window_hours', label: 'Prazo para pagar (horas corridas)', type: 'number' },
      { key: 'payment.reminder_after_hours', label: 'Enviar lembrete após (horas)', type: 'number' },
      { key: 'payment.grace_minutes', label: 'Tolerância no vencimento (minutos)', type: 'number', hint: 'Tempo para aguardar confirmações em trânsito antes de cancelar.' },
      { key: 'payment.card_fee_notice', label: 'Aviso sobre taxas de cartão', type: 'textarea' },
    ],
  },
  {
    title: 'Parâmetros operacionais',
    keys: [
      { key: 'sla.prep_business_days', label: 'Meta de preparação (dias úteis)', type: 'number' },
      { key: 'sla.post_business_days', label: 'Meta de postagem após pagamento (dias úteis)', type: 'number' },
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
  superfrete: { mode: string };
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
            <KeyValue label="SuperFrete">Cotação e etiqueta manuais</KeyValue>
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
