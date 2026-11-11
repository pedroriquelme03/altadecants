import { BarChart3, BookOpen, Boxes, ClipboardList, FileSpreadsheet, Gem, LayoutDashboard, Mail, ScrollText, Settings, ShieldAlert, ShoppingBag, Truck, Upload, Users } from 'lucide-react';
import { lazy, type ReactNode, Suspense } from 'react';
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { EmptyState, LoadingState } from '@/components/common';
import { type PanelNavItem, PanelLayout, PublicLayout } from '@/components/layouts';
import { Button } from '@/components/ui/button';
import { homeFor, useAuth } from '@/lib/auth';
import type { Role } from '@/lib/types';
import { useOverview } from '@/features/admin/overview';

const pick = <T extends Record<string, unknown>, K extends keyof T>(loader: () => Promise<T>, key: K) =>
  lazy(async () => ({ default: (await loader())[key] as React.ComponentType<any> })) as unknown as T[K];

const HomePage = lazy(() => import('@/pages/public/home'));
const CatalogPage = lazy(() => import('@/pages/public/catalog'));
const ProductPage = lazy(() => import('@/pages/public/product'));
const legal = () => import('@/pages/public/legal');
const PrivacyPage = pick(legal, 'PrivacyPage');
const TermsPage = pick(legal, 'TermsPage');
const SandboxCheckoutPage = lazy(() => import('@/pages/public/sandbox'));

const authPages = () => import('@/pages/auth/pages');
const LoginPage = pick(authPages, 'LoginPage');
const SignupPage = pick(authPages, 'SignupPage');
const VerifyEmailPage = pick(authPages, 'VerifyEmailPage');
const RecoverPage = pick(authPages, 'RecoverPage');
const ResetPasswordPage = pick(authPages, 'ResetPasswordPage');

const portal = () => import('@/pages/portal/pages');
const PortalLayout = pick(portal, 'PortalLayout');
const StockPage = pick(portal, 'StockPage');
const RequestShipmentPage = pick(portal, 'RequestShipmentPage');
const MyOrdersPage = pick(portal, 'MyOrdersPage');
const OrderDetailPage = pick(portal, 'OrderDetailPage');
const MyDataPage = pick(portal, 'MyDataPage');
const NotificationsPage = pick(portal, 'NotificationsPage');

const ops = () => import('@/pages/ops/orders');
const OrdersListPage = pick(ops, 'OrdersListPage');
const OrderWorkbenchPage = pick(ops, 'OrderWorkbenchPage');

const operations = () => import('@/pages/admin/operations');
const OverviewPage = pick(operations, 'OverviewPage');
const StockAdminPage = pick(operations, 'StockAdminPage');
const ExceptionsPage = pick(operations, 'ExceptionsPage');
const FinancePage = pick(operations, 'FinancePage');
const customers = () => import('@/pages/admin/customers');
const CustomersPage = pick(customers, 'CustomersPage');
const CustomerDetailPage = pick(customers, 'CustomerDetailPage');
const catalogAdmin = () => import('@/pages/admin/catalog');
const CatalogAdminPage = pick(catalogAdmin, 'CatalogAdminPage');
const ProductEditPage = pick(catalogAdmin, 'ProductEditPage');
const ImporterPage = pick(() => import('@/pages/admin/importer'), 'ImporterPage');
const system = () => import('@/pages/admin/system');
const EmailLogPage = pick(system, 'EmailLogPage');
const AuditPage = pick(system, 'AuditPage');
const SettingsPage = pick(system, 'SettingsPage');
const GuidePage = pick(() => import('@/pages/guide'), 'GuidePage');
const SalesPage = pick(() => import('@/pages/admin/sales'), 'SalesPage');
const ControlsPage = pick(() => import('@/pages/admin/controls'), 'ControlsPage');

