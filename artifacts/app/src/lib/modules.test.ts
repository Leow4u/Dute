import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  ALL_ROLES,
  getActiveModule,
  getHomePathForProfile,
  getMobileNavigation,
  getNavigationForProfileRole,
  getRouteAppRoles,
  getRouteProfileRoles,
  hasRouteRoles,
  inicioDoPortal,
  INTERNAL_ROLES,
  isAccountPath,
  MOBILE_BAR_SLOTS_DO_MODULO,
  portalModuleForPath,
  type ProfileRole,
} from "./modules";
import { portalModulesFor, resolveOperationProfile } from "./operations";
import { ROTA_MINHAS_OS } from "./portal/navegacao";

// Caminhos de PROTECTED_ROUTES, lidos do App.tsx (importar o App puxaria o
// Firebase para o teste).
const PROTECTED_PATHS = Array.from(
  readFileSync(new URL("../App.tsx", import.meta.url), "utf8").matchAll(
    /protectedRoute\(\s*"([^"]+)"/g,
  ),
  ([, path]) => path,
);

// Quem acessa cada rota, fixado em 29/09/2026 antes de enxugar o menu. As
// permissões por rota são derivadas das entradas do menu; mexer na régua não
// pode mudar quem entra em cada tela.
const ROUTE_ACCESS: Array<[string, ProfileRole[]]> = [
  ["/dashboard", ["owner", "admin", "interno", "financeiro", "suporte"]],
  ["/reports", ["owner", "admin", "interno", "financeiro", "suporte"]],
  ["/solicitacoes", ["owner", "admin", "interno", "suporte"]],
  ["/wms/receber", ["owner", "admin", "interno", "wms", "suporte"]],
  ["/wms/pedidos", ["owner", "admin", "interno", "wms", "suporte"]],
  // A Contagem é de quem opera o armazém: o servidor nem lê a sessão de
  // abertura para o suporte (requireWarehouseWrite).
  ["/wms/contagem", ["owner", "admin", "interno", "wms"]],
  ["/wms/recebimento", ["owner", "admin", "interno", "wms", "suporte"]],
  ["/wms/inventario", ["owner", "admin", "interno", "wms", "suporte"]],
  ["/wms/qualidade", ["owner", "admin", "interno", "wms", "suporte"]],
  ["/wms/putaway", ["owner", "admin", "interno", "wms", "suporte"]],
  ["/wms/picking", ["owner", "admin", "interno", "wms", "suporte"]],
  ["/wms/packing", ["owner", "admin", "interno", "wms", "suporte"]],
  ["/wms/expedicao", ["owner", "admin", "interno", "wms", "suporte"]],
  ["/wms/devolucoes", ["owner", "admin", "interno", "wms", "suporte"]],
  ["/wms/excecoes", ["owner", "admin", "interno", "wms", "suporte"]],
  ["/wms", ["owner", "admin", "interno", "wms", "suporte"]],
  ["/catalogo", ["owner", "admin", "interno", "suporte"]],
  ["/catalogo/saldos", ["owner", "admin", "interno", "wms", "suporte"]],
  ["/catalogo/mapa", ["owner", "admin", "interno", "wms", "suporte"]],
  ["/warehouse", ["owner", "admin", "interno", "wms", "suporte"]],
  ["/products", ["owner", "admin", "interno", "wms", "suporte"]],
  ["/skus", ["owner", "admin", "interno", "wms", "suporte"]],
  ["/estoque", ["owner", "admin", "interno", "wms", "suporte"]],
  ["/estoque/gerenciar", ["owner", "admin"]],
  ["/estoque/etiquetas", ["owner", "admin", "interno", "wms", "suporte"]],
  // A folha de contagem e o relatório "Caixas × saldo", só leitura: os mesmos papéis da Contagem.
  ["/estoque/contagem/folha", ["owner", "admin", "interno", "wms", "suporte"]],
  ["/estoque/contagem/caixas", ["owner", "admin", "interno", "wms", "suporte"]],
  // A recontagem caixa a caixa: os mesmos papéis da Contagem; quem grava é a callable (o suporte só consulta).
  ["/estoque/contagem/rodada", ["owner", "admin", "interno", "wms", "suporte"]],
  ["/estoque/contagem/prateleira", ["owner", "admin", "interno", "wms", "suporte"]],
  // A tela da abertura e da cíclica (as abas), com os papéis da Contagem: a entrada manda para cá (18/11/2026).
  ["/wms/contagem/abertura", ["owner", "admin", "interno", "wms"]],
  ["/estoque/mobiliario", ["owner", "admin", "interno", "wms", "suporte"]],
  // O alerta do item parado: só a coordenação decide (parte 5.4e).
  ["/estoque/alertas", ["owner", "admin", "interno"]],
  ["/estoque/mapa", ["owner", "admin", "interno", "wms", "suporte"]],
  // Mover caixa, aberto pelo Mapa: só quem opera o armazém (as duas callables pedem o papel de escrita).
  ["/estoque/mapa/mover", ["owner", "admin", "interno", "wms"]],
  ["/estoque/posicoes", ["owner", "admin", "interno", "wms", "suporte"]],
  ["/movements", ["owner", "admin", "interno", "suporte"]],
  ["/pedidos", ["owner", "admin", "interno", "wms", "suporte"]],
  // A lista de separação para imprimir: os mesmos papéis de Pedidos.
  ["/pedidos/lista", ["owner", "admin", "interno", "wms", "suporte"]],
  // A bancada do pedido: os mesmos papéis de Pedidos (o suporte só consulta).
  ["/pedidos/separar", ["owner", "admin", "interno", "wms", "suporte"]],
  // O romaneio para imprimir: os mesmos papéis de Pedidos.
  ["/pedidos/romaneio", ["owner", "admin", "interno", "wms", "suporte"]],
  // A agenda dos Eventos (parte 7), só com a liberação: os papéis do WMS; o Confirmar é só da coordenação.
  ["/eventos", ["owner", "admin", "interno", "wms", "suporte"]],
  // A ficha da edição (parte 8), aberta pela agenda e por Pedidos: os papéis do WMS; o suporte só lê.
  ["/eventos/edicao", ["owner", "admin", "interno", "wms", "suporte"]],
  ["/orders", ["owner", "admin", "interno", "suporte"]],
  ["/faturamento", ["owner", "admin", "financeiro"]],
  ["/faturamento/tabela", ["owner", "admin", "financeiro"]],
  ["/faturamento/contratos", ["owner", "admin"]],
  ["/faturamento/fatura", ["owner", "admin", "financeiro"]],
  ["/tabela-precos", ["owner", "admin", "financeiro"]],
  // A conversa com o agente é de toda a equipe; o painel e o conhecimento são
  // da coordenação, como a memória e a base do agente nas regras.
  ["/agente", ["owner", "admin", "interno", "wms", "financeiro", "suporte"]],
  ["/agente/painel", ["owner", "admin", "interno", "suporte"]],
  ["/agente/conhecimento", ["owner", "admin", "interno", "suporte"]],
  ["/suporte", ["owner", "admin", "suporte"]],
  ["/documentos", ["owner", "admin", "interno", "wms", "financeiro", "suporte"]],
  ["/clientes", ["owner", "admin"]],
  ["/usuarios", ["owner", "admin"]],
  // Telas da conta valem para os 11 papéis da plataforma (Fase 2).
  ["/configuracoes", ["owner", "admin", "interno", "wms", "campo", "comercial", "financeiro", "rh", "suporte", "painel", "cliente"]],
  ["/configuracoes/conta", ["owner", "admin", "interno", "wms", "campo", "comercial", "financeiro", "rh", "suporte", "painel", "cliente"]],
  ["/configuracoes/aplicativo", ["owner", "admin", "interno", "wms", "campo", "comercial", "financeiro", "rh", "suporte", "painel", "cliente"]],
  ["/configuracoes/pessoas", ["owner", "admin"]],
  ["/configuracoes/clientes", ["owner", "admin"]],
  ["/configuracoes/integracoes", ALL_ROLES.filter((role) => role !== "cliente")],
  ["/configuracoes/cliente", ["owner", "admin"]],
  ["/configuracoes/sistema", ["owner", "admin", "suporte"]],
  ["/portal", ["cliente"]],
  ["/portal/estoque", ["cliente"]],
  ["/portal/estoque/saldos", ["cliente"]],
  ["/portal/estoque/loja", ["cliente"]],
  ["/portal/recebimentos-locais", ["cliente"]],
  ["/portal/reposicoes", ["cliente"]],
  ["/estoque/reposicoes", ["owner", "admin", "interno", "wms", "suporte"]],
  ["/portal/obras", ["cliente"]],
  ["/portal/servicos-estoque", ["cliente"]],
  ["/portal/eventos", ["cliente"]],
  ["/portal/eventos/novo", ["cliente"]],
  ["/portal/eventos/edicao", ["cliente"]],
  ["/portal/eventos/romaneio", ["cliente"]],
  ["/portal/recebimentos", ["cliente"]],
  ["/portal/solicitacoes", ["cliente"]],
  ["/portal/pedidos", ["cliente"]],
  ["/portal/faturas", ["cliente"]],
  ["/portal/faturas/fatura", ["cliente"]],
  ["/portal/faturas/relatorio", ["cliente"]],
  ["/portal/documentos", ["cliente"]],
  ["/portal/agente", ["cliente"]],
  ["/portal/agente/operacional", ["cliente"]],
  ["/minhas-faturas", ["cliente"]],
  // Comercial: rotas registradas só com a liberação (lib/comercial/navegacao.ts).
  // Parte 2.5: /comercial é o Início; a fila (parte 11) é /comercial/orcamentos.
  ["/comercial", ["owner", "admin", "comercial"]],
  ["/comercial/orcamentos", ["owner", "admin", "comercial"]],
  // A montagem do orçamento abre pela fila.
  ["/comercial/orcamento", ["owner", "admin", "comercial"]],
  // Parte 12a: o documento A4 do orçamento; a aprovação é só do owner.
  ["/comercial/orcamento/documento", ["owner", "admin", "comercial"]],
  ["/comercial/aprovar", ["owner"]],
  ["/comercial/clientes", ["owner", "admin", "comercial"]],
  ["/comercial/contratos", ["owner", "admin", "comercial"]],
  ["/comercial/autorizacoes", ["owner", "admin", "comercial"]],
  ["/comercial/medicoes", ["owner", "admin", "comercial"]],
  // O Agent Dute de cada módulo (parte 5.5j): quem abre o módulo.
  ["/comercial/agente", ["owner", "admin", "comercial"]],
  // Operação, parte 1: cadastro, só com a liberação (lib/operacao/navegacao.ts).
  ["/operacao", ["owner", "admin", "interno"]],
  ["/operacao/hoje", ["owner", "admin", "interno"]],
  ["/operacao/agenda", ["owner", "admin", "interno"]],
  ["/operacao/demandas", ["owner", "admin", "interno"]],
  ["/operacao/demanda", ["owner", "admin", "interno"]],
  ["/operacao/nova-demanda", ["owner", "admin", "interno"]],
  ["/operacao/planejar", ["owner", "admin", "interno"]],
  ["/operacao/os", ["owner", "admin", "interno"]],
  ["/operacao/os/impressao", ["owner", "admin", "interno"]],
  ["/operacao/revisao", ["owner", "admin", "interno"]],
  ["/operacao/relatorios", ["owner", "admin", "interno"]],
  ["/campo", ["campo", "owner", "admin"]],
  ["/campo/os", ["campo", "owner", "admin"]],
  ["/campo/concluir", ["campo", "owner", "admin"]],
  // A TV da sala (parte 3.12b): o painel e quem coordena.
  ["/tv", ["painel", "owner", "admin", "interno"]],
  ["/operacao/colaboradores", ["owner", "admin", "interno"]],
  ["/operacao/veiculos", ["owner", "admin", "interno"]],
  ["/operacao/agente", ["owner", "admin", "interno"]],
  // Financeiro da demanda (parte 4.1b): só com a liberação (lib/financeiro/navegacao.ts).
  ["/financeiro", ["owner", "admin", "financeiro"]],
  ["/financeiro/a-faturar", ["owner", "admin", "financeiro"]],
  // A cobrança (parte 4.2b).
  ["/financeiro/a-receber", ["owner", "admin", "financeiro"]],
  ["/financeiro/vencidos", ["owner", "admin", "financeiro"]],
  ["/financeiro/pagos", ["owner", "admin", "financeiro"]],
  ["/financeiro/faturas", ["owner", "admin", "financeiro"]],
  ["/financeiro/contratos", ["owner", "admin", "financeiro"]],
  ["/financeiro/autorizacoes", ["owner", "admin", "financeiro"]],
  ["/financeiro/relatorios", ["owner", "admin", "financeiro"]],
  // As emissões da NFS-e pela Omie (parte 7.4f): só onde a Omie está liberada.
  ["/financeiro/emissoes", ["owner", "admin", "financeiro"]],
  ["/financeiro/agente", ["owner", "admin", "financeiro"]],
  // A via comercial da NF (parte 4.2d).
  ["/financeiro/nf", ["owner", "admin", "financeiro"]],
  // As OS do cliente no portal (parte 4.3b).
  ["/portal/servicos", ["cliente"]],
  // O comprovante da OS concluída (parte 4.3d).
  ["/portal/servicos/comprovante", ["cliente"]],
  // O RH (parte 8.2c): owner e admin leem, o rh grava.
  ["/rh", ["owner", "admin", "rh"]],
  ["/rh/pessoas", ["owner", "admin", "rh"]],
  ["/rh/ficha", ["owner", "admin", "rh"]],
  ["/rh/exportacao", ["owner", "admin", "rh"]],
];

