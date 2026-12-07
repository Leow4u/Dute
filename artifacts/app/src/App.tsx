import {
  Switch,
  Route,
  Link,
  Router as WouterRouter,
  Redirect,
} from "wouter";
import { QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { Suspense, useEffect, useRef, useState } from "react";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ChunkErrorBoundary } from "@/components/chunk-error-boundary";
import { PortalStoreEventBoundary } from "@/lib/portal/stock-context";
import { CarregandoTela } from "@/components/ui/carregando-tela";
import PortalDesligadoPage from "@/pages/portal-desligado";
import SignInPage from "@/pages/entrar";

import { DocumentTitle } from "./components/document-title";
import { AppThemeProvider } from "./components/theme/theme-provider";
import { Anunciador } from "./lib/carregando/anunciador";
import type { WarehouseOpsModuleKey } from "./lib/warehouse-ops/model";
import NotFound from "./pages/not-found";
import { telaSobDemanda } from "./lib/telas-no-aparelho";

// As telas chegam sob demanda e, para a equipe, ficam guardadas no aparelho
// depois de entrar (lib/telas-no-aparelho.ts): abrem sem sinal. O primeiro
// argumento é o arquivo do import, a partir de src: a chave da tela no mapa
// do build.
const AppLayout = telaSobDemanda("components/layout/app-layout", () => import("./components/layout/app-layout"));
const ComercialLayout = telaSobDemanda("components/layout/comercial-layout", () => import("./components/layout/comercial-layout"));
const OperacaoLayout = telaSobDemanda("components/layout/operacao-layout", () => import("./components/layout/operacao-layout"));
const CampoLayout = telaSobDemanda("components/layout/campo-layout", () => import("./components/layout/campo-layout"));
const TvLayout = telaSobDemanda("components/layout/tv-layout", () => import("./components/layout/tv-layout"));
const FinanceiroLayout = telaSobDemanda("components/layout/financeiro-layout", () => import("./components/layout/financeiro-layout"));
const RhLayout = telaSobDemanda("components/layout/rh-layout", () => import("./components/layout/rh-layout"));
const SettingsLayout = telaSobDemanda("components/layout/settings-layout", () => import("./components/layout/settings-layout"));
const ConvitePage = telaSobDemanda("pages/convite", () => import("./pages/convite"));
const Home = telaSobDemanda("pages/home", () => import("./pages/home"));
const EntradaPage = telaSobDemanda("pages/entrada", () => import("./pages/entrada"));
const Catalog = telaSobDemanda("pages/catalog", () => import("./pages/catalog"));
const Movements = telaSobDemanda("pages/movements", () => import("./pages/movements"));
const Orders = telaSobDemanda("pages/orders", () => import("./pages/orders"));
const Reports = telaSobDemanda("pages/reports", () => import("./pages/reports"));
const BillingHub = telaSobDemanda("pages/billing-hub", () => import("./pages/billing-hub"));
const BillingInvoice = telaSobDemanda("pages/billing-invoice", () => import("./pages/billing-invoice"));
const Users = telaSobDemanda("pages/users", () => import("./pages/users"));
const SettingsCustomers = telaSobDemanda("pages/settings-customers", () => import("./pages/settings-customers"));
const SettingsIntegrations = telaSobDemanda("pages/settings-integrations", () => import("./pages/settings-integrations"));
const Documents = telaSobDemanda("pages/documents", () => import("./pages/documents"));
const Settings = telaSobDemanda("pages/settings", () => import("./pages/settings"));
const SettingsAccount = telaSobDemanda("pages/settings", () =>
  import("./pages/settings").then((m) => ({ default: m.SettingsAccount })),
);
const SettingsApp = telaSobDemanda("pages/settings", () =>
  import("./pages/settings").then((m) => ({ default: m.SettingsApp })),
);
// Com o agente do núcleo, o painel novo na v3; fora dele, o antigo (pages/ai-control.tsx).
const PainelDoAgente = telaSobDemanda("pages/agente-painel", () => import("./pages/agente-painel"));
const AgentePage = telaSobDemanda("pages/agente", () => import("./pages/agente"));
// O Agent Dute no shell de cada módulo (parte 5.5j): só com a liberação dele.
const AgenteDoComercial = telaSobDemanda("pages/agente-do-modulo", () => import("./pages/agente-do-modulo").then((m) => ({ default: m.AgenteDoComercial })));
const AgenteDaOperacao = telaSobDemanda("pages/agente-do-modulo", () => import("./pages/agente-do-modulo").then((m) => ({ default: m.AgenteDaOperacao })));
const AgenteDoFinanceiro = telaSobDemanda("pages/agente-do-modulo", () => import("./pages/agente-do-modulo").then((m) => ({ default: m.AgenteDoFinanceiro })));
const AgentKnowledge = telaSobDemanda("pages/agent-knowledge", () => import("./pages/agent-knowledge"));
const SettingsSystem = telaSobDemanda("pages/settings-system", () => import("./pages/settings-system"));
const CustomerRequests = telaSobDemanda("pages/customer-requests", () => import("./pages/customer-requests"));
const WarehouseOps = telaSobDemanda("pages/warehouse-ops", () => import("./pages/warehouse-ops"));
const Receber = telaSobDemanda("pages/receber", () => import("./pages/receber"));
const WmsInventoryPage = telaSobDemanda("pages/wms-inventory", () => import("./pages/wms-inventory"));
// A entrada da Contagem (18/11/2026): em andamento e anteriores; a tela de hoje, com as abas da abertura e da cíclica, fica em /wms/contagem/abertura.
const Contagem = telaSobDemanda("pages/contagem", () => import("./pages/contagem"));
// A folha de contagem por rua e o relatório "Caixas × saldo", só leitura (diagnóstico da Contagem cíclica, seção 6, item 1).
const EstoqueContagemFolha = telaSobDemanda("pages/estoque-contagem-folha", () => import("./pages/estoque-contagem-folha"));
const EstoqueContagemCaixas = telaSobDemanda("pages/estoque-contagem-caixas", () => import("./pages/estoque-contagem-caixas"));
// A recontagem caixa a caixa: a rodada por prateleira e a bancada da prateleira (diagnóstico da Contagem cíclica, seção 6, item 4).
const EstoqueContagemRodada = telaSobDemanda("pages/estoque-contagem-rodada", () => import("./pages/estoque-contagem-rodada"));
const EstoqueContagemPrateleira = telaSobDemanda("pages/estoque-contagem-prateleira", () => import("./pages/estoque-contagem-prateleira"));
const WarehousePositionsPage = telaSobDemanda("pages/warehouse-positions", () => import("./pages/warehouse-positions"));
const WarehouseLabelsPage = telaSobDemanda("pages/warehouse-labels", () => import("./pages/warehouse-labels"));
const EstoqueAlertas = telaSobDemanda("pages/estoque-alertas", () => import("./pages/estoque-alertas"));
const WarehouseMapPage = telaSobDemanda("pages/warehouse-map", () => import("./pages/warehouse-map"));
// Mover caixa entre prateleiras, aberto pelo Mapa (docs/superpowers/specs/2026-11-19-mover-caixa-design.md).
const EstoqueMapaMover = telaSobDemanda("pages/estoque-mapa-mover", () => import("./pages/estoque-mapa-mover"));
// A agenda dos Eventos da Armazenagem, de todos os clientes (docs/superpowers/plans/2026-11-26-eventos-parte-07.md).
const Eventos = telaSobDemanda("pages/eventos", () => import("./pages/eventos"));
// A ficha da edição do evento, aberta pela agenda e por Pedidos (docs/superpowers/plans/2026-11-26-eventos-parte-08.md).
const Evento = telaSobDemanda("pages/evento", () => import("./pages/evento"));
const Pedidos = telaSobDemanda("pages/pedidos", () => import("./pages/pedidos"));
const PedidosLista = telaSobDemanda("pages/pedidos-lista", () => import("./pages/pedidos-lista"));
const PedidosRomaneio = telaSobDemanda("pages/pedidos-romaneio", () => import("./pages/pedidos-romaneio"));
const PedidosSeparar = telaSobDemanda("pages/pedidos-separar", () => import("./pages/pedidos-separar"));
const ReposicoesDeEstoque = telaSobDemanda("pages/reposicoes-de-estoque", () => import("./pages/reposicoes-de-estoque"));
const GerenciarEstoques = telaSobDemanda("pages/gerenciar-estoques", () => import("./pages/gerenciar-estoques"));
const Estoque = telaSobDemanda("pages/estoque", () => import("./pages/estoque"));
const WmsReturnsPage = telaSobDemanda("pages/wms-returns", () => import("./pages/wms-returns"));
const ClienteAssistente = telaSobDemanda("pages/client/assistente", () =>
  import("./pages/client/assistente").then((m) => ({ default: m.ClienteAssistente })),
);
const ClienteDocumentos = telaSobDemanda("pages/client/documentos", () =>
  import("./pages/client/documentos").then((m) => ({ default: m.ClienteDocumentos })),
);
const ClienteMobiliario = telaSobDemanda("pages/client/furniture", () => import("./pages/client/furniture").then(m => ({ default: m.ClienteMobiliario })));
const FurnitureOperations = telaSobDemanda("pages/furniture-operations", () => import("./pages/furniture-operations"));
const ObrasDoCliente = () => <ClienteMobiliario section="obras" />;
const ServicosDoEstoque = () => <ClienteMobiliario section="servicos" />;
const ClienteSaldosPorLocal = telaSobDemanda("pages/client/deposito-local", () =>
  import("./pages/client/deposito-local").then((m) => ({ default: m.ClienteSaldosPorLocal })),
);
const ClienteReposicoes = telaSobDemanda("pages/client/deposito-local", () =>
  import("./pages/client/deposito-local").then((m) => ({ default: m.ClienteReposicoes })),
);
const ClienteRecebimentosLocais = telaSobDemanda("pages/client/deposito-local", () =>
  import("./pages/client/deposito-local").then((m) => ({ default: m.ClienteRecebimentosLocais })),
);
const ClienteSaldoDaLoja = telaSobDemanda("pages/client/deposito-local", () =>
  import("./pages/client/deposito-local").then((m) => ({ default: m.ClienteSaldoDaLoja })),
);
const ClienteEstoque = telaSobDemanda("pages/client/estoque", () =>
  import("./pages/client/estoque").then((m) => ({ default: m.ClienteEstoque })),
);
const ClienteEventos = telaSobDemanda("pages/client/eventos", () =>
  import("./pages/client/eventos").then((m) => ({ default: m.ClienteEventos })),
);
const ClienteEventoNovo = telaSobDemanda("pages/client/evento-formulario", () =>
  import("./pages/client/evento-formulario").then((m) => ({ default: m.ClienteEventoNovo })),
);
const ClienteEventoEdicao = telaSobDemanda("pages/client/evento-formulario", () =>
  import("./pages/client/evento-formulario").then((m) => ({ default: m.ClienteEventoEdicao })),
);
const ClienteEventoRomaneio = telaSobDemanda("pages/client/evento-romaneio", () =>
  import("./pages/client/evento-romaneio").then((m) => ({ default: m.ClienteEventoRomaneio })),
);
const ClienteServicos = telaSobDemanda("pages/client/servicos", () =>
  import("./pages/client/servicos").then((m) => ({ default: m.ClienteServicos })),
);
const ClienteComprovante = telaSobDemanda("pages/client/comprovante", () =>
  import("./pages/client/comprovante").then((m) => ({ default: m.ClienteComprovante })),
);
const ClienteFaturas = telaSobDemanda("pages/client/faturas", () =>
  import("./pages/client/faturas").then((m) => ({ default: m.ClienteFaturas })),
);
const ClienteFatura = telaSobDemanda("pages/client/fatura", () =>
  import("./pages/client/fatura").then((m) => ({ default: m.ClienteFatura })),
);
const ClienteRelatorio = telaSobDemanda("pages/client/relatorio", () =>
  import("./pages/client/relatorio").then((m) => ({ default: m.ClienteRelatorio })),
);
const ClienteInicio = telaSobDemanda("pages/client/inicio", () =>
  import("./pages/client/inicio").then((m) => ({ default: m.ClienteInicio })),
);
const ClientePedidos = telaSobDemanda("pages/client/pedidos", () =>
  import("./pages/client/pedidos").then((m) => ({ default: m.ClientePedidos })),
);
const ClienteEnvios = telaSobDemanda("pages/client/envios", () =>
  import("./pages/client/envios").then((m) => ({ default: m.ClienteEnvios })),
);
const ComercialClientes = telaSobDemanda("pages/comercial/clientes", () => import("./pages/comercial/clientes"));
const ComercialInicio = telaSobDemanda("pages/comercial/inicio", () => import("./pages/comercial/inicio"));
const FinanceiroInicio = telaSobDemanda("pages/financeiro/inicio", () => import("./pages/financeiro/inicio"));
const FinanceiroAFaturar = telaSobDemanda("pages/financeiro/a-faturar", () => import("./pages/financeiro/a-faturar"));
const FinanceiroAReceber = telaSobDemanda("pages/financeiro/faturas", () => import("./pages/financeiro/faturas").then((tela) => ({ default: tela.FinanceiroAReceber })));
const FinanceiroVencidos = telaSobDemanda("pages/financeiro/faturas", () => import("./pages/financeiro/faturas").then((tela) => ({ default: tela.FinanceiroVencidos })));
const FinanceiroPagos = telaSobDemanda("pages/financeiro/faturas", () => import("./pages/financeiro/faturas").then((tela) => ({ default: tela.FinanceiroPagos })));
const FinanceiroFaturas = telaSobDemanda("pages/financeiro/faturas", () => import("./pages/financeiro/faturas").then((tela) => ({ default: tela.FinanceiroFaturas })));
const FinanceiroNf = telaSobDemanda("pages/financeiro/nf", () => import("./pages/financeiro/nf"));
const FinanceiroEmissoes = telaSobDemanda("pages/financeiro/emissoes", () => import("./pages/financeiro/emissoes"));
const FinanceiroRelatorios = telaSobDemanda("pages/financeiro/relatorios", () => import("./pages/financeiro/relatorios"));
const RhInicio = telaSobDemanda("pages/rh/inicio", () => import("./pages/rh/inicio"));
const RhPessoas = telaSobDemanda("pages/rh/pessoas", () => import("./pages/rh/pessoas"));
const RhFicha = telaSobDemanda("pages/rh/ficha", () => import("./pages/rh/ficha"));
const RhExportacao = telaSobDemanda("pages/rh/exportacao", () => import("./pages/rh/exportacao"));
const FinanceiroContratos = telaSobDemanda("pages/financeiro/contratos", () => import("./pages/financeiro/contratos"));
const FinanceiroAutorizacoes = telaSobDemanda("pages/financeiro/autorizacoes", () => import("./pages/financeiro/autorizacoes"));
const ComercialOrcamentos = telaSobDemanda("pages/comercial/orcamentos", () => import("./pages/comercial/orcamentos"));
const ComercialOrcamento = telaSobDemanda("pages/comercial/orcamento", () => import("./pages/comercial/orcamento"));
const ComercialDocumento = telaSobDemanda("pages/comercial/documento", () => import("./pages/comercial/documento"));
const ComercialAprovar = telaSobDemanda("pages/comercial/aprovar", () => import("./pages/comercial/aprovar"));
const ComercialContratos = telaSobDemanda("pages/comercial/contratos", () => import("./pages/comercial/contratos"));
const ComercialAutorizacoes = telaSobDemanda("pages/comercial/autorizacoes", () => import("./pages/comercial/autorizacoes"));
const ComercialMedicoes = telaSobDemanda("pages/comercial/medicoes", () => import("./pages/comercial/medicoes"));
const OperacaoInicio = telaSobDemanda("pages/operacao/inicio", () => import("./pages/operacao/inicio"));
const OperacaoHoje = telaSobDemanda("pages/operacao/hoje", () => import("./pages/operacao/hoje"));
const OperacaoAgenda = telaSobDemanda("pages/operacao/agenda", () => import("./pages/operacao/agenda"));
const OperacaoDemandas = telaSobDemanda("pages/operacao/demandas", () => import("./pages/operacao/demandas"));
const OperacaoDemanda = telaSobDemanda("pages/operacao/demanda", () => import("./pages/operacao/demanda"));
const OperacaoDemandaNova = telaSobDemanda("pages/operacao/demanda-nova", () => import("./pages/operacao/demanda-nova"));
const OperacaoPlanejar = telaSobDemanda("pages/operacao/planejar", () => import("./pages/operacao/planejar"));
const OperacaoOs = telaSobDemanda("pages/operacao/os", () => import("./pages/operacao/os"));
const OperacaoOsImpressao = telaSobDemanda("pages/operacao/os-impressao", () => import("./pages/operacao/os-impressao"));
const OperacaoRevisao = telaSobDemanda("pages/operacao/revisao", () => import("./pages/operacao/revisao"));
const OperacaoRelatorios = telaSobDemanda("pages/operacao/relatorios", () => import("./pages/operacao/relatorios"));
const CampoHoje = telaSobDemanda("pages/campo/hoje", () => import("./pages/campo/hoje"));
const CampoOs = telaSobDemanda("pages/campo/os", () => import("./pages/campo/os"));
const CampoConcluir = telaSobDemanda("pages/campo/concluir", () => import("./pages/campo/concluir"));
const TvDaSala = telaSobDemanda("pages/tv/tv", () => import("./pages/tv/tv"));
const OperacaoColaboradores = telaSobDemanda("pages/operacao/colaboradores", () => import("./pages/operacao/colaboradores"));
const OperacaoVeiculos = telaSobDemanda("pages/operacao/veiculos", () => import("./pages/operacao/veiculos"));
import { useRole } from "./hooks/use-role";
import { AuthProvider, useAppUser } from "./lib/auth";
import { ActiveCustomerProvider, useActiveCustomer } from "./lib/active-customer-context";
import { useOperationProfile } from "./lib/operation-profile";
import { EVENTOS_LIBERADO, MEMORIA_LIBERADA, PLATAFORMA_LIBERADA } from "./lib/liberacao";
import { SOMENTE_ARMAZENAGEM, rotaDisponivelNaArmazenagem } from "./lib/somente-armazenagem";
import { soComComercialLiberado } from "./lib/comercial/navegacao";
import { soComOperacaoLiberada } from "./lib/operacao/navegacao";
import { soComFinanceiroLiberado } from "./lib/financeiro/navegacao";
import { soComRhLiberado } from "./lib/rh/navegacao";
import { entrada } from "./lib/platform-modules";
import { portalModulesFor } from "./lib/operations";
import {
  canAccessModule,
  getHomePathForAppRole,
  getHomePathForProfile,
  getRouteAppRoles,
  getRouteProfileRoles,
  inicioDoPortal,
  portalModuleForPath,
  type CurrentAppRole as AppRole,
  type ProfileRole,
} from "./lib/modules";
import { queryClient } from "./lib/queryClient";
import { RealtimeSyncBridge } from "./lib/realtime-sync";
import { layoutDaRota, type LayoutDaRota } from "./lib/ambientes";
import { LEGACY_SETTINGS_REDIRECTS } from "./lib/settings-nav";
import { nomeDaTela } from "./lib/document-title";
import { fecharAbertura } from "./lib/abertura";
import { abreATela, agendarGuardaDasTelas, precarregarTela, telasDoPapel } from "./lib/telas-no-aparelho";
import { canDecideRequests } from "./lib/permissions";
import { orderApprovalRequestsQuery } from "./lib/warehouse-ops/order-approval-requests";

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

