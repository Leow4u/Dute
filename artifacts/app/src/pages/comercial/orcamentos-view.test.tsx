import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Router } from "wouter";

import { contratoDoDocumento, type ContratoResumo } from "@/lib/comercial/clientes";
import { acoesDepoisDoEnvio } from "@/lib/comercial/depois-do-envio";
import { itemDaFila, type ItemDaFila } from "@/lib/comercial/orcamentos";
import { botaoPeloRotulo, rotuloDoBotao, textosVisiveis, travado } from "@/test/botoes";
import { textosDaTela, textosForaDaLista } from "@/test/textos";
import { violacoesDeAcessibilidade } from "@/test/acessibilidade";

import { FilaView, LinhaDaFila, type ContextoDaFila, type FilaViewProps } from "./orcamentos-view";

const AGORA = new Date("2026-10-21T13:00:00.000Z");

type Registro = Record<string, unknown>;

function linha(origem: string, total: number): Registro {
  return { id: `ln_${origem}_${total}`, origem, total_cents: total };
}

function item(numero: string, demanda: Registro, quote: Registro): ItemDaFila {
  return itemDaFila(
    numero,
    {
      numero,
      customer_code: "ITAU-UNIBANCO",
      customer_name: "Itaú Unibanco",
      contrato_id: "ct-itau",
      canal: "email",
      titulo: null,
      ref_cliente: null,
      solicitante: null,
      recebida_em: "2026-10-20T11:47:00.000Z",
      origem: null,
      destino: null,
      etapa: "em_montagem",
      etapa_desde: "2026-10-20T12:00:00.000Z",
      marcos: [],
      numero_legado: null,
      perda: null,
      ...demanda,
    },
    {
      numero,
      rotulo: numero,
      rv: 0,
      tipo_rv: "proposta",
      status: "rascunho",
      edicao: 1,
      data_base: "2026-10-20",
      tabela: { id: "pt_itau_com", nome: "LPU Itaú v2.0", variante: "Comercial" },
      linhas: [],
      total_cents: 0,
      autor_uid: "u-gui",
      aprovacao: null,
      devolucao: null,
      ...quote,
    },
  )!;
}

const ITENS: ItemDaFila[] = [
  item(
    "10052",
    {
      titulo: "Mudança de 32 estações",
      ref_cliente: "CE9012",
      solicitante: { contato_id: "ct_marina", empresa: "Souza & Lopes" },
      origem: { local_id: "loc_os", complemento: null },
      destino: { local_id: "loc_conc", complemento: null },
    },
    { linhas: [linha("tabela", 1_468_000), linha("alterado", 124_000)], total_cents: 1_592_000 },
  ),
  item(
    "10053",
    {
      customer_code: "GRUPO-SBF",
      customer_name: "Grupo SBF",
      contrato_id: null,
      titulo: "Transferência do escritório de Pinheiros",
      etapa_desde: "2026-10-21T11:15:00.000Z",
    },
    { tabela: { id: "pt_padrao", nome: "Tabela Dutelog 2026", variante: "Comercial" }, linhas: [linha("tabela", 742_000)], total_cents: 742_000 },
  ),
  item(
    "10045",
    {
      titulo: "Mudança do 4º e 5º andares",
      ref_cliente: "CE8977",
      numero_legado: "105-221",
      solicitante: { contato_id: "ct_paula", empresa: "Hass & Megale" },
      origem: { local_id: "loc_conc", complemento: null },
      etapa: "para_aprovar",
      etapa_desde: "2026-10-21T12:20:00.000Z",
      marcos: [
        { etapa: "em_montagem", em: "2026-10-20T21:10:00.000Z", por_uid: "u-gui" },
        { etapa: "para_aprovar", em: "2026-10-21T12:05:00.000Z", por_uid: "u-gui" },
      ],
    },
    {
      rotulo: "10045 – RV02",
      rv: 2,
      tipo_rv: "aditivo",
      status: "para_aprovar",
      data_base: "2026-10-14",
      linhas: [linha("tabela", 300_000), linha("tabela", 248_000), linha("alterado", 82_000), linha("avulso", 26_000), linha("ajuste", -42_000)],
      total_cents: 614_000,
    },
  ),
];

const CONTRATO = contratoDoDocumento("ct-itau", {
  customer_code: "ITAU-UNIBANCO",
  nome: "Contrato Itaú",
  vigente_de: "2025-07-01",
  vigente_ate: "2027-06-30",
  status: "vigente",
}) as ContratoResumo;

const NOMES: Record<string, string> = { "u-gui": "Guilherme", "u-leo": "Leonardo" };