// Menu com o Comercial desligado, como na produção (o liberado: comercial/navegacao.test.ts).
function menu(role: ProfileRole) {
  return getNavigationForProfileRole(role, null, false).map((module) => ({
    label: module.label,
    routes: module.routes.map((route) => route.label),
  }));
}

describe("permissões por rota", () => {
  it("mostra operações locais somente para um estoque do portal com depósito habilitado", () => {
    const items = (enabled: boolean) => getNavigationForProfileRole("cliente", null, false, false, false, enabled)
      .filter(module => module.localDepot).map(module => module.href);
    expect(items(false)).toEqual([]);
    expect(items(true)).toEqual(["/portal/recebimentos-locais", "/portal/reposicoes", "/portal/estoque/saldos"]);
    for (const path of [...items(true), "/portal/estoque/loja"]) expect(portalModuleForPath(path!)).toBe("inventory");
  });

  it.each(ROUTE_ACCESS)("%s mantém os mesmos papéis", (path, roles) => {
    expect([...getRouteProfileRoles(path)].sort()).toEqual([...roles].sort());
  });

  // Rota sem entrada própria cai no padrão interno: o cliente volta para "/"
  // e o interno abre a tela do portal (/portal/faturas/relatorio, 20/10/2026).
  it("toda rota protegida do App tem papéis próprios e fixados aqui", () => {
    expect(PROTECTED_PATHS).toContain("/portal/faturas/relatorio");
    const fixed = new Set(ROUTE_ACCESS.map(([path]) => path));
    expect(PROTECTED_PATHS.filter((path) => !hasRouteRoles(path))).toEqual([]);
    expect(PROTECTED_PATHS.filter((path) => !fixed.has(path))).toEqual([]);
  });

  // Como as rotas do formulário do portal (parte 4): fora da liberação, a agenda não existe. A parte 12 tira a condição.
  it("a agenda dos Eventos só entra nas rotas do App com a liberação (eventos, parte 7)", () => {
    const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
    expect(app).toMatch(/\.\.\.\(EVENTOS_LIBERADO \? \[[^\]]*protectedRoute\("\/eventos", Eventos\)[^\]]*\] : \[\]\)/);
    expect(app.match(/protectedRoute\("\/eventos"/g)).toHaveLength(1);
    // A ficha da edição (parte 8) vem antes da agenda, sob a mesma liberação.
    expect(app).toMatch(/\.\.\.\(EVENTOS_LIBERADO \? \[protectedRoute\("\/eventos\/edicao", Evento\), protectedRoute\("\/eventos", Eventos\)\] : \[\]\)/);
  });

  // O painel e o conhecimento leem a memória e a base do agente direto do
  // Firestore: quem abre a tela é quem as regras deixam ler, nem mais nem menos.
  it.each<[string, string[]]>([
    ["/agente/painel", ["ai_agent_memory", "ai_agent_knowledge"]],
    ["/agente/conhecimento", ["ai_agent_knowledge", "ai_agent_knowledge_files"]],
  ])("%s abre para quem as regras deixam ler o que a tela mostra", (path, colecoes) => {
    const regras = readFileSync(new URL("../../../../firestore.rules", import.meta.url), "utf8");
    for (const colecao of colecoes) {
      const leitura = regras.match(new RegExp(`match /${colecao}/\\{[^}]+\\} \\{\\s*allow read: if hasAnyRole\\(\\[([^\\]]*)\\]\\);`));
      expect(leitura, colecao).not.toBeNull();
      const papeis = [...leitura![1].matchAll(/'([^']+)'/g)].map(([, papel]) => papel);
      expect([...getRouteProfileRoles(path)].sort(), colecao).toEqual(papeis.sort());
    }
  });

  it.each(ROUTE_ACCESS.filter(([, roles]) => roles.join() === "cliente"))(
    "%s abre para o cliente no portal",
    (path) => {
      expect(getRouteAppRoles(path)).toEqual(["cliente"]);
    },
  );
});

