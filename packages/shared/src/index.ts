import { z } from 'zod';

// ---------------------------------------------------------------------------
// CPF e formatação
// ---------------------------------------------------------------------------
export function onlyDigits(value: string | null | undefined): string {
  return (value ?? '').replace(/\D/g, '');
}

export function isValidCpf(value: string): boolean {
  const cpf = onlyDigits(value);
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  const digit = (length: number) => {
    let sum = 0;
    for (let i = 0; i < length; i += 1) sum += Number(cpf[i]) * (length + 1 - i);
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  return digit(9) === Number(cpf[9]) && digit(10) === Number(cpf[10]);
}

export function formatCpf(value: string): string {
  const cpf = onlyDigits(value).slice(0, 11);
  return cpf
    .replace(/^(\d{3})(\d)/, '$1.$2')
    .replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/\.(\d{3})(\d)/, '.$1-$2');
}

/** Mostra apenas os dígitos centrais, como recomenda a prática de anonimização de CPF. */
export function maskCpf(value: string): string {
  const cpf = onlyDigits(value);
  if (cpf.length !== 11) return '***';
  return `***.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-**`;
}

export function formatPhone(value: string): string {
  const d = onlyDigits(value).slice(0, 11);
  if (d.length <= 2) return d;
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

export function formatCep(value: string): string {
  const d = onlyDigits(value).slice(0, 8);
  return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
}

export function formatMoney(cents: number | null | undefined): string {
  return ((cents ?? 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  return new Date(value).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
}

export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const date = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00-03:00`) : new Date(value);
  return date.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
}

/** Divide o frete: o subsídio é arredondado e o restante fica com o cliente, sem perder centavos. */
export function splitFreight(totalCents: number, subsidyPct = 30) {
  const company = Math.round((totalCents * subsidyPct) / 100);
  return { company, customer: totalCents - company };
}

export function parseMoneyToCents(value: string): number | null {
  const clean = value.replace(/[R$\s]/g, '');
  if (!clean) return null;
  const normalized = clean.includes(',') ? clean.replace(/\./g, '').replace(',', '.') : clean;
  const number = Number(normalized);
  return Number.isFinite(number) && number >= 0 ? Math.round(number * 100) : null;
}

// ---------------------------------------------------------------------------
// Enumerações e rótulos
// ---------------------------------------------------------------------------
export const ORDER_STATUSES = [
  'requested', 'picking', 'awaiting_quote', 'awaiting_payment', 'payment_review',
  'paid', 'label_issued', 'posted', 'delivered', 'cancelled',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  requested: 'Solicitação recebida',
  picking: 'Em separação',
  awaiting_quote: 'Aguardando cotação',
  awaiting_payment: 'Aguardando pagamento',
  payment_review: 'Pagamento em análise',
  paid: 'Pagamento confirmado',
  label_issued: 'Etiqueta emitida',
  posted: 'Postado',
  delivered: 'Entregue',
  cancelled: 'Cancelado',
};

/** Linha do tempo exibida ao cliente; análise e cancelamento são tratados à parte. */
export const ORDER_TIMELINE: OrderStatus[] = [
  'requested', 'picking', 'awaiting_quote', 'awaiting_payment', 'paid', 'label_issued', 'posted', 'delivered',
];

/** Forma de entrega: frete pela transportadora ou, em Foz do Iguaçu, entrega grátis e retirada. */
export type DeliveryMethod = 'shipping' | 'local_delivery' | 'pickup';

export const DELIVERY_METHOD_LABEL: Record<DeliveryMethod, string> = {
  shipping: 'Envio com frete',
  local_delivery: 'Entrega grátis em Foz',
  pickup: 'Retirada no local',
};

/** Pedidos de Foz usam as mesmas etapas com outro nome, porque não têm etiqueta nem postagem. */
export function orderStatusLabel(status: OrderStatus, method: DeliveryMethod = 'shipping'): string {
  if (method === 'local_delivery' && status === 'posted') return 'Saiu para entrega';
  if (method === 'pickup' && status === 'label_issued') return 'Pronto para retirada';
  if (method === 'pickup' && status === 'delivered') return 'Retirado';
  return ORDER_STATUS_LABEL[status];
}

export function orderTimeline(method: DeliveryMethod = 'shipping'): OrderStatus[] {
  if (method === 'local_delivery') return ['requested', 'picking', 'posted', 'delivered'];
  if (method === 'pickup') return ['requested', 'picking', 'label_issued', 'delivered'];
  return ORDER_TIMELINE;
}

/** Mesma regra da função is_local_address do banco, que é quem decide. */
export function isLocalAddress(address: { city?: string | null; state?: string | null } | null | undefined): boolean {
  const city = (address?.city ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
  return city === 'foz do iguacu' && (address?.state ?? '').trim().toUpperCase() === 'PR';
}

export const CUSTOMER_STATUS_LABEL: Record<string, string> = {
  imported: 'Importado (sem conta)',
  pending_email: 'Aguardando e-mail',
  pending_approval: 'Aguardando aprovação',
  correction_requested: 'Correção solicitada',
  approved: 'Aprovado',
  rejected: 'Recusado',
  blocked: 'Bloqueado',
  merged: 'Vinculado',
};

export const STOCK_PAYMENT_LABEL: Record<string, string> = {
  paid: 'Pago',
  pending: 'Pendente',
  charged: 'Cobrado',
  partner: 'Sócio',
  house_stock: 'Estoque (da casa)',
  cancelled: 'Cancelado',
};

export const STOCK_PRODUCTION_LABEL: Record<string, string> = {
  to_arrive: 'CHEGAR',
  to_decant: 'DECANTAR',
  to_label: 'ADESIVAR',
  stock: 'Estoque',
  shipped: 'Enviado',
  delivered: 'Entregue',
  to_buy: 'A comprar',
  customs: 'Receita Federal',
  stolen: 'Furto',
  unavailable: 'Indisponível',
};

/** TIPO da planilha de vendas e de compras. */
export const PERFUME_TYPE_LABEL: Record<string, string> = {
  arabe: 'Árabe',
  nicho: 'Nicho',
  designer: 'Designer',
  nacional: 'Nacional',
};

export const CHARGE_STATUS_LABEL: Record<string, string> = {
  pending: 'Pendente',
  paid: 'Pago',
  expired: 'Vencida',
  cancelled: 'Cancelada',
  review: 'Em análise',
  refund_pending: 'Estorno pendente',
  refunded: 'Estornada',
};

export const PAYMENT_REVIEW_REASON_LABEL: Record<string, string> = {
  late: 'Pagamento tardio',
  divergent: 'Valor divergente',
  duplicate: 'Pagamento duplicado',
  processing: 'Em processamento',
  check_failed: 'Falha na conferência',
  refund_notice: 'Aviso de estorno',
};

export const BR_STATES = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR',
  'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
] as const;

// ---------------------------------------------------------------------------
// Esquemas validados no frontend e no backend
// ---------------------------------------------------------------------------
export const addressSchema = z.object({
  recipient_name: z.string().trim().min(3, 'Informe o destinatário').max(120),
  cep: z.string().transform(onlyDigits).pipe(z.string().length(8, 'CEP inválido')),
  street: z.string().trim().min(2, 'Informe o logradouro').max(160),
  number: z.string().trim().min(1, 'Informe o número').max(20),
  complement: z.string().trim().max(80).optional().or(z.literal('')),
  neighborhood: z.string().trim().min(2, 'Informe o bairro').max(100),
  city: z.string().trim().min(2, 'Informe a cidade').max(100),
  state: z.string().trim().toUpperCase().refine((v) => (BR_STATES as readonly string[]).includes(v), 'UF inválida'),
});
export type AddressInput = z.input<typeof addressSchema>;

export const passwordSchema = z
  .string()
  .min(8, 'Use ao menos 8 caracteres')
  .max(72, 'Use no máximo 72 caracteres')
  .regex(/[A-Za-z]/, 'Inclua ao menos uma letra')
  .regex(/\d/, 'Inclua ao menos um número');

export const signupSchema = z.object({
  full_name: z
    .string()
    .trim()
    .min(5, 'Informe o nome completo')
    .max(120)
    .refine((v) => v.includes(' '), 'Informe o nome completo'),
  cpf: z.string().transform(onlyDigits).refine(isValidCpf, 'CPF inválido'),
  email: z.email('E-mail inválido').transform((v) => v.trim().toLowerCase()),
  phone: z.string().transform(onlyDigits).pipe(z.string().min(10, 'WhatsApp inválido').max(13, 'WhatsApp inválido')),
  password: passwordSchema,
  address: addressSchema.omit({ recipient_name: true }),
  accept_terms: z.literal(true, { error: 'É necessário aceitar os termos e a política de privacidade' }),
});
export type SignupInput = z.input<typeof signupSchema>;

/** Cliente cadastrado pela equipe: os termos são aceitos por ele no primeiro acesso. */
export const adminCustomerSchema = signupSchema.omit({ accept_terms: true });
export type AdminCustomerInput = z.input<typeof adminCustomerSchema>;

export const loginSchema = z.object({
  identifier: z.string().trim().min(3).max(160),
  password: z.string().min(1).max(200),
});

export const recoverySchema = z.object({ identifier: z.string().trim().min(3).max(160) });

export const staffSchema = z.object({
  email: z.email().transform((v) => v.trim().toLowerCase()),
  full_name: z.string().trim().min(3).max(120),
  role: z.enum(['admin', 'operator']),
});

// ---------------------------------------------------------------------------
// Importador
// ---------------------------------------------------------------------------
export const IMPORT_FIELDS = {
  customers: {
    full_name: { label: 'Nome do cliente', required: true },
    cpf: { label: 'CPF', required: false },
    email: { label: 'E-mail', required: false },
    phone: { label: 'Telefone / WhatsApp', required: false },
    cep: { label: 'CEP', required: false },
    street: { label: 'Endereço (rua)', required: false },
    number: { label: 'Número', required: false },
    complement: { label: 'Complemento', required: false },
    neighborhood: { label: 'Bairro', required: false },
    city: { label: 'Cidade', required: false },
    state: { label: 'Estado (UF ou nome)', required: false },
  },
  sales: {
    customer_name: { label: 'Nome do cliente', required: false },
    customer_cpf: { label: 'CPF do cliente', required: false },
    sale_date: { label: 'Data da venda', required: false },
    product_name: { label: 'Perfume', required: true },
    brand_name: { label: 'Marca', required: false },
    volume_ml: { label: 'Volume (ml)', required: false },
    quantity: { label: 'Quantidade', required: false },
    price_per_ml: { label: 'Valor por ml', required: false },
    amount_paid: { label: 'Valor total pago', required: true },
    payment_status: { label: 'Status de pagamento', required: true },
    production_status: { label: 'Status de produção', required: true },
    perfume_type: { label: 'Tipo (Árabe, Nicho, Designer, Nacional)', required: false },
    apc: { label: 'APC', required: false },
    shipping_cost: { label: 'Custo', required: false },
    cost_per_ml: { label: 'R$/ml de custo', required: false },
    notes: { label: 'Obs', required: false },
    external_ref: { label: 'Identificador da venda', required: false },
  },
  /** Abas de controle da planilha Alta Decants: lidas por nome, sem correspondência de colunas. */
  controls: {},
} as const;
export type ImportKind = keyof typeof IMPORT_FIELDS;

export const STOCK_PAYMENT_VALUES = ['paid', 'pending', 'charged', 'partner', 'house_stock', 'cancelled'] as const;
export type StockPaymentStatus = (typeof STOCK_PAYMENT_VALUES)[number];
export const STOCK_PRODUCTION_VALUES = ['to_arrive', 'to_decant', 'to_label', 'stock', 'shipped', 'delivered', 'to_buy', 'customs', 'stolen', 'unavailable'] as const;
export type StockProductionStatus = (typeof STOCK_PRODUCTION_VALUES)[number];

export const importConfigSchema = z.object({
  kind: z.enum(['customers', 'sales', 'controls']),
  sheet: z.string().min(1),
  mapping: z.record(z.string(), z.string()),
  value_maps: z
    .object({
      payment_status: z.record(z.string(), z.enum(STOCK_PAYMENT_VALUES)).default({}),
      production_status: z.record(z.string(), z.enum(STOCK_PRODUCTION_VALUES)).default({}),
    })
    .default({ payment_status: {}, production_status: {} }),
  options: z
    .object({
      quantity_is_volume: z.boolean().default(false),
      skip_file_duplicates: z.boolean().default(false),
    })
    .default({ quantity_is_volume: false, skip_file_duplicates: false }),
});
export type ImportConfig = z.infer<typeof importConfigSchema>;

export function normalizeHeader(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const HEADER_SYNONYMS: Record<string, string[]> = {
  full_name: ['nome', 'cliente', 'nome completo', 'nome do cliente'],
  customer_name: ['cliente', 'nome', 'nome do cliente'],
  cpf: ['cpf', 'documento'],
  customer_cpf: ['cpf', 'cpf do cliente', 'documento'],
  email: ['email', 'e mail'],
  phone: ['telefone', 'whatsapp', 'celular', 'contato', 'fone'],
  sale_date: ['data', 'data da venda', 'data venda', 'coluna 1'],
  product_name: ['perfume', 'produto', 'fragrancia', 'item'],
  brand_name: ['marca'],
  volume_ml: ['volume', 'ml', 'volume ml'],
  quantity: ['quantidade', 'qtd', 'qtde'],
  price_per_ml: ['valor por ml', 'valor ml', 'preco ml', 'preco por ml', 'r ml'],
  amount_paid: ['valor total', 'total', 'valor pago', 'valor'],
  payment_status: ['pagamento', 'status pagamento', 'status de pagamento'],
  production_status: ['status', 'producao', 'status producao', 'status de producao', 'situacao', 'entrega'],
  perfume_type: ['tipo', 'categoria'],
  apc: ['apc'],
  shipping_cost: ['custo', 'frete', 'custo frete'],
  cost_per_ml: ['r ml 2', 'custo por ml', 'custo ml'],
  notes: ['obs', 'observacao', 'observacoes'],
  cep: ['cep'],
  street: ['endereco', 'rua', 'logradouro'],
  number: ['numero', 'n', 'num'],
  complement: ['complemento'],
  neighborhood: ['bairro'],
  city: ['cidade', 'municipio'],
  state: ['estado', 'uf'],
  external_ref: ['id', 'id venda', 'codigo', 'pedido'],
};

export function suggestMapping(kind: ImportKind, headers: string[]): Record<string, string> {
  const mapping: Record<string, string> = {};
  const used = new Set<string>();
  for (const field of Object.keys(IMPORT_FIELDS[kind])) {
    const synonyms = HEADER_SYNONYMS[field] ?? [];
    for (const synonym of synonyms) {
      const header = headers.find((h) => !used.has(h) && normalizeHeader(h) === synonym);
      if (header) {
        mapping[field] = header;
        used.add(header);
        break;
      }
    }
  }
  return mapping;
}

export const DEFAULT_PAYMENT_VALUES: Record<string, StockPaymentStatus> = {
  pago: 'paid',
  'pgto efetivo': 'paid',
  cobrado: 'charged',
  socio: 'partner',
  'estoque': 'house_stock',
  paga: 'paid',
  quitado: 'paid',
  pendente: 'pending',
  'a pagar': 'pending',
  'aguardando pagamento': 'pending',
  cancelado: 'cancelled',
  cancelada: 'cancelled',
  estornado: 'cancelled',
};

export const DEFAULT_PRODUCTION_VALUES: Record<string, StockProductionStatus> = {
  'a comprar': 'to_buy',
  'receita f': 'customs',
  'receita federal': 'customs',
  furto: 'stolen',
  roubado: 'stolen',
  estoque: 'stock',
  'em estoque': 'stock',
  chegar: 'to_arrive',
  'a chegar': 'to_arrive',
  'para decantar': 'to_decant',
  decantar: 'to_decant',
  'para adesivar': 'to_label',
  adesivar: 'to_label',
  entregue: 'delivered',
  enviado: 'shipped',
  postado: 'shipped',
  indisponivel: 'unavailable',
  cancelado: 'unavailable',
};

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown };
}
