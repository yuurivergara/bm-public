import type { ReactNode } from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { Layout } from './components/Layout';
import { EmptyState, Loading } from './components/ui';
import { AuthProvider, useAuth } from './lib/auth';
import type { Permission } from './lib/types';
import { ApprovalsPage } from './pages/admin/Approvals';
import { PlansPage } from './pages/admin/Plans';
import { ForgotPasswordPage } from './pages/auth/ForgotPassword';
import { LoginPage } from './pages/auth/Login';
import { ResetPasswordPage } from './pages/auth/ResetPassword';
import { SignupPage } from './pages/auth/Signup';
import { VerifyEmailPage } from './pages/auth/VerifyEmail';
import { CampaignDetailPage } from './pages/CampaignDetail';
import { CampaignsPage } from './pages/Campaigns';
import { ConnectPage } from './pages/Connect';
import { BillingPage } from './pages/customer/Billing';
import { CompanyPage } from './pages/customer/Company';
import { CustomerHomePage } from './pages/customer/Home';
import { ProjectsPage } from './pages/customer/Projects';
import {
  ContactsPage,
  CustomerCampaignsPage,
  NumberPage,
  OptOutPage,
  TemplatesPage,
  WhatsAppPage,
} from './pages/customer/Sections';
import { ImportWizardPage } from './pages/ImportWizard';
import { InboxPage } from './pages/inbox/InboxPage';
import { NewCampaignPage } from './pages/NewCampaign';
import { NumbersPage } from './pages/Numbers';
import { TenantDetailPage } from './pages/TenantDetail';
import { TenantsPage } from './pages/Tenants';
import { UsersPage } from './pages/Users';

function RequireAuth({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Loading />;
  if (!me) {
    const from = location.pathname + location.search;
    return <Navigate to="/login" replace state={{ from }} />;
  }
  return <>{children}</>;
}

/** Separa as áreas: /admin é da equipe da plataforma; o resto, do cliente. */
function RequireKind({ kind, children }: { kind: 'platform' | 'customer'; children: ReactNode }) {
  const auth = useAuth();
  if (auth.kind !== kind) return <Navigate to="/" replace />;
  if (kind === 'customer' && !auth.tenant) {
    return (
      <EmptyState
        title="Nenhuma empresa nesta conta"
        description="Seu usuário não está ligado a nenhuma empresa. Peça um convite ao dono da conta."
      />
    );
  }
  return <>{children}</>;
}

function HomeRedirect() {
  const { kind } = useAuth();
  return <Navigate to={kind === 'customer' ? '/inicio' : '/admin/clientes'} replace />;
}

function RequirePermission({
  permission,
  children,
}: {
  permission: Permission;
  children: ReactNode;
}) {
  const { can } = useAuth();
  if (!can(permission)) {
    return (
      <EmptyState
        title="Sem acesso"
        description="Seu usuário não tem permissão para ver esta página. Fale com o dono da conta."
      />
    );
  }
  return <>{children}</>;
}

function CustomerInbox() {
  const { tenant } = useAuth();
  if (!tenant) return null;
  return <InboxPage tenantId={tenant.tenantId} basePath="/conversas" />;
}

function LegacyRedirect() {
  const location = useLocation();
  return <Navigate to={`/admin${location.pathname}${location.search}`} replace />;
}

function NotFound() {
  return (
    <EmptyState title="Página não encontrada" description="Confira o endereço ou use o menu." />
  );
}

export function App() {
  return (
    <BrowserRouter basename="/app">
      <Routes>
        {/* Página pública do cliente final (Embedded Signup): fora da sessão do painel. */}
        <Route path="/connect/:token" element={<ConnectPage />} />
        <Route path="*" element={<Panel />} />
      </Routes>
    </BrowserRouter>
  );
}

function Panel() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/cadastro" element={<SignupPage />} />
        <Route path="/verificar-email" element={<VerifyEmailPage />} />
        <Route path="/esqueci-senha" element={<ForgotPasswordPage />} />
        <Route path="/redefinir-senha" element={<ResetPasswordPage />} />
        {/* endereços antigos do painel (antes da área admin) */}
        {['clientes', 'disparos', 'numeros', 'usuarios'].map((p) => (
          <Route key={p} path={`/${p}/*`} element={<LegacyRedirect />} />
        ))}
        <Route
          element={
            <RequireAuth>
              <Layout />
            </RequireAuth>
          }
        >
          <Route index element={<HomeRedirect />} />
          <Route
            element={
              <RequireKind kind="customer">
                <Outlet />
              </RequireKind>
            }
          >
            <Route path="inicio" element={<CustomerHomePage />} />
            <Route path="conversas" element={<CustomerInbox />} />
            <Route path="conversas/:conversationId" element={<CustomerInbox />} />
            <Route path="empresa" element={<CompanyPage />} />
            <Route path="whatsapp" element={<WhatsAppPage />} />
            <Route path="numero" element={<NumberPage />} />
            <Route path="modelos" element={<TemplatesPage />} />
            <Route path="contatos" element={<ContactsPage />} />
            <Route path="contatos/importar" element={<ImportWizardPage />} />
            <Route path="opt-out" element={<OptOutPage />} />
            <Route path="disparos" element={<CustomerCampaignsPage />} />
            <Route path="disparos/novo" element={<NewCampaignPage />} />
            <Route path="disparos/:campaignId" element={<CampaignDetailPage />} />
            <Route path="projetos" element={<ProjectsPage />} />
            <Route path="cobranca" element={<BillingPage />} />
          </Route>
          <Route
            path="admin"
            element={
              <RequireKind kind="platform">
                <Outlet />
              </RequireKind>
            }
          >
            <Route index element={<Navigate to="clientes" replace />} />
            <Route path="clientes" element={<TenantsPage />} />
            <Route path="clientes/:tenantId/importar" element={<ImportWizardPage />} />
            <Route path="clientes/:tenantId/:tab?" element={<TenantDetailPage />} />
            <Route path="clientes/:tenantId/:tab/:conversationId" element={<TenantDetailPage />} />
            <Route path="disparos" element={<CampaignsPage />} />
            <Route path="disparos/novo" element={<NewCampaignPage />} />
            <Route path="disparos/:tenantId/:campaignId" element={<CampaignDetailPage />} />
            <Route
              path="numeros"
              element={
                <RequirePermission permission="numbers.manage">
                  <NumbersPage />
                </RequirePermission>
              }
            />
            <Route
              path="aprovacoes"
              element={
                <RequirePermission permission="platform.approvals">
                  <ApprovalsPage />
                </RequirePermission>
              }
            />
            <Route
              path="planos"
              element={
                <RequirePermission permission="platform.billing">
                  <PlansPage />
                </RequirePermission>
              }
            />
            <Route
              path="usuarios"
              element={
                <RequirePermission permission="users.manage">
                  <UsersPage />
                </RequirePermission>
              }
            />
          </Route>
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </AuthProvider>
  );
}