describe("menu interno", () => {
  it.each<ProfileRole>(["owner", "admin"])(
    "%s vê os destinos principais, sem grupo Mais (Administração vive na Configuração)",
    (role) => {
      expect(menu(role)).toEqual([
        { label: "Início", routes: ["Início"] },
        { label: "Agent Dute", routes: ["Agent Dute"] },
        { label: "Pedidos", routes: ["Pedidos"] },
        { label: "Estoque", routes: ["Itens", "Gerenciar estoques", "Receber", "Reposições", "Contagem", "Mapa", "Posições"] },
        { label: "Faturamento", routes: ["Faturamento"] },
        { label: "Relatórios", routes: ["Relatórios"] },
        { label: "Documentos", routes: ["Documentos"] },
      ]);
    },
  );

  it("operador WMS vê o Agent Dute, a bancada e os documentos", () => {
    expect(menu("wms")).toEqual([
      { label: "Agent Dute", routes: ["Agent Dute"] },
      { label: "Pedidos", routes: ["Pedidos"] },
      { label: "Estoque", routes: ["Itens", "Receber", "Reposições", "Contagem", "Mapa", "Posições"] },
      { label: "Documentos", routes: ["Documentos"] },
    ]);
  });

  it("financeiro não vê operação física", () => {
    expect(menu("financeiro").map((module) => module.label)).toEqual([
      "Início",
      "Agent Dute",
      "Faturamento",
      "Relatórios",
      "Documentos",
    ]);
  });

  it("Eventos entra no menu do WMS entre Estoque e Faturamento só com a liberação (eventos, parte 7)", () => {
    const com = getNavigationForProfileRole("admin", null, false, false, true).map((module) => module.label);
    expect(com.slice(com.indexOf("Estoque"), com.indexOf("Estoque") + 3)).toEqual(["Estoque", "Eventos", "Faturamento"]);
    expect(getNavigationForProfileRole("admin", null, false, false, false).map((module) => module.label)).not.toContain("Eventos");
    expect(getNavigationForProfileRole("wms", null, false, false, true).map((module) => module.label)).toContain("Eventos");
    // O grupo ativo, com a liberação: sem ela, a agenda não está no menu e /eventos acenderia o Início.
    expect(getActiveModule(getNavigationForProfileRole("admin", null, false, false, true), "/eventos").label).toBe("Eventos");
    // A ficha da edição (parte 8) acende Eventos também.
    expect(getActiveModule(getNavigationForProfileRole("admin", null, false, false, true), "/eventos/edicao").label).toBe("Eventos");
    // O financeiro e o cliente não têm a agenda; todo link do menu com a liberação abre uma rota permitida.
    expect(getNavigationForProfileRole("financeiro", null, false, false, true).map((module) => module.label)).not.toContain("Eventos");
    expect(getNavigationForProfileRole("cliente", null, false, false, true).map((module) => module.href)).not.toContain("/eventos");
    for (const role of INTERNAL_ROLES) {
      for (const module of getNavigationForProfileRole(role, null, false, false, true)) {
        for (const route of module.routes) expect(getRouteProfileRoles(route.href!), `${role} ${route.href}`).toContain(role);
      }
    }
  });

  it.each<ProfileRole>(INTERNAL_ROLES)(
    "todo link do menu de %s abre uma rota permitida para ele",
    (role) => {
      for (const module of getNavigationForProfileRole(role)) {
        for (const route of module.routes) {
          expect(getRouteProfileRoles(route.href!)).toContain(role);
        }
      }
    },
  );
});