/** Controle de navegação; a proteção real dos dados está no RLS e nas funções do banco. */
function RequireRole({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { session, profile, loading } = useAuth();
  const location = useLocation();
  if (loading) return <LoadingState className="mx-auto max-w-4xl p-8" />;
  if (!session) return <Navigate to="/entrar" state={{ from: location.pathname }} replace />;
  if (!profile || !profile.active) return <NoAccess />;
  if (!roles.includes(profile.role)) return <Navigate to={homeFor(profile.role)} replace />;
  return <>{children}</>;
}

function NoAccess() {
  const { signOut } = useAuth();
  return (
    <div className="mx-auto max-w-lg p-10">
      <EmptyState title="Este acesso está desativado" description="Fale com um administrador da Alta Decants." action={<Button variant="outline" onClick={() => void signOut()}>Sair</Button>} />
    </div>
  );
}

function NotFound() {
  return (
    <div className="mx-auto max-w-lg p-10">
      <EmptyState
        title="Página não encontrada"
        description="O endereço pode ter mudado."
        action={
          <Button asChild variant="outline" size="sm">
            <Link to="/">Voltar ao início</Link>
          </Button>
        }
      />
    </div>
  );
}

function OperationsLayout() {
  const items: PanelNavItem[] = [
    { to: '/operacao', end: true, label: 'Pedidos', icon: ClipboardList },
    { to: '/operacao/como-usar', label: 'Como usar', icon: BookOpen },
  ];
  return <PanelLayout title="Setor de Envios" items={items} />;
}

function AdminLayout() {
  const overview = useOverview();
  const data = overview.data;
  const items: PanelNavItem[] = [
    { to: '/admin', end: true, label: 'Visão geral', icon: LayoutDashboard },
    { to: '/admin/como-usar', label: 'Como usar', icon: BookOpen },
    { to: '/admin/clientes', label: 'Clientes', icon: Users, badge: data?.customers_pending },
    { to: '/admin/vendas', label: 'Vendas', icon: ShoppingBag },
    { to: '/admin/estoque', label: 'Estoque', icon: Boxes },
    { to: '/admin/pedidos', label: 'Pedidos', icon: Truck },
    { to: '/admin/excecoes', label: 'Exceções', icon: ShieldAlert, badge: data ? data.address_requests_pending + data.cancellations_pending + data.payment_reviews_open : 0 },
    { to: '/admin/financeiro', label: 'Financeiro', icon: BarChart3 },
    { to: '/admin/controles', label: 'Controles', icon: FileSpreadsheet },
    { to: '/admin/catalogo', label: 'Catálogo', icon: Gem },
    { to: '/admin/importar', label: 'Importar planilha', icon: Upload },
    { to: '/admin/notificacoes', label: 'E-mails', icon: Mail },
    { to: '/admin/auditoria', label: 'Auditoria', icon: ScrollText },
    { to: '/admin/configuracoes', label: 'Configurações', icon: Settings },
  ];
  return <PanelLayout title="Administração" items={items} allowThemeChoice />;
}

export default function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={<LoadingState className="mx-auto max-w-4xl p-8" />}>
        <Routes>
          <Route element={<PublicLayout ruler />}>
            <Route index element={<HomePage />} />
          </Route>
          <Route element={<PublicLayout />}>
            <Route path="catalogo" element={<CatalogPage />} />
            <Route path="catalogo/:slug" element={<ProductPage />} />
            <Route path="privacidade" element={<PrivacyPage />} />
            <Route path="termos" element={<TermsPage />} />
            <Route path="*" element={<NotFound />} />
          </Route>

          <Route path="entrar" element={<LoginPage />} />
          <Route path="criar-conta" element={<SignupPage />} />
          <Route path="verificar-email" element={<VerifyEmailPage />} />
          <Route path="recuperar-senha" element={<RecoverPage />} />
          <Route path="redefinir-senha" element={<ResetPasswordPage />} />
          {import.meta.env.DEV && <Route path="sandbox/pagamento" element={<SandboxCheckoutPage />} />}

          <Route path="portal" element={<RequireRole roles={['customer']}><PortalLayout /></RequireRole>}>
            <Route index element={<StockPage />} />
            <Route path="solicitar" element={<RequestShipmentPage />} />
            <Route path="envios" element={<MyOrdersPage />} />
            <Route path="envios/:id" element={<OrderDetailPage />} />
            <Route path="dados" element={<MyDataPage />} />
            <Route path="notificacoes" element={<NotificationsPage />} />
            <Route path="como-usar" element={<GuidePage audience="customer" />} />
          </Route>

          <Route path="operacao" element={<RequireRole roles={['operator', 'admin']}><OperationsLayout /></RequireRole>}>
            <Route index element={<OrdersListPage base="/operacao/pedidos" title="Pedidos" description="Fila ordenada por prioridade e antiguidade. Pedidos pagos e em atraso aparecem primeiro." />} />
            <Route path="pedidos/:id" element={<OrderWorkbenchPage base="/operacao" />} />
            <Route path="como-usar" element={<GuidePage audience="operator" />} />
          </Route>

          <Route path="admin" element={<RequireRole roles={['admin']}><AdminLayout /></RequireRole>}>
            <Route index element={<OverviewPage />} />
            <Route path="clientes" element={<CustomersPage />} />
            <Route path="clientes/:id" element={<CustomerDetailPage />} />
            <Route path="vendas" element={<SalesPage />} />
            <Route path="estoque" element={<StockAdminPage />} />
            <Route path="controles" element={<ControlsPage />} />
            <Route path="controles/:book" element={<ControlsPage />} />
            <Route path="pedidos" element={<OrdersListPage base="/admin/pedidos" title="Pedidos" description="Todos os envios, com filtros, detalhes e histórico de ações." />} />
            <Route path="pedidos/:id" element={<OrderWorkbenchPage base="/admin/pedidos" />} />
            <Route path="excecoes" element={<ExceptionsPage />} />
            <Route path="financeiro" element={<FinancePage />} />
            <Route path="catalogo" element={<CatalogAdminPage />} />
            <Route path="catalogo/:id" element={<ProductEditPage />} />
            <Route path="importar" element={<ImporterPage />} />
            <Route path="notificacoes" element={<EmailLogPage />} />
            <Route path="auditoria" element={<AuditPage />} />
            <Route path="configuracoes" element={<SettingsPage />} />
            <Route path="como-usar" element={<GuidePage audience="admin" />} />
          </Route>
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}

