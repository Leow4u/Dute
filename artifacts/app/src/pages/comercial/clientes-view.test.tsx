import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Router } from "wouter";

import {
  cadastroDoDocumento,
  contatoDoDocumento,
  contratoDoDocumento,
  localDoDocumento,
  type CadastroComercial,
  type ContratoResumo,
} from "@/lib/comercial/clientes";
import { LEGACY_CUSTOMER_CODE } from "@/lib/operations";

import { ABA_INICIAL, ClientesView, type ClientesViewProps, type FichaAba } from "./clientes-view";
import { semCamadasEscondidas } from "@/test/botoes";
import { violacoesDeAcessibilidade } from "@/test/acessibilidade";

const CADASTROS = (
  [
    ["BTG_Pactual", { code: LEGACY_CUSTOMER_CODE, name: LEGACY_CUSTOMER_CODE, sku_prefix: "BTG" }],
    [
      "ITAU-UNIBANCO",
      {
        customer_code: "ITAU-UNIBANCO",
        name: "Itaú Unibanco",
        legal_name: "Itaú Unibanco S.A.",
        document: "11222333000181",
        comercial: { cidade: "São Paulo", uf: "SP", responsavel_uid: "u-gui" },
        created_at: new Date(2026, 9, 2),
      },
    ],
    ["BANCO-SAFRA", { customer_code: "BANCO-SAFRA", name: "Banco Safra" }],
    ["GRUPO-SBF", { customer_code: "GRUPO-SBF", name: "Grupo SBF", stage: "prospect", comercial: { cidade: "São Paulo", uf: "SP" } }],
    ["VERTICE", { customer_code: "VERTICE", name: "Vértice Engenharia", stage: "prospect", comercial: { cidade: "Barueri", uf: "SP" } }],
  ] as Array<[string, Record<string, unknown>]>
).map(([id, data]) => cadastroDoDocumento(id, data)!) as CadastroComercial[];

const CONTRATOS = (
  [
    ["ct-itau", { customer_code: "ITAU-UNIBANCO", nome: "Contrato Itaú", vigente_de: "2025-07-01", vigente_ate: "2027-06-30", status: "vigente" }],
    ["ct-itau-2021", { customer_code: "ITAU-UNIBANCO", nome: "RFQ 2021", vigente_de: "2021-07-01", vigente_ate: "2023-06-30", status: "encerrado" }],
    ["ct-btg", { customer_code: LEGACY_CUSTOMER_CODE, nome: "Armazenagem", vigente_de: "2024-07-01", vigente_ate: null, status: "vigente" }],
  ] as Array<[string, Record<string, unknown>]>
).map(([id, data]) => contratoDoDocumento(id, data)!) as ContratoResumo[];

const LOCAIS = [
  localDoDocumento("loc_1", {
    customer_code: "ITAU-UNIBANCO",
    nome: "CEIC – Torre Olavo Setubal",
    sigla: "CEIC-OS",
    endereco: { logradouro: "Pça. Alfredo Egydio de Souza Aranha", numero: "100", bairro: "Jabaquara", cidade: null, uf: null, cep: null },
  })!,
  localDoDocumento("loc_2", { customer_code: "ITAU-UNIBANCO", nome: "Itaú Clube", sigla: null, endereco: null, ativo: false })!,
];

const CONTATOS = [
  contatoDoDocumento("ct_1", { customer_code: "ITAU-UNIBANCO", nome: "Renata Okubo", papel: "gestor_cliente", email: "renata@exemplo.com.br" })!,
  contatoDoDocumento("ct_2", { customer_code: "ITAU-UNIBANCO", nome: "Camila Duarte", papel: "gerenciadora", empresa: "Souza & Lopes", telefone: "11999990000" })!,
];

const noop = () => undefined;

function props(overrides: Partial<ClientesViewProps> = {}): ClientesViewProps {
  return {
    estado: "pronto",
    cadastros: CADASTROS,
    contratos: CONTRATOS,
    hoje: "2026-10-21",
    segmento: "todos",
    onSegmento: noop,
    busca: "",
    onBusca: noop,
    selecionado: CADASTROS.find((cadastro) => cadastro.id === "ITAU-UNIBANCO")!,
    onSelecionar: noop,
    aba: "dados",
    onAba: noop,
    locais: LOCAIS,
    contatos: CONTATOS,
    responsavel: "Guilherme",
    ocupado: false,
    acoes: {
      novoProspect: noop,
      editar: noop,
      marcarCliente: noop,
      novoLocal: noop,
      editarLocal: noop,
      alternarLocal: noop,
      novoContato: noop,
      editarContato: noop,
      alternarContato: noop,
    },
    ...overrides,
  };
}