describe("grupo ativo", () => {
  const modules = getNavigationForProfileRole("admin");
  const activeLabel = (path: string) => getActiveModule(modules, path).label;

  it.each([
    ["/dashboard", "Início"],
    ["/solicitacoes", "Pedidos"],
    ["/wms/pedidos", "Pedidos"],
    ["/pedidos", "Pedidos"],
    ["/pedidos/lista", "Pedidos"],
    ["/pedidos/separar", "Pedidos"],
    ["/pedidos/romaneio", "Pedidos"],
    ["/orders", "Pedidos"],
    ["/wms", "Estoque"],
    ["/estoque", "Estoque"],
    ["/movements", "Estoque"],
    ["/wms/receber", "Estoque"],
    ["/wms/contagem", "Estoque"],
    ["/wms/contagem/abertura", "Estoque"],
    ["/estoque/etiquetas", "Estoque"],
    ["/estoque/contagem/folha", "Estoque"],
    ["/estoque/contagem/caixas", "Estoque"],
    ["/estoque/contagem/rodada", "Estoque"],
    ["/estoque/contagem/prateleira", "Estoque"],
    ["/estoque/alertas", "Estoque"],
    ["/estoque/mapa", "Estoque"],
    ["/estoque/mapa/mover", "Estoque"],
    ["/catalogo/mapa", "Estoque"],
    ["/wms/qualidade", "Estoque"],
    ["/catalogo/saldos", "Estoque"],
    ["/faturamento/tabela", "Faturamento"],
    ["/faturamento/fatura", "Faturamento"],
    ["/reports", "Relatórios"],
    ["/agente", "Agent Dute"],
    ["/agente/painel", "Agent Dute"],
  ])("%s destaca %s", (path, label) => {
    expect(activeLabel(path)).toBe(label);
  });
});

