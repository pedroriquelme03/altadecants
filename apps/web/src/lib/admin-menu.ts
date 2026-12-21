import type { LucideIcon } from 'lucide-react';
import {
  ArrowLeftRight,
  BarChart3,
  BookOpen,
  Boxes,
  CalendarRange,
  Clock,
  Coins,
  Gem,
  Landmark,
  LayoutDashboard,
  Mail,
  OctagonAlert,
  Package,
  ScrollText,
  Send,
  Settings,
  ShieldAlert,
  ShoppingBag,
  ShoppingCart,
  Tag,
  Truck,
  Upload,
  Users,
  Wallet,
} from 'lucide-react';

export interface AdminMenuItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  /** O que a tela faz (aparece no Tutorial). */
  description: string;
  /** Contador exibido no menu. */
  badge?: 'customers' | 'exceptions';
}

export interface AdminMenuSection {
  /** Título do grupo no menu lateral. Sem título: itens do topo. */
  title?: string;
  /** Explicação do grupo no Tutorial. */
  description: string;
  items: AdminMenuItem[];
}

/**
 * Menu lateral da administração, na ordem exibida.
 * O Tutorial lê esta mesma lista para explicar onde fica cada tela.
 */
export const ADMIN_MENU: AdminMenuSection[] = [
  {
    description: 'No topo do menu, sempre à vista.',
    items: [
      { to: '/admin', end: true, label: 'Visão geral', icon: LayoutDashboard, description: 'Pendências do dia e os números da operação.' },
      { to: '/admin/como-usar', label: 'Tutorial', icon: BookOpen, description: 'O passo a passo de cada função do sistema.' },
    ],
  },
  {
    title: 'Clientes e vendas',
    description: 'Quem compra e o que cada cliente tem guardado.',
    items: [
      { to: '/admin/clientes', label: 'Clientes', icon: Users, badge: 'customers', description: 'Cadastros, aprovação de contas, dados e endereço. Aba CLIENTES da planilha.' },
      { to: '/admin/vendas', label: 'Vendas', icon: ShoppingBag, description: 'Nova venda com os campos da aba VENDAS; o decant já entra no estoque do cliente.' },
      { to: '/admin/estoque', label: 'Estoque', icon: Boxes, description: 'Saldo de decants de cada cliente, reservas e histórico de cada item.' },
    ],
  },
  {
    title: 'Pedidos',
    description: 'As solicitações de envio que os clientes fazem pelo portal.',
    items: [
      { to: '/admin/pedidos', label: 'Pedidos', icon: Truck, description: 'Solicitações de envio, do pedido à entrega.' },
      { to: '/admin/excecoes', label: 'Exceções', icon: ShieldAlert, badge: 'exceptions', description: 'Troca de endereço, cancelamentos e pagamentos em análise.' },
    ],
  },
  {
    title: 'Operação',
    description: 'Controles do dia a dia que antes ficavam em abas da planilha.',
    items: [
      { to: '/admin/controles/envios', label: 'Envios', icon: Send, description: 'Postagens: destinatário, caixa, peso, rastreio e conferência de Pix, site e envio. Aba ENVIOS.' },
      { to: '/admin/controles/compras', label: 'Compras', icon: ShoppingCart, description: 'Frascos comprados em dólar, valor em real, situação, venda e lucro. Aba COMPRAS.' },
      { to: '/admin/controles/frete', label: 'Frete', icon: Package, description: 'Comparação de frete por caixa e destino, saindo do PR ou de SP. Aba FRETE.' },
      { to: '/admin/controles/programacao_nicho', label: 'Programação Nicho', icon: CalendarRange, description: 'Frascos de nicho programados, lucro líquido e meta. Aba Programação Nicho.' },
    ],
  },
  {
    title: 'Financeiro',
    description: 'Dinheiro que entra e sai.',
    items: [
      { to: '/admin/financeiro', label: 'Pagamentos do site', icon: BarChart3, description: 'Cobranças de frete pagas pelo site (Pix e cartão), com taxas e exportação.' },
      { to: '/admin/controles/caixa_trw', label: 'Caixa TRW', icon: Landmark, description: 'Entradas e saídas da conta TRW e o saldo. Aba CAIXA TRW.' },
      { to: '/admin/controles/caixa_c6', label: 'Caixa C6', icon: Wallet, description: 'Entradas e saídas da conta C6 e o saldo. Aba CAIXA C6.' },
      { to: '/admin/controles/fluxo_caixa', label: 'Fluxo de caixa', icon: ArrowLeftRight, description: 'Despesas e aportes por categoria e por quem pagou. Aba FLUXO DE CAIXA.' },
    ],
  },
  {
    title: 'Extras',
    description: 'Os controles da aba EXTRAS, cada um na sua tela.',
    items: [
      { to: '/admin/controles/strikes', label: 'Strikes', icon: OctagonAlert, description: 'Ocorrências por cliente (cancelamentos, desistências).' },
      { to: '/admin/controles/creditos', label: 'Créditos', icon: Coins, description: 'Créditos dos clientes e o uso de cada um.' },
      { to: '/admin/controles/descontos', label: 'Descontos', icon: Tag, description: 'Descontos e indicações combinados.' },
      { to: '/admin/controles/ponto', label: 'Ponto', icon: Clock, description: 'Horas trabalhadas por turno e o total.' },
    ],
  },
  {
    title: 'Sistema',
    description: 'Site, importação e ajustes do sistema.',
    items: [
      { to: '/admin/catalogo', label: 'Catálogo', icon: Gem, description: 'Perfumes exibidos no site.' },
      { to: '/admin/importar', label: 'Importar planilha', icon: Upload, description: 'Só para trazer o histórico antigo da planilha, uma vez.' },
      { to: '/admin/notificacoes', label: 'E-mails', icon: Mail, description: 'E-mails enviados aos clientes e falhas de envio.' },
      { to: '/admin/auditoria', label: 'Auditoria', icon: ScrollText, description: 'Quem alterou o quê, e quando.' },
      { to: '/admin/configuracoes', label: 'Configurações', icon: Settings, description: 'Dados da empresa, prazos, usuários da equipe e integrações.' },
    ],
  },
];