const CONTEXTO: ContextoDaFila = {
  prospects: new Set(["GRUPO-SBF"]),
  contatos: new Map([
    ["ct_marina", { nome: "Marina Teixeira", empresa: "Souza & Lopes" }],
    ["ct_paula", { nome: "Paula Nogueira", empresa: "Hass & Megale" }],
  ]),
  locais: new Map([
    ["loc_os", "CEIC – Torre Olavo Setubal"],
    ["loc_conc", "CEIC – Torre Conceição"],
  ]),
  contratos: new Map([["ct-itau", CONTRATO]]),
  nomeDe: (uid) => (uid ? (NOMES[uid] ?? null) : null),
};

const noop = () => undefined;

function props(overrides: Partial<FilaViewProps> = {}): FilaViewProps {
  return {
    estado: "pronto",
    itens: ITENS,
    visiveis: overrides.itens ?? ITENS,
    ordem: "tempo",
    onOrdem: noop,
    agora: AGORA,
    segmento: "todas",
    onSegmento: noop,
    busca: "",
    onBusca: noop,
    selecionado: ITENS[2],
    onSelecionar: noop,
    fichaAberta: false,
    onVoltar: noop,
    contexto: CONTEXTO,
    onNovo: noop,
    onOrcarExecucao: noop,
    onAbrir: noop,
    envio: { acao: null, ocupado: false, erro: null, onEnviar: noop },
    depois: { acoes: { principal: null, secundarias: [] }, ocupado: false, aviso: null, onAcao: noop },
    ...overrides,
  };
}

function render(overrides: Partial<FilaViewProps> = {}) {
  return renderToStaticMarkup(
    <Router ssrPath="/comercial">
      <FilaView {...props(overrides)} />
    </Router>,
  );
}

function tela(overrides: Partial<FilaViewProps> = {}) {
  return JSDOM.fragment(render(overrides));
}

function ficha(overrides: Partial<FilaViewProps> = {}) {
  return tela(overrides).querySelector("aside")!;
}