function QueryClientCacheInvalidator() {
  const { user, isLoaded } = useAppUser();
  const queryClientInstance = useQueryClient();
  const prevUserIdRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    if (!isLoaded) return;
    const userId = user?.uid ?? null;
    if (
      prevUserIdRef.current !== undefined &&
      prevUserIdRef.current !== userId
    ) {
      queryClientInstance.clear();
    }
    prevUserIdRef.current = userId;
  }, [isLoaded, queryClientInstance, user?.uid]);

  return null;
}

function RoleHome() {
  const { role, isLoaded } = useRole();
  const { user } = useAppUser();
  if (!isLoaded) return <CarregandoTela />;
  const profileRole = user?.publicMetadata.role;
  // Papel do perfil decide a aterrissagem (wms → bancada, financeiro →
  // faturamento); o appRole agregado fica de fallback.
  return (
    <Redirect
      to={
        profileRole
          ? getHomePathForProfile(profileRole)
          : getHomePathForAppRole(role)
      }
    />
  );
}

/**
 * Tela de entrada por módulo (docs/plataforma/fase-2-nucleo.md, parte 2): um
 * módulo vai direto para a casa dele; dois ou mais mostram os cards. O
 * cliente espera o perfil (módulos contratados) para não abrir o portal e
 * tirar em seguida.
 */