describe("telas da conta", () => {
  it("/configuracoes não acende nenhum item do menu", () => {
    expect(isAccountPath("/configuracoes")).toBe(true);
    expect(isAccountPath("/configuracoes/pessoas")).toBe(true);
    expect(isAccountPath("/configuracoesx")).toBe(false);
    expect(isAccountPath("/dashboard")).toBe(false);
  });
});

describe("tela inicial por perfil", () => {
  it.each<[ProfileRole, string]>([
    ["wms", "/pedidos"],
    ["financeiro", "/faturamento"],
    ["admin", "/dashboard"],
    ["cliente", "/portal"],
  ])("%s abre em %s", (role, path) => {
    expect(getHomePathForProfile(role)).toBe(path);
  });
});

describe("menu do portal da BTG", () => {
  it("Agent Dute vem primeiro e cada tela é um item próprio", () => {
    expect(getNavigationForProfileRole("cliente", null, false, false, true).map((module) => [module.label, module.href])).toEqual([
      ["Agent Dute", "/portal/agente"],
      ["Início", "/portal"],
      ["Estoque", "/portal/estoque"],
      ["Eventos", "/portal/eventos"],
      ["Envios para a Dutelog", "/portal/recebimentos"],
      ["Pedidos", "/portal/pedidos"],
      // As OS do cliente (parte 4.3b): sem perfil carregado nada é escondido; o contrato tira.
      ["Minhas OS", "/portal/servicos"],
      ["Faturas", "/portal/faturas"],
      ["Documentos", "/portal/documentos"],
    ]);
  });
});