function texto(elemento: Node) {
  return elemento.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

function controle(raiz: ParentNode, nome: string) {
  return botaoPeloRotulo(raiz, nome) ?? Array.from(raiz.querySelectorAll("a")).find((link) => texto(link) === nome);
}

describe("carteira de orçamentos", () => {
  it("só mostra os rótulos, dados e ações previstos na carteira", () => {
    expect(textosForaDaLista(render(), [
      "Comercial", "/", "Orçamentos", "21 de out. de 2026", "Orçar execução", "Novo orçamento",
      "Todos", "3", "Em montagem", "2", "Para aprovar", "1", "Mais etapas",
      "Tempo na etapa", "Cliente (A–Z)", "Maior valor", "Cliente / serviço", "Etapa", "Valor",
      "Itaú Unibanco", "Mudança de 32 estações", "10052", "Há 1 dia nesta etapa", "R$ 15.920,00",
      "Grupo SBF", "Prospect", "Transferência do escritório de Pinheiros", "10053", "Nesta etapa desde hoje", "R$ 7.420,00",
      "Mudança do 4º e 5º andares", "10045 – RV02", "10045 – RV02 · nº legado 105-221", "nº legado 105-221",
      "Há 40 min nesta etapa", "R$ 6.140,00", "3 orçamentos", "Valor na lista", "R$ 29.480,00",
      "Aditivo", "Voltar", "Valor do orçamento", "Abrir orçamento", "Ver detalhes e ações", "Prévia do PDF",
      "Data-base", "14/10/2026", "Local", "CEIC – Torre Conceição", "Para", "Paula Nogueira · Hass & Megale",
      "Referência", "CE8977", "Contrato", "Contrato Itaú · até 30/06/2027", "Tabela", "LPU Itaú v2.0 · Comercial",
      "Linhas", "2 linhas", "R$ 5.480,00", "Alterado", "1 linha", "R$ 820,00", "Avulso", "R$ 260,00", "Ajuste", "-R$ 420,00",
      "Histórico", "Montado", "21/10 09:05 · Guilherme · RV02", "Recebido", "20/10 08:47 · e-mail de Paula Nogueira",
      "Aprovado", "Enviado", "pendente",
    ])).toEqual([]);
  });

  it("mostra uma linha por orçamento e reserva os dados complementares à ficha", () => {
    const pagina = tela();
    expect(pagina.querySelector("h1")?.textContent).toBe("Orçamentos");
    expect(controle(pagina.querySelector("header")!, "Novo orçamento")).toBeDefined();
    expect(controle(pagina.querySelector("header")!, "Orçar execução")).toBeDefined();
    const lista = pagina.querySelector('section[aria-label="Orçamentos"]')!;
    expect(lista.querySelector('[aria-label="Buscar orçamento"]')).toBeTruthy();
    expect(lista.querySelector('select[aria-label="Ordenar orçamentos"]')).toBeTruthy();
    const linhas = Array.from(lista.querySelectorAll("button[aria-pressed]"));
    expect(linhas).toHaveLength(3);
    expect(texto(linhas[1])).toContain("Prospect");
    const selecionada = linhas.find((el) => el.getAttribute("aria-pressed") === "true")!;
    for (const valor of ["Itaú Unibanco", "Mudança do 4º e 5º andares", "10045 – RV02", "105-221", "Para aprovar", "40 min", "R$ 6.140,00"]) {
      expect(texto(selecionada)).toContain(valor);
    }
    expect(texto(selecionada)).not.toContain("CE8977");
    const detalhes = pagina.querySelector("aside details")!;
    for (const valor of ["CE8977", "CEIC – Torre Conceição", "Paula Nogueira · Hass & Megale", "Contrato Itaú", "LPU Itaú v2.0", "14/10/2026", "2 linhas", "R$ 5.480,00"]) {
      expect(texto(detalhes)).toContain(valor);
    }
  });

  it("mantém as contagens da carteira quando a lista foi filtrada", () => {
    const pagina = tela({ segmento: "em_montagem", busca: "sbf", visiveis: [ITENS[1]], selecionado: ITENS[1] });
    const etapas = pagina.querySelector('[role="group"][aria-label="Etapa"]')!;
    expect(texto(etapas.querySelector('[aria-pressed="true"]')!)).toBe("Em montagem2");
    expect(texto(etapas)).toContain("Todos3");
    expect(texto(etapas)).toContain("Mais etapas");
    expect(texto(etapas)).not.toContain("A faturar");
    const lista = pagina.querySelector('section[aria-label="Orçamentos"]')!;
    const linhas = lista.querySelectorAll("button[aria-pressed]");
    expect(linhas).toHaveLength(1);
    expect(texto(linhas[0])).toContain("Grupo SBF");
    expect(texto(linhas[0])).not.toContain("Em montagem");
    expect(texto(lista.querySelector("footer")!)).toContain("R$ 7.420,00");
  });

  it("o total distingue valor conhecido, valor zero e ausência de valor", () => {
    const desconhecido = { ...ITENS[0], totalCents: null };
    const zero = { ...ITENS[1], totalCents: 0 };
    function rodape(visiveis: ItemDaFila[]) {
      return texto(tela({ visiveis }).querySelector("footer")!);
    }
    expect(rodape(ITENS)).toContain("Valor na lista R$ 29.480,00");
    expect(rodape([desconhecido, ITENS[2]])).toContain("Valor conhecido R$ 6.140,00");
    expect(rodape([desconhecido])).toContain("Valor na lista —");
    expect(rodape([zero])).toContain("Valor na lista R$ 0,00");
    expect(rodape([{ ...ITENS[0], totalCents: Number.MAX_SAFE_INTEGER }, ITENS[1]])).toContain("Valor na lista Acima do limite");
  });

  it("clique seleciona a linha e duplo clique abre o orçamento", () => {
    const abertos: string[] = [];
    const selecionados: string[] = [];
    const linha = LinhaDaFila({
      item: ITENS[0], ativo: false, agora: AGORA, contexto: CONTEXTO,
      onSelecionar: (numero) => selecionados.push(numero),
      onAbrir: (numero) => abertos.push(numero),
    });
    linha.props.onClick();
    expect(selecionados).toEqual([ITENS[0].numero]);
    expect(abertos).toEqual([]);
    linha.props.onDoubleClick();
    expect(abertos).toEqual([ITENS[0].numero]);
  });

  it("preserva o link do número e a prévia da RV, com a próxima ação antes dos detalhes e do histórico", () => {
    const painel = ficha();
    expect(controle(painel, "10045 – RV02")?.getAttribute("href")).toBe("/comercial/orcamento?numero=10045");
    const detalhes = painel.querySelector("details")!;
    expect(detalhes.hasAttribute("open")).toBe(false);
    expect(controle(detalhes, "Prévia do PDF")?.getAttribute("href")).toBe("/comercial/orcamento/documento?numero=10045&rv=2");
    const principal = controle(painel, "Abrir orçamento")!;
    expect(principal.compareDocumentPosition(detalhes) & 4).toBeTruthy();
    expect(principal.compareDocumentPosition(painel.querySelector("ol")!) & 4).toBeTruthy();
    expect(controle(ficha({ selecionado: ITENS[0] }), "Continuar montagem")?.getAttribute("href")).toBe("/comercial/orcamento?numero=10052");
  });

  it("distingue carteira vazia, etapa vazia e busca sem resultado", () => {
    const vazio = { visiveis: [], selecionado: null };
    expect(tela({ ...vazio, itens: [] }).querySelector('section[aria-label="Orçamentos"] h2')?.textContent).toBe("Nenhum orçamento");
    const etapa = tela({ ...vazio, itens: ITENS.slice(0, 2), segmento: "para_aprovar" });
    expect(etapa.querySelector('section[aria-label="Orçamentos"] h2')?.textContent).toBe("Nenhum orçamento para aprovar");
    expect(controle(etapa, "Ver todos os 2 orçamentos")).toBeDefined();
    const busca = tela({ ...vazio, busca: "zzz" });
    expect(busca.querySelector('section[aria-label="Orçamentos"] h2')?.textContent).toBe("Nenhum resultado para esta busca");
    expect(controle(busca, "Limpar busca")).toBeDefined();
  });

  it("reserva espaço para a leitura e oferece nova tentativa ao falhar, sem exibir zero como contagem", () => {
    const semDados = { itens: [], visiveis: [], selecionado: null };
    const lendo = tela({ ...semDados, estado: "carregando" });
    expect(lendo.querySelector("[data-carregando-na-regiao]")).toBeTruthy();
    expect(texto(lendo)).not.toContain("Carregando");
    const atalho = lendo.querySelector('[aria-label="Etapa"] [aria-pressed="true"]')!;
    expect(texto(atalho)).toBe("Todos");
    expect(atalho.querySelector('[data-esqueleto][data-forma="contagem"]')).toBeTruthy();
    const falha = tela({ ...semDados, estado: "erro" });
    expect(texto(falha)).toContain("Não foi possível carregar os orçamentos.");
    expect(controle(falha, "Tentar de novo")).toBeDefined();
    expect(texto(falha.querySelector('[aria-label="Etapa"] [aria-pressed="true"]')!)).toBe("Todos—");
  });

  it("preserva a lista lida quando a conexão cai e permite tentar novamente", () => {
    const pagina = tela({ leitura: { tentando: false, tentar: noop, falta: "conexao", lidaEm: AGORA.getTime() } });
    expect(pagina.textContent).toContain("lista de ");
    expect(controle(pagina, "Tentar de novo")).toBeDefined();
    expect(pagina.querySelectorAll('section[aria-label="Orçamentos"] button[aria-pressed]')).toHaveLength(3);
  });

  it("a ficha prioriza o envio permitido e informa impedimento ou recusa", () => {
    const aprovado = item("10048", { etapa: "para_enviar" }, { status: "aprovado" });
    const envio = { acao: "send" as const, ocupado: false, erro: null, onEnviar: noop };
    const html = render({ selecionado: aprovado, envio });
    const painel = JSDOM.fragment(html).querySelector("aside")!;
    const visiveis = textosVisiveis(html);
    expect(textosDaTela(html).filter((rotulo) => !visiveis.includes(rotulo))).toEqual(expect.arrayContaining(["Enviando ao cliente…", "Conferir"]));
    expect(controle(painel, "Enviar ao cliente")!.closest("details")).toBeNull();
    expect(controle(painel.querySelector("details")!, "Abrir orçamento")).toBeDefined();
    const enviando = ficha({ selecionado: aprovado, envio: { ...envio, ocupado: true } });
    const durante = botaoPeloRotulo(enviando, "Enviar ao cliente")!;
    expect(durante.getAttribute("data-estado")).toBe("andamento");
    expect(durante.getAttribute("aria-disabled")).toBe("true");
    expect(durante.disabled).toBe(false);
    const erro = "O orçamento 10048 mudou. Abra de novo.";
    const recusado = ficha({ selecionado: aprovado, envio: { ...envio, erro } });
    expect(recusado.querySelector('[role="alert"]')?.textContent).toBe(erro);
  });

  it("mostra o motivo de perda e, no rascunho devolvido, a nota e a autoria", () => {
    const perdida = item("10034", { etapa: "perdida", perda: { motivo: "Preço · fechou com outro fornecedor", em: "2026-10-08T12:20:00.000Z" } }, {});
    expect(texto(ficha({ selecionado: perdida }))).toContain("Preço · fechou com outro fornecedor");
    const devolvido = item("10050", {}, { devolucao: { nota: "Rever o preço da cadeira", por_uid: "u-leo", em: "2026-10-21T12:30:00.000Z" } });
    const painel = ficha({ selecionado: devolvido });
    expect(texto(painel)).toContain("Rever o preço da cadeira");
    expect(texto(painel.querySelector("ol")!)).toContain("21/10 09:30 · Leonardo");
  });
});

describe("ações da ficha por etapa", () => {
  function depois(it: ItemDaFila, extra: Partial<FilaViewProps["depois"]> = {}): FilaViewProps["depois"] {
    return { acoes: acoesDepoisDoEnvio(it, { role: "comercial", uid: "u-gui" }), ocupado: false, aviso: null, onAcao: noop, ...extra };
  }

  it.each([
    ["aguardando_cliente", "proposta", "Fechado", ["Revisar", "Perdido"]],
    ["aguardando_cliente", "execucao", "Validado", ["Revisar"]],
    ["aguardando_cliente", "aditivo", "Validado", ["Recusar aditivo", "Revisar"]],
    ["para_planejar", "proposta", "Registrar execução", ["Aditivo", "Perdido"]],
    ["execucao_a_orcar", "proposta", "Orçar execução", ["Validado"]],
    ["perdida", "proposta", "Reabrir", []],
    ["a_faturar", "proposta", "Abrir orçamento", []],
  ] as const)("%s com %s apresenta %s e as alternativas permitidas", (etapa, tipo_rv, principal, secundarias) => {
    const it = item("10041", { etapa }, { status: "enviado", tipo_rv });
    const painel = ficha({ selecionado: it, depois: depois(it) });
    expect(controle(painel, principal)!.closest("details")).toBeNull();
    const detalhes = painel.querySelector("details")!;
    expect(Array.from(detalhes.querySelectorAll("button"), rotuloDoBotao).sort()).toEqual([...secundarias].sort());
    if (principal !== "Abrir orçamento") expect(controle(detalhes, "Abrir orçamento")).toBeDefined();
    expect(controle(detalhes, "PDF")?.getAttribute("href")).toBe("/comercial/orcamento/documento?numero=10041&rv=0");
  });

  it.each(["em_montagem", "execucao_a_orcar"])("revisão em %s prioriza continuar a montagem", (etapa) => {
    const it = item("10048", { etapa }, {
      rv: 1, tipo_rv: etapa === "em_montagem" ? "proposta" : "execucao",
      revisao_de: { rv: 0, edicao: 3, motivo: etapa === "em_montagem" ? "correcao" : "execucao" },
    });
    const painel = ficha({ selecionado: it, depois: depois(it) });
    expect(controle(painel, "Continuar montagem")!.closest("details")).toBeNull();
    const detalhes = painel.querySelector("details")!;
    expect(controle(detalhes, "Descartar RV")).toBeDefined();
    expect(controle(detalhes, "Perdido")).toBeDefined();
  });

  it("trava as ações durante a operação e exibe a recusa", () => {
    const it = item("10044", { etapa: "para_planejar" }, { status: "enviado" });
    const aviso = "A demanda 10044 mudou. O orçamento foi recarregado.";
    const painel = ficha({ selecionado: it, depois: depois(it, { ocupado: true, aviso }) });
    for (const acao of ["Registrar execução", "Aditivo", "Perdido"]) {
      expect(travado(controle(painel, acao)!)).toBe(true);
    }
    expect(painel.querySelector('[role="alert"]')?.textContent).toBe(aviso);
  });

  it("uma execução direta ainda sem orçamento permite orçar e não oferece documento ou valor fictício", async () => {
    const it = itemDaFila("10301", {
      numero: "10301", customer_code: "ITAU-UNIBANCO", customer_name: "Itaú Unibanco",
      entrada: "direta", aberta_pela: "operacao", canal: "telefone", titulo: "Retirada de mobiliário",
      etapa: "execucao_a_orcar", etapa_desde: "2026-10-21T10:00:00.000Z", executado_de: "2026-10-20",
      marcos: [{ etapa: "execucao_a_orcar", em: "2026-10-21T10:00:00.000Z", por_uid: "u-coord" }],
    }, null)!;
    const html = render({ itens: [it], selecionado: it, depois: depois(it) });
    const painel = JSDOM.fragment(html).querySelector("aside")!;
    expect(texto(painel)).toContain("Sem orçamento");
    expect(texto(painel)).not.toContain("Valor do orçamento");
    expect(texto(painel)).not.toContain("Linhas");
    expect(controle(painel, "Orçar execução")!.closest("details")).toBeNull();
    expect(painel.querySelector("a")).toBeNull();
    expect(await violacoesDeAcessibilidade(html)).toEqual([]);
  });
});