function EntradaPorModulo() {
  const { user } = useAppUser();
  const operation = useOperationProfile();
  const role = user?.publicMetadata.role;
  if (role === "cliente" && operation.isLoading) return <CarregandoTela />;
  const decision = entrada(role, operation.profile);
  if (decision.kind === "redirect") return <Redirect to={decision.to} />;
  return (
    <ChunkErrorBoundary>
      <EntradaPage decision={decision} />
    </ChunkErrorBoundary>
  );
}

function HomeRedirect() {
  const { user, isLoaded } = useAppUser();
  if (!isLoaded) return <CarregandoTela />;
  if (!user) return <SignInPage />;
  // Fora da liberação (produção), a aterrissagem por papel de sempre.
  return PLATAFORMA_LIBERADA ? <EntradaPorModulo /> : <RoleHome />;
}

// A rota já autorizada inicia a mesma consulta que a tela usa enquanto baixa seu JavaScript.
// O observador acompanha o ciclo da rota, inclusive se a pessoa sair antes de a tela montar.
function LeituraDaFilaDeAprovacao() {
  useQuery({ ...orderApprovalRequestsQuery, notifyOnChangeProps: [] });
  return null;
}

export function RoleGate({
  appRoles,
  profileRoles,
  path,
  children,
}: {
  appRoles: AppRole[];
  profileRoles: ProfileRole[];
  path?: string;
  children: React.ReactNode;
}) {
  const { role, isLoaded } = useRole();
  const { user } = useAppUser();
  const operation = useOperationProfile();
  const titulo = path ? nomeDaTela(path) : null;
  if (!isLoaded) return <CarregandoTela titulo={titulo} />;
  if (!role || !appRoles.includes(role)) return <Redirect to="/" />;
  if (!canAccessModule(user?.publicMetadata.role, profileRoles)) {
    return <Redirect to="/" />;
  }
  if (role === "cliente") {
    // O esqueleto já está na tela e o arquivo da rota já baixa. Esta espera
    // só segura o conteúdo: sem o perfil, a tela que o contrato não tem
    // apareceria e sairia em seguida.
    if (operation.isLoading) return <CarregandoTela titulo={titulo} />;
    // O cliente arquivado ou "Sem portal" (pergunta 69): a pessoa vê só a
    // tela do portal desligado, com Sair.
    if (operation.profile?.portalDesligado) return <PortalDesligadoPage />;
    // Uma tela que o modelo de operação do cliente não tem (Eventos no
    // Mobiliário) volta ao começo do portal, mesmo por link direto: o Início,
    // ou Minhas OS para o contrato sem a armazenagem.
    if (operation.profile?.furnitureEnabled && operation.profile.modules.includes("wms") && path?.startsWith("/portal")) {
      if (path === "/portal/faturas" && operation.profile.modules.includes("financeiro")) return <>{children}</>;
      if (!["/portal/estoque", "/portal/obras", "/portal/servicos-estoque"].includes(path)) return <Redirect to="/portal/estoque" />;
    }
    const allowed = portalModulesFor(operation.profile);
    const portalModule = path ? portalModuleForPath(path) : null;
    if (allowed && portalModule && !allowed.includes(portalModule)) {
      return <Redirect to={inicioDoPortal(operation.profile)} />;
    }
  }
  return (
    <>
      {path === "/pedidos" && canDecideRequests(user?.publicMetadata.role) ? <LeituraDaFilaDeAprovacao /> : null}
      {children}
    </>
  );
}

