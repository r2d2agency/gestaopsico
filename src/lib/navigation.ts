import {
  BarChart3, Building2, Calendar, ClipboardList, DollarSign, FileText, LayoutDashboard, Library,
  MessageSquare, Sparkles, UserCog, Users, Video, type LucideIcon,
} from "lucide-react";

/** Uma tela do sistema. Sem `roles`, todos da equipe veem. */
export interface NavPage {
  label: string;
  path: string;
  roles?: string[];
}

/** Um item do menu: uma tela, ou várias em abas. */
export interface NavItem {
  icon: LucideIcon;
  label: string;
  pages: NavPage[];
}

const OWNER = ["admin", "superadmin"];
const CLINICAL = [...OWNER, "professional", "psychologist"];
const FRONT_DESK = [...CLINICAL, "secretary"];

const single = (icon: LucideIcon, label: string, path: string, roles?: string[]): NavItem => ({ icon, label, pages: [{ label, path, roles }] });

export const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: "Dia a dia",
    items: [
      single(LayoutDashboard, "Início", "/dashboard"),
      single(Calendar, "Agenda", "/agenda", FRONT_DESK),
      {
        icon: Users, label: "Pacientes", pages: [
          { label: "Pacientes", path: "/pacientes", roles: FRONT_DESK },
          { label: "Casais", path: "/casais", roles: CLINICAL },
        ],
      },
      {
        icon: MessageSquare, label: "Mensagens", pages: [
          { label: "WhatsApp", path: "/mensagens-whats", roles: FRONT_DESK },
          { label: "Diário dos pacientes", path: "/mensagens", roles: CLINICAL },
        ],
      },
      single(DollarSign, "Financeiro", "/financeiro", [...FRONT_DESK, "financial"]),
    ],
  },
  {
    label: "Atendimento",
    items: [
      single(FileText, "Prontuários", "/prontuarios", CLINICAL),
      single(Video, "Teleatendimento", "/teleatendimento", CLINICAL),
      single(ClipboardList, "Testes", "/testes", CLINICAL),
      single(Library, "Recursos", "/recursos", CLINICAL),
      single(Sparkles, "Assistente IA", "/assistente-ia", CLINICAL),
    ],
  },
  {
    label: "Gestão",
    items: [
      single(BarChart3, "Relatórios", "/relatorios", [...CLINICAL, "financial"]),
      single(UserCog, "Equipe", "/equipe", OWNER),
      {
        icon: Building2, label: "Clínica", pages: [
          { label: "Dados da clínica", path: "/clinica", roles: OWNER },
          { label: "Whats Gleego", path: "/whats-gleego", roles: OWNER },
          // O psicólogo chega à importação pelo botão em Pacientes.
          { label: "Importação", path: "/importacao", roles: CLINICAL },
          { label: "Auditoria", path: "/auditoria", roles: OWNER },
        ],
      },
    ],
  },
];

const rolesOf = (role?: string) => (role === "secretary_financial" ? ["secretary", "financial"] : [role || ""]);

export const canOpen = (page: NavPage, role?: string) => !page.roles || rolesOf(role).some((r) => page.roles!.includes(r));

/** Menu da pessoa. Um item some quando ela não abre a primeira tela dele. */
export function menuFor(role?: string) {
  return NAV_GROUPS
    .map((group) => ({
      label: group.label,
      items: group.items
        .filter((item) => canOpen(item.pages[0], role))
        .map((item) => ({ ...item, pages: item.pages.filter((page) => canOpen(page, role)) })),
    }))
    .filter((group) => group.items.length > 0);
}

export const findPage = (path: string) =>
  NAV_GROUPS.flatMap((group) => group.items).flatMap((item) => item.pages).find((page) => page.path === path);
