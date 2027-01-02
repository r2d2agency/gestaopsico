import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider } from "@/contexts/AuthContext";
import { ScopeProvider } from "@/contexts/ScopeContext";
import ProtectedRoute from "@/components/ProtectedRoute";
import LandingPage from "./pages/LandingPage";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import Pacientes from "./pages/Pacientes";

import Agenda from "./pages/Agenda";
import Financeiro from "./pages/Financeiro";
import AiAssistant from "./pages/AiAssistant";
import AppLayout from "./components/AppLayout";
import PatientAppLayout from "./components/PatientAppLayout";
import AdminLayout from "./components/AdminLayout";
import AdminDashboard from "./pages/admin/AdminDashboard";
import AdminOrganizations from "./pages/admin/AdminOrganizations";
import AdminUsers from "./pages/admin/AdminUsers";
import AdminPlans from "./pages/admin/AdminPlans";
import AdminAiAgents from "./pages/admin/AdminAiAgents";
import AdminAiProviders from "./pages/admin/AdminAiProviders";
import AdminBranding from "./pages/admin/AdminBranding";
import WhatsGleego from "./pages/WhatsGleego";
import MensagensWhats from "./pages/MensagensWhats";
import Documentos from "./pages/Documentos";
import Equipe from "./pages/Equipe";
import MeuPerfil from "./pages/MeuPerfil";
import TestManager from "./pages/TestManager";
import CasaisPage from "./pages/CasaisPage";
import PatientHome from "./pages/patient/PatientHome";
import PatientMood from "./pages/PatientMood";
import PatientTests from "./pages/PatientTests";
import PatientMessages from "./pages/patient/PatientMessages";
import PatientSettings from "./pages/patient/PatientSettings";
import PatientAppointments from "./pages/patient/PatientAppointments";
import PatientFinancial from "./pages/patient/PatientFinancial";
import PatientTasks from "./pages/patient/PatientTasks";

import NotFound from "./pages/NotFound";
import HelpPage from "./pages/HelpPage";
import PortalLogin from "./pages/PortalLogin";
import Mensagens from "./pages/Mensagens";
import Prontuarios from "./pages/Prontuarios";
import Relatorios from "./pages/Relatorios";
import Teleatendimento from "./pages/Teleatendimento";
import CompletarCadastro from "./pages/CompletarCadastro";
import ImportacaoDados from "./pages/ImportacaoDados";
import RecursosPage from "./pages/Recursos";
import Clinica from "./pages/Clinica";
import Auditoria from "./pages/Auditoria";

const queryClient = new QueryClient();

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <BrowserRouter>
        <AuthProvider>
          <ScopeProvider>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/login" element={<Login />} />
            <Route path="/p/:slug" element={<PortalLogin />} />
            <Route path="/completar-cadastro/:token" element={<CompletarCadastro />} />
            {/* Admin / Superadmin */}
            <Route element={<ProtectedRoute requiredRole="superadmin"><AdminLayout /></ProtectedRoute>}>
              <Route path="/admin" element={<AdminDashboard />} />
              <Route path="/admin/organizacoes" element={<AdminOrganizations />} />
              <Route path="/admin/usuarios" element={<AdminUsers />} />
              <Route path="/admin/planos" element={<AdminPlans />} />
              <Route path="/admin/agentes-ia" element={<AdminAiAgents />} />
              <Route path="/admin/provedores-ia" element={<AdminAiProviders />} />
              <Route path="/admin/branding" element={<AdminBranding />} />
            </Route>
            {/* Patient Portal - nested under slug */}
            <Route element={<ProtectedRoute requiredRole="patient"><PatientAppLayout /></ProtectedRoute>}>
              <Route path="/p/:slug/portal" element={<PatientHome />} />
              <Route path="/p/:slug/portal/humor" element={<PatientMood />} />
              <Route path="/p/:slug/portal/testes" element={<PatientTests />} />
              <Route path="/p/:slug/portal/consultas" element={<PatientAppointments />} />
              <Route path="/p/:slug/portal/financeiro" element={<PatientFinancial />} />
              <Route path="/p/:slug/portal/mensagens" element={<PatientMessages />} />
              <Route path="/p/:slug/portal/tarefas" element={<PatientTasks />} />
              <Route path="/p/:slug/portal/configuracoes" element={<PatientSettings />} />
            </Route>
            {/* App normal (professional) */}
            <Route element={<ProtectedRoute><AppLayout /></ProtectedRoute>}>
              <Route path="/dashboard" element={<Dashboard />} />
              <Route path="/pacientes" element={<ProtectedRoute allowedRoles={["admin", "professional", "psychologist", "secretary", "secretary_financial", "superadmin"]}><Pacientes /></ProtectedRoute>} />
              <Route path="/agenda" element={<Agenda />} />
              <Route path="/financeiro" element={<ProtectedRoute allowedRoles={["admin", "professional", "psychologist", "secretary", "secretary_financial", "financial", "superadmin"]}><Financeiro /></ProtectedRoute>} />
              <Route path="/assistente-ia" element={<AiAssistant />} />
              <Route path="/whats-gleego" element={<ProtectedRoute allowedRoles={["admin", "superadmin"]}><WhatsGleego /></ProtectedRoute>} />
              <Route path="/mensagens" element={<Mensagens />} />
              <Route path="/mensagens-whats" element={<ProtectedRoute allowedRoles={["admin", "professional", "psychologist", "secretary", "secretary_financial", "superadmin"]}><MensagensWhats /></ProtectedRoute>} />
              <Route path="/documentos" element={<Documentos />} />
              <Route path="/testes" element={<TestManager />} />
              <Route path="/casais" element={<CasaisPage />} />
              <Route path="/recursos" element={<RecursosPage />} />
              <Route path="/prontuarios" element={<ProtectedRoute allowedRoles={["admin", "professional", "psychologist", "superadmin"]}><Prontuarios /></ProtectedRoute>} />
              <Route path="/clinica" element={<ProtectedRoute allowedRoles={["admin", "superadmin"]}><Clinica /></ProtectedRoute>} />
              <Route path="/equipe" element={<ProtectedRoute allowedRoles={["admin", "superadmin"]}><Equipe /></ProtectedRoute>} />
              <Route path="/perfil" element={<MeuPerfil />} />
              <Route path="/repasses" element={<Navigate to="/financeiro?aba=repasses" replace />} />
              <Route path="/auditoria" element={<ProtectedRoute allowedRoles={["admin", "superadmin"]}><Auditoria /></ProtectedRoute>} />
              <Route path="/relatorios" element={<Relatorios />} />
              <Route path="/teleatendimento" element={<Teleatendimento />} />
              <Route path="/configuracoes" element={<Navigate to="/perfil" replace />} />
              <Route path="/importacao" element={<ImportacaoDados />} />
              <Route path="/ajuda" element={<HelpPage />} />
            </Route>
            <Route path="*" element={<NotFound />} />
          </Routes>
          </ScopeProvider>
        </AuthProvider>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