type ProtectedRouteConfig = {
  path: string;
  component: React.ComponentType<any>;
  appRoles: AppRole[];
  profileRoles: ProfileRole[];
  layout: (typeof LAYOUT_DA_ROTA)[LayoutDaRota];
};

/** "app" é o shell do WMS. Configuração e cada módulo novo têm o deles. */
const LAYOUT_DA_ROTA = {
  app: AppLayout,
  settings: SettingsLayout,
  comercial: ComercialLayout,
  operacao: OperacaoLayout,
  campo: CampoLayout,
  tv: TvLayout,
  financeiro: FinanceiroLayout,
  rh: RhLayout,
} as const;

function protectedRoute(
  path: string,
  component: React.ComponentType<any>,
): ProtectedRouteConfig {
  return {
    path,
    component,
    appRoles: getRouteAppRoles(path),
    profileRoles: getRouteProfileRoles(path),
    layout: LAYOUT_DA_ROTA[layoutDaRota(path)],
  };
}

function TelaDeEstoqueDoPortal() {
  const { profile } = useOperationProfile();
  return profile?.furnitureEnabled ? <ClienteMobiliario section="estoque" /> : <ClienteEstoque />;
}

function TelaDeFaturasDoPortal() {
  const { profile } = useOperationProfile();
  return profile?.furnitureEnabled ? <ClienteMobiliario section="faturas" /> : <ClienteFaturas />;
}