describe("menu do portal por modelo de operação", () => {
  const profileFor = (template: string) =>
    resolveOperationProfile({ customer_code: "Cliente X", operation_template: template });
  const labels = (template: string, eventos = true) =>
    getNavigationForProfileRole("cliente", profileFor(template), false, false, eventos).map((module) => module.label);

  it("fora da liberação o menu do cliente não oferece a lista de edições", () => {
    expect(labels("uniformes", false)).toEqual(labels("uniformes", true).filter((label) => label !== "Eventos"));
    expect(labels("uniformes", false)).not.toContain("Eventos");
  });

  it("uniformes é o portal da BTG de hoje, inteiro", () => {
    expect(labels("uniformes")).toEqual([
      "Agent Dute",
      "Início",
      "Estoque",
      "Eventos",
      "Envios para a Dutelog",
      "Pedidos",
      "Faturas",
      "Documentos",
    ]);
  });

  it("mobiliário não tem Eventos", () => {
    expect(labels("mobiliario")).toEqual([
      "Agent Dute",
      "Início",
      "Estoque",
      "Envios para a Dutelog",
      "Pedidos",
      "Faturas",
      "Documentos",
    ]);
  });

  it("insumos não tem portal: uma conta de cliente por engano vê só o Início", () => {
    expect(labels("insumos")).toEqual(["Início"]);
  });

  it("os módulos contratados tiram do menu as telas de fora do contrato (parte 2.7)", () => {
    const comModulos = (modules: string[]) =>
      getNavigationForProfileRole(
        "cliente",
        resolveOperationProfile({ customer_code: "Cliente X", operation_template: "uniformes", modules }),
        false, false, true,
      ).map((module) => module.label);
    // O Início é o do armazém: sem a armazenagem, o menu começa em Minhas OS.
    expect(comModulos(["operacao"])).toEqual(["Minhas OS"]);
    expect(comModulos(["operacao", "financeiro"])).toEqual(["Minhas OS", "Faturas"]);
    expect(comModulos(["wms", "financeiro"])).not.toContain("Minhas OS");
    expect(comModulos(["wms", "operacao"])).not.toContain("Faturas");
    expect(comModulos(["financeiro"])).toEqual(["Faturas"]);
    expect(comModulos(["wms", "financeiro"])).toEqual(labels("uniformes"));
  });

  it("o portal abre no Início com a armazenagem; sem ela, na primeira tela do contrato", () => {
    const perfil = (modules: string[], template = "uniformes") =>
      resolveOperationProfile({ customer_code: "Cliente X", operation_template: template, modules });
    expect(inicioDoPortal(perfil(["wms", "financeiro"]))).toBe("/portal");
    expect(inicioDoPortal(perfil(["wms", "operacao"]))).toBe("/portal");
    expect(inicioDoPortal(perfil(["operacao"]))).toBe(ROTA_MINHAS_OS);
    expect(inicioDoPortal(perfil(["operacao", "financeiro"]))).toBe(ROTA_MINHAS_OS);
    expect(inicioDoPortal(perfil(["financeiro"]))).toBe("/portal/faturas");
    // Modelo sem portal: o Início, a única tela.
    expect(inicioDoPortal(perfil(["operacao"], "insumos"))).toBe("/portal");
    // Sem perfil carregado, o Início de sempre.
    expect(inicioDoPortal(null)).toBe("/portal");
    // A tela de onde o portal começa está sempre no menu do cliente: a guarda das rotas nunca volta para uma tela barrada.
    for (const modules of [["wms"], ["operacao"], ["financeiro"], ["operacao", "financeiro"], ["wms", "operacao", "financeiro"]]) {
      const inicio = inicioDoPortal(perfil(modules));
      expect(portalModulesFor(perfil(modules)), modules.join("+")).toContain(portalModuleForPath(inicio));
    }
  });

  it("sem perfil carregado nada é escondido; o perfil não mexe no menu interno", () => {
    expect(getNavigationForProfileRole("cliente", null, false, false, true).length).toBe(9);
    expect(getNavigationForProfileRole("cliente", undefined, false, false, true).length).toBe(9);
    expect(getNavigationForProfileRole("admin", profileFor("insumos")).map((module) => module.label)).toEqual(
      getNavigationForProfileRole("admin").map((module) => module.label),
    );
  });

  it("cada rota do portal sabe a que módulo pertence", () => {
    expect(portalModuleForPath("/portal")).toBe("home");
    expect(portalModuleForPath("/portal/eventos")).toBe("events");
    expect(portalModuleForPath("/portal/eventos/novo")).toBe("events");
    expect(portalModuleForPath("/portal/eventos/edicao?id=ced_1")).toBe("events");
    expect(portalModuleForPath("/portal/eventos/romaneio?id=ced_1")).toBe("events");
    expect(portalModuleForPath("/portal/faturas/fatura")).toBe("invoices");
    expect(portalModuleForPath("/portal/faturas/relatorio?de=2026-05&ate=2026-10")).toBe("invoices");
    expect(portalModuleForPath("/portal/agente?x=1")).toBe("assistant");
    expect(portalModuleForPath("/portal/servicos?os=10045-01")).toBe("services");
    expect(portalModuleForPath("/portal/servicos/comprovante?os=10045-01")).toBe("services");
    expect(portalModuleForPath("/estoque")).toBeNull();
    expect(portalModuleForPath("/configuracoes/conta")).toBeNull();
  });

  it("barra do celular do mobiliário: sem Eventos em Mais", () => {
    const navigation = getMobileNavigation(getNavigationForProfileRole("cliente", profileFor("mobiliario")));
    expect(navigation.bar.map((module) => module.label)).toEqual(["Início", "Pedidos", "Estoque", "Agent Dute"]);
    expect(
      navigation.more.flatMap(({ module, routes }) => routes.map((route) => `${module.label} · ${route.label}`)),
    ).toEqual([
      "Envios para a Dutelog · Envios para a Dutelog",
      "Faturas · Faturas",
      "Documentos · Documentos",
    ]);
  });
});