function render(overrides: Partial<ClientesViewProps> = {}) {
  return renderToStaticMarkup(
    <Router ssrPath="/comercial/clientes">
      <ClientesView {...props(overrides)} />
    </Router>,
  );
}

/** Textos visíveis, na ordem: o que a pessoa lê na tela. */
function texts(html: string) {
  return semCamadasEscondidas(html)
    .replace(/<span class="sr-only">[^<]*<\/span>/g, "")
    .split(/<[^>]+>/)
    .map((text) => text.trim())
    .filter(Boolean)
    .map((text) => text.replace(/&amp;/g, "&"));
}

const CABECALHO_E_LISTA = [
  "Clientes",
  "Todos",
  "5",
  "Clientes",
  "3",
  "Prospects",
  "2",
  "Novo prospect",
  "Clientes",
  "BS",
  "Banco Safra",
  "Sem contrato",
  "BP",
  LEGACY_CUSTOMER_CODE,
  "Contrato sem prazo",
  "Armazenagem",
  "IU",
  "Itaú Unibanco",
  "São Paulo/SP · Contrato até 30/06/2027",
  "Prospects",
  "GS",
  "Grupo SBF",
  "São Paulo/SP · Sem contrato",
  "Prospect",
  "VE",
  "Vértice Engenharia",
  "Barueri/SP · Sem contrato",
  "Prospect",
];

const FICHA_ITAU = [
  "IU",
  "Itaú Unibanco",
  "Itaú Unibanco S.A.",
  "CNPJ 11.222.333/0001-81",
  "São Paulo/SP",
  "Contrato até 30/06/2027",
  "Editar",
  "Dados",
  "Locais",
  "2",
  "Contatos",
  "2",
  "Contratos",
  "2",
];