type FurnitureTab = "inventory" | "receiving" | "shipments" | "services" | "administration";
function warehouseScreen(Legacy: React.ComponentType, tab: FurnitureTab) {
  return function WarehouseScreenForCustomer() {
    const { active, isLoading } = useActiveCustomer();
    if (isLoading) return <CarregandoTela />;
    return active.profile.furnitureEnabled ? <FurnitureOperations initialTab={tab} /> : <Legacy />;
  };
}
const EstoqueDoClienteAtivo = warehouseScreen(Estoque, "inventory");
const RecebimentoDoClienteAtivo = warehouseScreen(Receber, "receiving");
const PedidosDoClienteAtivo = warehouseScreen(Pedidos, "shipments");
const DevolucoesDoClienteAtivo = warehouseScreen(WmsReturnsPage, "services");
const EstoquesEAcessos = () => <FurnitureOperations initialTab="administration" />;

function WmsModuleScreen({ module }: { module: WarehouseOpsModuleKey }) {
  // Remonta quando o módulo muda: o estado da bancada não vaza entre filas.
  return <WarehouseOps key={module} initialModule={module} />;
}

// A fila de pedidos saiu da bancada: é o item "Pedidos" do menu.
const WmsOrdersRedirect = () => <Redirect to="/pedidos" />;
// Saldos virou a lista de Itens do Estoque (com a ficha de cada item).
const WmsStockRedirect = () => <Redirect to="/estoque" />;
// Guarda (putaway) é o grupo "Para guardar" do Receber.
const WmsPutawayRedirect = () => <Redirect to="/wms/receber" />;

const WmsReceiveRedirect = () => <Redirect to="/wms/receber" />;
const WmsCountRedirect = () => <Redirect to="/wms/contagem" />;