describe("barra inferior do celular", () => {
  const bar = (role: ProfileRole, eventos = false) =>
    getMobileNavigation(getNavigationForProfileRole(role, null, false, false, eventos)).bar.map((module) => module.label);
  const more = (role: ProfileRole, eventos = false) =>
    getMobileNavigation(getNavigationForProfileRole(role, null, false, false, eventos)).more.flatMap(({ module, routes }) =>
      routes.map((route) => `${module.label} · ${route.label}`),
    );

  it("coordenação: Início, Pedidos, Estoque e Agent Dute; o resto em Mais", () => {
    expect(bar("owner")).toEqual(["Início", "Pedidos", "Estoque", "Agent Dute"]);
    expect(more("owner")).toEqual([
      "Estoque · Gerenciar estoques",
      "Estoque · Receber",
      "Estoque · Reposições",
      "Estoque · Contagem",
      "Estoque · Mapa",
      "Estoque · Posições",
      "Faturamento · Faturamento",
      "Relatórios · Relatórios",
      "Documentos · Documentos",
    ]);
  });

  it("operador WMS completa a barra com Documentos", () => {
    expect(bar("wms")).toEqual(["Pedidos", "Estoque", "Agent Dute", "Documentos"]);
    expect(more("wms")).toEqual(["Estoque · Receber", "Estoque · Reposições", "Estoque · Contagem", "Estoque · Mapa", "Estoque · Posições"]);
  });

  it("com a liberação, Eventos fica em Mais no celular e a barra do operador não muda (eventos, parte 7)", () => {
    const wms = getMobileNavigation(getNavigationForProfileRole("wms", null, false, false, true));
    expect(wms.bar.map((module) => module.label)).toEqual(["Pedidos", "Estoque", "Agent Dute", "Documentos"]);
    expect(wms.more.flatMap(({ module, routes }) => routes.map((route) => `${module.label} · ${route.label}`))).toEqual(["Estoque · Receber", "Estoque · Reposições", "Estoque · Contagem", "Estoque · Mapa", "Estoque · Posições", "Eventos · Eventos"]);
    expect(getMobileNavigation(getNavigationForProfileRole("owner", null, false, false, true)).bar.map((module) => module.label)).toEqual(["Início", "Pedidos", "Estoque", "Agent Dute"]);
    // No shell v3 da Armazenagem, com três lugares, a barra é a mesma de antes e a agenda também fica em Mais.
    const noShell = getMobileNavigation(getNavigationForProfileRole("wms", null, false, false, true), MOBILE_BAR_SLOTS_DO_MODULO);
    expect(noShell.bar.map((module) => module.label)).toEqual(["Pedidos", "Estoque", "Agent Dute"]);
    expect(noShell.more.map(({ module }) => module.label)).toContain("Eventos");
  });

  it("financeiro completa a barra com Faturamento e Relatórios", () => {
    expect(bar("financeiro")).toEqual(["Início", "Agent Dute", "Faturamento", "Relatórios"]);
    expect(more("financeiro")).toEqual(["Documentos · Documentos"]);
  });

  it("portal da BTG: Início, Pedidos, Estoque e Agent Dute; Eventos, Envios, Faturas e Documentos em Mais", () => {
    expect(bar("cliente", true)).toEqual(["Início", "Pedidos", "Estoque", "Agent Dute"]);
    expect(more("cliente", true)).toEqual([
      "Eventos · Eventos",
      "Envios para a Dutelog · Envios para a Dutelog",
      "Minhas OS · Minhas OS",
      "Faturas · Faturas",
      "Documentos · Documentos",
    ]);
  });
});