describe("tela de Clientes e prospects", () => {
  it("sem legenda: cabeçalho, lista e ficha com a aba Dados só têm rótulos, dados e ações", () => {
    expect(texts(render())).toEqual([
      ...CABECALHO_E_LISTA,
      ...FICHA_ITAU,
      "Código",
      "ITAU-UNIBANCO",
      "Razão social",
      "Itaú Unibanco S.A.",
      "CNPJ",
      "11.222.333/0001-81",
      "Cidade/UF",
      "São Paulo/SP",
      "Responsável",
      "Guilherme",
    ]);
  });

  it("identidade v3 dentro do layout do app, e uma ação principal só", () => {
    const html = render();
    expect(html).toMatch(/^<div class="v3 /);
    expect(html.match(/bg-primary text-primary-foreground/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Buscar por nome ou CNPJ"');
    expect(html).toContain('placeholder="Nome ou CNPJ"');
  });

  it("no celular, lista e ficha empilham; no computador, ficam lado a lado", () => {
    expect(render()).toContain('class="flex flex-col gap-5 lg:flex-row lg:items-start"');
  });

  it("no computador, a lista longa rola sozinha e fica à vista ao lado da ficha", () => {
    const lista = render().match(/<section aria-label="Lista de clientes e prospects" class="([^"]+)"/)?.[1] ?? "";
    expect(lista.split(" ")).toEqual(expect.arrayContaining(["lg:sticky", "lg:top-4", "lg:overflow-y-auto"]));
    expect(lista).toMatch(/lg:max-h-\[/);
  });

  it("a ficha abre em Locais, como no mockup", () => {
    expect(ABA_INICIAL).toBe("locais");
  });

  it("aba Locais: sigla, nome, endereço e as ações de cada local", () => {
    const html = render({ aba: "locais" });
    const lista = texts(html).slice(CABECALHO_E_LISTA.length + FICHA_ITAU.length);
    expect(lista).toEqual([
      "Novo local",
      "CEIC-OS",
      "CEIC – Torre Olavo Setubal",
      "Pça. Alfredo Egydio de Souza Aranha, 100 · Jabaquara",
      "Editar",
      "Desativar",
      "—",
      "Itaú Clube",
      "Inativo",
      "Editar",
      "Reativar",
    ]);
  });

  it("aba Contatos: agrupados por empresa, com o papel", () => {
    const lista = texts(render({ aba: "contatos" })).slice(CABECALHO_E_LISTA.length + FICHA_ITAU.length);
    expect(lista).toEqual([
      "2 pessoas · 2 empresas",
      "Novo contato",
      "Itaú Unibanco",
      "Cliente",
      "Renata Okubo",
      "Gestor do cliente",
      "renata@exemplo.com.br",
      "Editar",
      "Desativar",
      "Souza & Lopes",
      "Gerenciadora",
      "Camila Duarte",
      "Gerenciadora",
      "(11) 99999-0000",
      "Editar",
      "Desativar",
    ]);
  });

  it("aba Contratos: cada contrato com a vigência e a situação", () => {
    const lista = texts(render({ aba: "contratos" })).slice(CABECALHO_E_LISTA.length + FICHA_ITAU.length);
    expect(lista).toEqual(["Contrato Itaú", "01/07/2025 a 30/06/2027", "Vigente", "RFQ 2021", "01/07/2021 a 30/06/2023", "Encerrado"]);
  });

  it("o selo Armazenagem segue o módulo wms, não a sigla do SKU", () => {
    const comSigla = cadastroDoDocumento("alfa", {
      customer_code: "ALFA",
      name: "Alfa Papel",
      sku_prefix: "ALFA",
      modules: ["operacao"],
    })!;
    const comModulo = cadastroDoDocumento("beta", { customer_code: "BETA", name: "Beta Feltro", modules: ["wms"] })!;
    const legado = cadastroDoDocumento("legado", { code: LEGACY_CUSTOMER_CODE, name: "Cadastro legado" })!;
    expect(comSigla.armazenagem).toBe(true);
    expect(comSigla.moduloArmazenagem).toBe(false);
    const base = { cadastros: [comSigla, comModulo, legado], contratos: [] as ContratoResumo[], locais: [], contatos: [], responsavel: null };
    const daLista = texts(render({ ...base, selecionado: comSigla })).filter((texto) => texto === "Armazenagem");
    expect(daLista).toEqual(["Armazenagem", "Armazenagem"]);
    const ficha = texts(render({ ...base, selecionado: comModulo }));
    expect(ficha.filter((texto) => texto === "Armazenagem").length).toBe(3);
  });

  it("prospect: selo Prospect, Sem contrato e a ação Marcar como cliente", () => {
    const sbf = CADASTROS.find((cadastro) => cadastro.id === "GRUPO-SBF")!;
    const ficha = texts(render({ selecionado: sbf, locais: [], contatos: [], responsavel: null })).slice(CABECALHO_E_LISTA.length);
    expect(ficha).toEqual([
      "GS",
      "Grupo SBF",
      "São Paulo/SP",
      "Prospect",
      "Sem contrato",
      "Editar",
      "Marcar como cliente",
      "Dados",
      "Locais",
      "0",
      "Contatos",
      "0",
      "Contratos",
      "0",
      "Código",
      "GRUPO-SBF",
      "Razão social",
      "—",
      "CNPJ",
      "—",
      "Cidade/UF",
      "São Paulo/SP",
      "Responsável",
      "—",
    ]);
  });

  const VAZIO: Partial<Record<FichaAba, string>> = { locais: "Nenhum local", contatos: "Nenhum contato", contratos: "Nenhum contrato" };

  it.each<FichaAba>(["locais", "contatos", "contratos"])("aba %s vazia diz que não há nada", (aba) => {
    const vertice = CADASTROS.find((cadastro) => cadastro.id === "VERTICE")!;
    const fim = texts(render({ selecionado: vertice, aba, locais: [], contatos: [] })).at(-1);
    expect(fim).toBe(VAZIO[aba]);
  });

  it("contratos ainda carregando: a tela não afirma Sem contrato", () => {
    const lista = texts(render({ contratos: "carregando" }));
    for (const rotulo of ["Sem contrato", "Contrato sem prazo", "Contrato até 30/06/2027"]) expect(lista).not.toContain(rotulo);
    expect(lista).toContain("São Paulo/SP");
    // Lendo os contratos: nada escrito antes de 300 ms; a região da espera guarda o lugar da lista (parte 13g).
    const lendo = render({ contratos: "carregando", aba: "contratos" });
    expect(texts(lendo).at(-1)).toBe("Contratos");
    expect(lendo).toMatch(/id="ficha-painel"[^>]*>[\s\S]*data-carregando-na-regiao/);
  });

  it("erro ao ler contratos, locais ou contatos aparece como erro, não como vazio", () => {
    const comErro = texts(render({ contratos: "erro" }));
    expect(comErro).not.toContain("Sem contrato");
    expect(comErro).toContain("Erro ao ler contratos");
    // A falha diz o que não carregou, como alerta, com o "Tentar de novo" (parte 13g e a revisão dela).
    expect(texts(render({ contratos: "erro", aba: "contratos" })).slice(-2)).toEqual(["Não foi possível carregar os contratos.", "Tentar de novo"]);
    expect(texts(render({ locais: "erro", aba: "locais" })).slice(-2)).toEqual(["Não foi possível carregar os locais.", "Tentar de novo"]);
    expect(texts(render({ contatos: "erro", aba: "contatos" })).slice(-2)).toEqual(["Não foi possível carregar os contatos.", "Tentar de novo"]);
    expect(render({ locais: "erro", aba: "locais" })).toMatch(/role="alert"[^>]*>Não foi possível carregar os locais\./);
  });

  it("busca sem resultado e carregamento", () => {
    expect(texts(render({ busca: "zzz" })).slice(8, 9)).toEqual(["Nenhum resultado"]);
    // Lendo: nada escrito antes de 300 ms, e os contadores são o bloco, nunca o zero (parte 13g).
    const lendo = render({ estado: "carregando", selecionado: null });
    expect(lendo).toContain("data-carregando-na-regiao");
    expect(texts(lendo).filter((texto) => /^\d+$/.test(texto))).toEqual([]);
    expect(texts(render({ estado: "erro", selecionado: null })).slice(-2)).toEqual(["Não foi possível carregar o cadastro.", "Tentar de novo"]);
  });
});

describe("Clientes: a leitura da ficha que falha tem saída, e o axe (revisão da parte 13g)", () => {
  it("os locais, os contatos e os contratos que falharam dizem a falha com Tentar de novo, nunca só a frase", () => {
    const tentar = { tentando: false, tentar: () => undefined };
    for (const [aba, extra, frase] of [
      ["locais", { locais: "erro" }, "Não foi possível carregar os locais."],
      ["contatos", { contatos: "erro" }, "Não foi possível carregar os contatos."],
      ["contratos", { contratos: "erro" }, "Não foi possível carregar os contratos."],
    ] as const) {
      const html = render({ aba, ...extra, releituras: { locais: tentar, contatos: tentar, contratos: tentar } } as Partial<ClientesViewProps>);
      expect(html).toContain(frase);
      expect(html).toMatch(new RegExp(`<p role="alert"[^>]*>${frase.replace(/\./g, "\\.")}</p><button[^>]*>[\\s\\S]*?Tentar de novo</button>`));
    }
  });

  it("lendo os locais, a região tem a saída aos 10 s (o Tentar de novo da demora)", () => {
    const html = render({ aba: "locais", locais: "carregando", releituras: { locais: { tentando: false, tentar: () => undefined } } });
    expect(html).toMatch(/data-carregando-na-regiao=""[^>]*|tabindex="-1"[^>]*data-carregando-na-regiao=""/);
    expect(html).toMatch(/<div tabindex="-1"[^>]*data-carregando-na-regiao=""/);
  });

  it("a ação de cada linha leva o local ou o contato no nome: o leitor de tela sabe qual linha desativa", () => {
    expect(render({ aba: "locais" })).toMatch(/aria-label="Desativar, [^"]+"/);
  });

  it("o axe não acusa nada na lista, nas abas e na falha", async () => {
    expect(await violacoesDeAcessibilidade(render())).toEqual([]);
    expect(await violacoesDeAcessibilidade(render({ aba: "locais" }))).toEqual([]);
    expect(await violacoesDeAcessibilidade(render({ aba: "contatos" }))).toEqual([]);
    expect(await violacoesDeAcessibilidade(render({ aba: "locais", locais: "erro" }))).toEqual([]);
  });
});