// Qualidade (falta, avaria, retenção) continua viva por URL, fora da régua.
// As etapas antigas (putaway, picking, packing, expedição, exceções) viraram
// redirects: a guarda vive no Receber e o pedido inteiro em Pedidos, onde
// "Tratar" abre a tarefa bloqueada.
const WmsQuality = abreATela(() => <WmsModuleScreen module="quality" />, WarehouseOps);
const ClientRequestsRedirect = () => <Redirect to="/portal/recebimentos" />;
const ClientAgentRedirect = () => <Redirect to="/portal/agente" />;
const ClientInvoicesRedirect = () => <Redirect to="/portal/faturas" />;
// Fusões de tela (Catálogo e Faturamento): as rotas antigas redirecionam
// para a aba equivalente, preservando links salvos.
const ProductsRedirect = () => <Redirect to="/catalogo" />;
const SkusRedirect = () => <Redirect to="/catalogo/saldos" />;
// O mapa do armazém mudou para Estoque › Mapa (16/10/2026); os endereços antigos seguem para lá.
const WarehouseMapRedirect = () => <Redirect to="/estoque/mapa" />;
const PriceListRedirect = () => <Redirect to="/faturamento/tabela" />;
// A Administração virou seção da Configuração.
const legacySettingsRedirect = (path: string) => {
  const to = LEGACY_SETTINGS_REDIRECTS[path];
  return () => <Redirect to={to} />;
};