describe("papéis da plataforma que o WMS ainda não atende (Fase 2)", () => {
  const NEW_ROLES: ProfileRole[] = ["campo", "comercial", "rh", "painel"];

  // Com o Comercial desligado, como na produção (o liberado: comercial/navegacao.test.ts).
  it.each(NEW_ROLES)("%s não herda nenhum item do menu", (role) => {
    expect(getNavigationForProfileRole(role, null, false)).toEqual([]);
  });

  it.each(NEW_ROLES)("%s abre na Conta, sem laço de redirecionamento", (role) => {
    const home = getHomePathForProfile(role, false);
    expect(home).toBe("/configuracoes/conta");
    expect(getRouteProfileRoles(home)).toContain(role);
  });

  it.each(NEW_ROLES)("%s não entra em rota sem dono nem nas telas da equipe do WMS", (role) => {
    for (const path of ["/rota-que-nao-existe", "/dashboard", "/agente", "/documentos", "/pedidos", "/estoque", "/faturamento", "/portal"]) {
      expect(getRouteProfileRoles(path)).not.toContain(role);
    }
  });

  it("a equipe do WMS continua sendo a mesma", () => {
    expect([...INTERNAL_ROLES].sort()).toEqual(["admin", "financeiro", "interno", "owner", "suporte", "wms"]);
  });
});