const PROTECTED_ROUTES: ProtectedRouteConfig[] = [
  protectedRoute("/dashboard", Home),
  protectedRoute("/reports", Reports),
  protectedRoute("/solicitacoes", CustomerRequests),
  protectedRoute("/wms/receber", RecebimentoDoClienteAtivo),
  protectedRoute("/wms/pedidos", WmsOrdersRedirect),
  protectedRoute("/pedidos", PedidosDoClienteAtivo),
  // A lista de separação do pedido para imprimir (separação com caixas, parte 1b).
  protectedRoute("/pedidos/lista", PedidosLista),
  // A bancada do pedido: separar com o progresso salvo (separação com caixas, parte 2).
  protectedRoute("/pedidos/separar", PedidosSeparar),
  // O romaneio do pedido separado para imprimir (separação com caixas, parte 4c).
  protectedRoute("/pedidos/romaneio", PedidosRomaneio),
  // A agenda dos Eventos e a ficha da edição só existem com a liberação dos Eventos (partes 7 e 8), como o formulário do portal.
  ...(EVENTOS_LIBERADO ? [protectedRoute("/eventos/edicao", Evento), protectedRoute("/eventos", Eventos)] : []),
  protectedRoute("/wms/contagem", Contagem),
  protectedRoute("/wms/contagem/abertura", WmsInventoryPage),
  protectedRoute("/estoque/contagem/folha", EstoqueContagemFolha),
  protectedRoute("/estoque/contagem/caixas", EstoqueContagemCaixas),
  protectedRoute("/estoque/contagem/rodada", EstoqueContagemRodada),
  protectedRoute("/estoque/contagem/prateleira", EstoqueContagemPrateleira),
  protectedRoute("/wms/recebimento", WmsReceiveRedirect),
  protectedRoute("/wms/inventario", WmsCountRedirect),
  protectedRoute("/wms/qualidade", WmsQuality),
  protectedRoute("/wms/putaway", WmsPutawayRedirect),
  protectedRoute("/wms/picking", WmsOrdersRedirect),
  protectedRoute("/wms/packing", WmsOrdersRedirect),
  protectedRoute("/wms/expedicao", WmsOrdersRedirect),
  protectedRoute("/wms/devolucoes", DevolucoesDoClienteAtivo),
  protectedRoute("/wms/excecoes", WmsOrdersRedirect),
  protectedRoute("/wms", WmsStockRedirect),
  protectedRoute("/estoque/posicoes", WarehousePositionsPage),
  protectedRoute("/estoque/etiquetas", WarehouseLabelsPage),
  // O alerta do item parado (parte 5.4e) só existe onde a memória roda: fora
  // dela a tela diria "Nenhum alerta" sem a rotina que propõe os alertas.
  ...(MEMORIA_LIBERADA ? [protectedRoute("/estoque/alertas", EstoqueAlertas)] : []),
  protectedRoute("/estoque/mapa/mover", EstoqueMapaMover),
  protectedRoute("/estoque/mapa", WarehouseMapPage),
  protectedRoute("/estoque/gerenciar", GerenciarEstoques),
  protectedRoute("/estoque/reposicoes", ReposicoesDeEstoque),
  protectedRoute("/estoque", EstoqueDoClienteAtivo),
  protectedRoute("/estoque/mobiliario", EstoquesEAcessos),
  protectedRoute("/catalogo", Catalog),
  protectedRoute("/catalogo/saldos", Catalog),
  protectedRoute("/catalogo/mapa", WarehouseMapRedirect),
  protectedRoute("/warehouse", WarehouseMapRedirect),
  protectedRoute("/products", ProductsRedirect),
  protectedRoute("/skus", SkusRedirect),
  protectedRoute("/movements", Movements),
  protectedRoute("/orders", Orders),
  protectedRoute("/faturamento/fatura", BillingInvoice),
  protectedRoute("/faturamento", BillingHub),
  protectedRoute("/faturamento/tabela", BillingHub),
  ...(SOMENTE_ARMAZENAGEM ? [protectedRoute("/faturamento/contratos", BillingHub)] : []),
  protectedRoute("/tabela-precos", PriceListRedirect),
  protectedRoute("/agente", AgentePage),
  protectedRoute("/agente/painel", PainelDoAgente),
  protectedRoute("/agente/conhecimento", AgentKnowledge),
  protectedRoute("/suporte", legacySettingsRedirect("/suporte")),
  protectedRoute("/documentos", Documents),
  protectedRoute("/clientes", legacySettingsRedirect("/clientes")),
  protectedRoute("/usuarios", legacySettingsRedirect("/usuarios")),
  protectedRoute("/configuracoes", Settings),
  protectedRoute("/configuracoes/conta", SettingsAccount),
  protectedRoute("/configuracoes/aplicativo", SettingsApp),
  protectedRoute("/configuracoes/pessoas", Users),
  protectedRoute("/configuracoes/clientes", SettingsCustomers),
  protectedRoute("/configuracoes/integracoes", SettingsIntegrations),
  protectedRoute("/configuracoes/cliente", legacySettingsRedirect("/configuracoes/cliente")),
  protectedRoute("/configuracoes/sistema", SettingsSystem),
  protectedRoute("/portal", ClienteInicio),
  protectedRoute("/portal/estoque/saldos", ClienteSaldosPorLocal),
  protectedRoute("/portal/estoque/loja", ClienteSaldoDaLoja),
  protectedRoute("/portal/reposicoes", ClienteReposicoes),
  protectedRoute("/portal/recebimentos-locais", ClienteRecebimentosLocais),
  protectedRoute("/portal/estoque", TelaDeEstoqueDoPortal),
  protectedRoute("/portal/obras", ObrasDoCliente),
  protectedRoute("/portal/servicos-estoque", ServicosDoEstoque),
  ...(EVENTOS_LIBERADO ? [
    protectedRoute("/portal/eventos", ClienteEventos),
    protectedRoute("/portal/eventos/novo", ClienteEventoNovo),
    protectedRoute("/portal/eventos/edicao", ClienteEventoEdicao),
    protectedRoute("/portal/eventos/romaneio", ClienteEventoRomaneio),
  ] : []),
  protectedRoute("/portal/recebimentos", ClienteEnvios),
  protectedRoute("/portal/solicitacoes", ClientRequestsRedirect),
  protectedRoute("/portal/pedidos", ClientePedidos),
  protectedRoute("/portal/faturas/fatura", ClienteFatura),
  protectedRoute("/portal/faturas/relatorio", ClienteRelatorio),
  // As OS do cliente (parte 4.3b): a barreira por módulo do portal pede a Operação no contrato.
  protectedRoute("/portal/servicos", ClienteServicos),
  // O comprovante da OS concluída (parte 4.3d).
  protectedRoute("/portal/servicos/comprovante", ClienteComprovante),
  protectedRoute("/portal/faturas", TelaDeFaturasDoPortal),
  protectedRoute("/portal/documentos", ClienteDocumentos),
  protectedRoute("/portal/agente/operacional", ClientAgentRedirect),
  protectedRoute("/portal/agente", ClienteAssistente),
  // Tela antiga de faturas; /portal/faturas é a dona. Redirect preserva links salvos.
  protectedRoute("/minhas-faturas", ClientInvoicesRedirect),
  // Comercial (docs/plataforma/fase-6-comercial.md): as rotas só existem onde
  // a liberação do Comercial está ligada (lib/comercial/navegacao.ts). Toda
  // rota do Comercial entra neste bloco (comercial/navegacao.test.ts).
  ...soComOperacaoLiberada([
    protectedRoute("/operacao", OperacaoInicio),
    protectedRoute("/operacao/hoje", OperacaoHoje),
    protectedRoute("/operacao/agenda", OperacaoAgenda),
    protectedRoute("/operacao/demandas", OperacaoDemandas),
    protectedRoute("/operacao/demanda", OperacaoDemanda),
    protectedRoute("/operacao/nova-demanda", OperacaoDemandaNova),
    protectedRoute("/operacao/planejar", OperacaoPlanejar),
    protectedRoute("/operacao/os", OperacaoOs),
    protectedRoute("/operacao/os/impressao", OperacaoOsImpressao),
    protectedRoute("/operacao/revisao", OperacaoRevisao),
    protectedRoute("/operacao/relatorios", OperacaoRelatorios),
    protectedRoute("/operacao/colaboradores", OperacaoColaboradores),
    protectedRoute("/operacao/veiculos", OperacaoVeiculos),
    // O app do campo é da Operação (parte 3.8b).
    protectedRoute("/campo", CampoHoje),
    protectedRoute("/campo/os", CampoOs),
    protectedRoute("/campo/concluir", CampoConcluir),
    // A TV da sala é da Operação (parte 3.12b).
    protectedRoute("/tv", TvDaSala),
    // O Agent Dute da Operação (parte 5.5j), só com a liberação dele.
    protectedRoute("/operacao/agente", AgenteDaOperacao),
  ]),
  ...soComComercialLiberado([
    protectedRoute("/comercial", ComercialInicio),
    protectedRoute("/comercial/orcamentos", ComercialOrcamentos),
    protectedRoute("/comercial/orcamento", ComercialOrcamento),
    protectedRoute("/comercial/orcamento/documento", ComercialDocumento),
    protectedRoute("/comercial/aprovar", ComercialAprovar),
    protectedRoute("/comercial/clientes", ComercialClientes),
    protectedRoute("/comercial/contratos", ComercialContratos),
    protectedRoute("/comercial/autorizacoes", ComercialAutorizacoes),
    protectedRoute("/comercial/medicoes", ComercialMedicoes),
    protectedRoute("/comercial/agente", AgenteDoComercial),
  ]),
  // Financeiro da demanda (docs/plataforma/fase-4-financeiro.md): as rotas só
  // existem onde a liberação do Financeiro está ligada (lib/financeiro/navegacao.ts).
  ...soComFinanceiroLiberado([
    protectedRoute("/financeiro", FinanceiroInicio),
    protectedRoute("/financeiro/a-faturar", FinanceiroAFaturar),
    protectedRoute("/financeiro/a-receber", FinanceiroAReceber),
    protectedRoute("/financeiro/vencidos", FinanceiroVencidos),
    protectedRoute("/financeiro/pagos", FinanceiroPagos),
    protectedRoute("/financeiro/faturas", FinanceiroFaturas),
    protectedRoute("/financeiro/nf", FinanceiroNf),
    protectedRoute("/financeiro/contratos", FinanceiroContratos),
    protectedRoute("/financeiro/autorizacoes", FinanceiroAutorizacoes),
    protectedRoute("/financeiro/relatorios", FinanceiroRelatorios),
    protectedRoute("/financeiro/emissoes", FinanceiroEmissoes),
    protectedRoute("/financeiro/agente", AgenteDoFinanceiro),
  ]),
  // RH (docs/plataforma/fase-8-rh.md): as rotas só existem onde a liberação
  // do RH está ligada, depois da parte 8.1b (lib/rh/navegacao.ts).
  ...soComRhLiberado([
    protectedRoute("/rh", RhInicio),
    protectedRoute("/rh/pessoas", RhPessoas),
    protectedRoute("/rh/ficha", RhFicha),
    protectedRoute("/rh/exportacao", RhExportacao),
  ]),
];

export function ProtectedRoute({
  component: Component,
  appRoles,
  profileRoles,
  layout: Layout,
  ...rest
}: ProtectedRouteConfig) {
  const { user, isLoaded } = useAppUser();
  const titulo = nomeDaTela(rest.path);
  // A rota já existe: o layout e a tela começam a baixar junto com a sessão
  // e, no portal, com /api/client/profile. Quem não pode ver a tela não a vê.
  precarregarTela(Layout);
  precarregarTela(Component);
  useEffect(() => {
    fecharAbertura();
  }, []);

  return (
    <Route {...rest}>
      {(params) => (
        <Suspense fallback={<CarregandoTela titulo={titulo} />}>
          {!isLoaded ? (
            <CarregandoTela titulo={titulo} />
          ) : !user ? (
            <Redirect to="/sign-in" />
          ) : (
            <RoleGate appRoles={appRoles} profileRoles={profileRoles} path={rest.path}>
              <Layout>
                <ChunkErrorBoundary titulo={titulo}>
                  <Suspense fallback={<CarregandoTela titulo={titulo} />}>
                    {rest.path === "/portal/eventos" || rest.path.startsWith("/portal/eventos/") ? (
                      <PortalStoreEventBoundary><Component params={params} /></PortalStoreEventBoundary>
                    ) : <Component params={params} />}
                  </Suspense>
                </ChunkErrorBoundary>
              </Layout>
            </RoleGate>
          )}
        </Suspense>
      )}
    </Route>
  );
}

/**
 * Depois de entrar, a equipe guarda no aparelho as telas que pode abrir, para
 * abrirem sem sinal (lib/telas-no-aparelho.ts). Uma vez por versão do app.
 */
function GuardarTelasNoAparelho() {
  const { user, isLoaded } = useAppUser();
  const papel = isLoaded ? user?.publicMetadata.role : undefined;
  useEffect(() => {
    if (!papel) return undefined;
    // Só as rotas deste ambiente: na produção, os módulos pausados ficam de fora.
    const rotas = PROTECTED_ROUTES.filter((route) => rotaDisponivelNaArmazenagem(route.path));
    // A Entrada não tem rota própria: abre em "/" onde a plataforma está liberada.
    const extras = PLATAFORMA_LIBERADA ? [EntradaPage] : [];
    return agendarGuardaDasTelas(papel, telasDoPapel(rotas, papel, extras));
  }, [papel]);
  return null;
}

function AppRoutes() {
  return (
    <AuthProvider>
      <AppThemeProvider>
        <QueryClientProvider client={queryClient}>
          <QueryClientCacheInvalidator />
          <GuardarTelasNoAparelho />
          <RealtimeSyncBridge />
          {/* Cliente ativo da área interna (lib/active-customer.ts). */}
          <ActiveCustomerProvider>
          <TooltipProvider>
            <ChunkErrorBoundary>
              <DocumentTitle />
              <Suspense fallback={<CarregandoTela className="min-h-dvh" />}>
                <Switch>
                  <Route path="/" component={HomeRedirect} />
                  <Route path="/sign-in/*?" component={SignInPage} />
                  <Route path="/convite/*?" component={ConvitePage} />
                  <Route path="/sign-up/*?" component={ConvitePage} />

                  {PROTECTED_ROUTES.filter((route) => rotaDisponivelNaArmazenagem(route.path)).map((route) => (
                    <ProtectedRoute key={route.path} {...route} />
                  ))}

                  <Route component={NotFound} />
                </Switch>
              </Suspense>
            </ChunkErrorBoundary>
            <Toaster />
            {/* A região viva do carregamento: uma só, em toda tela, desde o início. */}
            <Anunciador />
          </TooltipProvider>
          </ActiveCustomerProvider>
        </QueryClientProvider>
      </AppThemeProvider>
    </AuthProvider>
  );
}

function App() {
  return (
    <WouterRouter base={basePath}>
      <AppRoutes />
    </WouterRouter>
  );
}

export default App;
