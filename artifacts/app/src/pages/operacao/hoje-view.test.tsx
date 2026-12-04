import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Router } from "wouter";

import { EscalaDaOs } from "@/components/operacao/escala";
import type { OsDaFila } from "@/lib/operacao/fila";
import { SEM_FILTRO, quadroDoHoje, type DemandaDoHoje } from "@/lib/operacao/hoje";
import { solicitacaoDaOperacao } from "@/lib/operacao/solicitacoes";
import { violacoesDeAcessibilidade } from "@/test/acessibilidade";
import { travadoNoHtml } from "@/test/botoes";
import { textosDaTela, textosForaDaLista } from "@/test/textos";
import { estadosDaFalta, rotulosDaFalta } from "@/test/sem-conexao";

import { HojeView } from "./hoje-view";

/** Operação › Hoje (parte 3.5a, docs/mockups/ModOpHoje.dc.html). */

const HOJE = "2026-10-23";
const AGORA = new Date("2026-10-23T17:20:00.000Z");
const noop = () => undefined;

const DIRETA: DemandaDoHoje = {
  numero: "10053",
  customerCode: "ITAU",
  titulo: "Transporte de 6 cadeiras",
  tipo: "paraquedas",
  entrada: "direta",
  etapa: "para_planejar",
  executarAte: "2026-10-23T22:00:00.000Z",
  osNumeros: ["10053-01"],
  escopo: [{ id: "ln_1", item: "Cadeira", quantidade: "6" }],
  fora: null,
  visitaTecnica: null,
  escopoRv: null,
};

const PLANEJAR: DemandaDoHoje = { ...DIRETA, numero: "10043", tipo: "planejada", entrada: "comercial", titulo: "Instalação de 40 lockers", executarAte: null, osNumeros: [] };

const ABERTA: OsDaFila = {
  numero: "10053-01",
  demanda: "10053",
  customer_code: "ITAU",
  status: "aberta",
  edicao: 1,
  itens: [{ id: "ln_1", item: "Cadeira", quantidade: "6" }],
  agenda: null,
  pessoas: [],
  placas: [],
  servicos: ["transporte"],
  rota: "Agência Rebouças → Faria Lima",
};

const AGENDADA: OsDaFila = {
  ...ABERTA,
  numero: "10049-01",
  demanda: "10049",
  status: "agendada",
  agenda: { data: HOJE, hora: "15:00", fim: null, equipe: ["col_jp"], veiculos: [] },
  pessoas: [{ id: "col_jp", nome: "João Pereira", papel: "motorista" }],
  placas: [],
};

const PROXIMA: OsDaFila = { ...AGENDADA, numero: "10051-01", demanda: "10051", agenda: { ...AGENDADA.agenda!, data: "2026-10-28" } };

function quadro() {
  return quadroDoHoje({
    hoje: HOJE,
    agora: AGORA,
    demandas: [DIRETA, PLANEJAR],
    ordens: [ABERTA, AGENDADA, PROXIMA],
    nomesClientes: { ITAU: "DEMO-Banco Aurora" },
    nomesPessoas: {},
    placas: {},
    filtros: SEM_FILTRO,
    busca: "",
  });
}

function tela(extra: Partial<Parameters<typeof HojeView>[0]> = {}) {
  return (
    <Router ssrPath="/operacao/hoje">
    <HojeView
      estado="pronto"
      resumo="Sexta, 23 de outubro · 2 OS · 1 demanda para planejar"
      quadro={quadro()}
      filtros={SEM_FILTRO}
      opcoes={{ clientes: [{ valor: "ITAU", rotulo: "DEMO-Banco Aurora" }], pessoas: [{ valor: "col_jp", rotulo: "João Pereira" }] }}
      busca=""
      onBusca={noop}
      onFiltros={noop}
      onEscalar={noop}
      erro={null}
      escala={null}
      {...extra}
    />
    </Router>
  );
}

function render(extra: Partial<Parameters<typeof HojeView>[0]> = {}) {
  return renderToStaticMarkup(tela(extra));
}

describe("Hoje", () => {
  it("tem as cinco colunas, os filtros, a busca e o resumo do dia, sem valor", () => {
    const html = render();
    const textos = textosDaTela(html);
    for (const texto of [
      "Hoje",
      "Sexta, 23 de outubro · 2 OS · 1 demanda para planejar",
      "Para planejar",
      "Para agendar",
      "Agendadas hoje",
      "Em execução",
      "Em revisão",
      "Todos os tipos",
      "Todas as entradas",
      "Todos os clientes",
      "Toda a equipe",
    ]) {
      expect(textos, texto).toContain(texto);
    }
    expect(html).toContain('placeholder="Buscar OS, demanda ou cliente"');
    expect(html).not.toContain("R$");
    expect(textos).not.toContain("Limpar filtros");
  });

  it("a demanda para planejar mostra tipo, número, cliente, entrada e saldo, com Planejar OS", () => {
    const textos = textosDaTela(render());
    for (const texto of ["Planejada", "10043", "Instalação de 40 lockers", "Comercial · 1 item com saldo", "Planejar OS"]) expect(textos, texto).toContain(texto);
  });

  it("a OS para agendar mostra o prazo da direta, os serviços, Sem equipe e Escalar", () => {
    const textos = textosDaTela(render());
    for (const texto of ["Paraquedas", "OS 10053-01", "DEMO-Banco Aurora", "Transporte de 6 cadeiras · Agência Rebouças → Faria Lima", "Hoje até 19:00", "· faltam 4h40", "Transporte", "Sem equipe", "Escalar"]) {
      expect(textos, texto).toContain(texto);
    }
  });

  it("a agendada de hoje mostra a hora, a equipe e Sem veículo; os próximos dias ficam recolhidos", () => {
    const textos = textosDaTela(render());
    for (const texto of ["15:00", "OS 10049-01", "João Pereira", "Sem veículo", "Próximos dias · 1"]) expect(textos, texto).toContain(texto);
    expect(textos).not.toContain("Reagendar");
    // O número da OS aberta ou agendada abre o painel de escalar.
    expect(render()).toMatch(/<button type="button"[^>]*>OS 10049-01<\/button>/);
    expect(textos).not.toContain("OS 10051-01");
  });

  it("com filtro, aparece Limpar filtros; vazio, Nenhuma OS", () => {
    const vazio = quadroDoHoje({ hoje: HOJE, agora: AGORA, demandas: [], ordens: [], nomesClientes: {}, nomesPessoas: {}, placas: {}, filtros: SEM_FILTRO, busca: "" });
    const html = render({ filtros: { ...SEM_FILTRO, tipo: "paraquedas" }, quadro: vazio });
    const textos = textosDaTela(html);
    expect(textos).toContain("Limpar filtros");
    expect(textos).toContain("Nenhuma demanda");
    expect(html.match(/>Nenhuma OS</g)).toHaveLength(4);
  });

  it("sem legenda: só rótulos, dados e ações", () => {
    const fora = textosForaDaLista(render(), [
      "Hoje",
      "Sexta, 23 de outubro · 2 OS · 1 demanda para planejar",
      "Buscar OS, demanda ou cliente",
      "Nova demanda",
      "Tipo",
      "Entrada",
      "Cliente",
      "Equipe",
      /^(Todos os tipos|Todas as entradas|Todos os clientes|Toda a equipe)$/,
      /^(Paraquedas|Emergencial|Planejada|Comercial|Direta|Armazenagem|DEMO-Banco Aurora|João Pereira)$/,
      /^(Para planejar|Para agendar|Agendadas hoje|Em execução|Em revisão)$/,
      /^\d+$/,
      /^OS \d{5}-\d{2}$/,
      /^(Instalação de 40 lockers|(Transporte de 6 cadeiras|Cadeira) · Agência Rebouças → Faria Lima)$/,
      // As iniciais do avatar (aria-hidden).
      /^[A-Z]{1,2}$/,
      /^(Comercial|Direta)( · \d+ OS)? · \d+ (item|itens) com saldo$/,
      /^(Hoje até 19:00|· faltam 4h40)$/,
      /^(Transporte|Sem equipe|Sem veículo|15:00)$/,
      /^(Planejar OS|Escalar|Próximos dias · 1|Nenhuma OS|Nenhuma demanda)$/,
    ]);
    expect(fora).toEqual([]);
  });

  it("carregando e erro", () => {
    // Lendo: nada escrito antes de 300 ms; a região da espera (a caixa e o gerúndio) guarda o lugar (parte 13g).
    expect(textosDaTela(render({ estado: "carregando" }))).not.toContain("Carregando");
    expect(render({ estado: "carregando" })).toContain("data-carregando-na-regiao");
    expect(textosDaTela(render({ estado: "erro" }))).toContain("Não foi possível carregar o Hoje.");
  });

  it("não tem problema de acessibilidade", async () => {
    expect(await violacoesDeAcessibilidade(render())).toEqual([]);
  });
});

describe("escalar a OS", () => {
  const agenda = { data: HOJE, hora: "15:00", equipe: ["col_jp"], veiculoId: "", motivo: "", papeis: {}, outrosVeiculos: [], duracaoMin: null };
  const formulario = (extra: Partial<Parameters<typeof EscalaDaOs>[0]> = {}) =>
    renderToStaticMarkup(
      <EscalaDaOs
        os={ABERTA}
        pessoas={[
          { id: "col_jp", nome: "João Pereira", funcao: "Motorista", ativo: true },
          { id: "col_lf", nome: "Lucas Ferreira", funcao: "Montador", ativo: false },
        ]}
        veiculos={[{ id: "vei_a", placa: "ABC-1D23", tipo: "Fiorino", ativo: true }]}
        agenda={agenda}
        onAgenda={noop}
        onSalvar={noop}
        onCancelar={noop}
        ocupado={false}
        erro={null}
        {...extra}
      />,
    );

  it("tem data, hora, equipe e veículo; sem veículo ainda agenda; cancelar pede o motivo", () => {
    const html = formulario();
    const textos = textosDaTela(html);
    for (const texto of ["Data", "Hora", "Equipe", "Veículo", "Sem veículo", "Agendar", "Motivo do cancelamento", "Cancelar OS", "Montador · Desativado"]) {
      expect(textos, texto).toContain(texto);
    }
    // Agendar e Cancelar OS são o BotaoDeAcao: travados por aria-disabled, com a trava no código, nunca disabled (parte 13g).
    expect(html).toMatch(/<button[^>]*type="submit"/);
    expect(travadoNoHtml(html, "Agendar")).toBe(false);
    expect(travadoNoHtml(html, "Cancelar OS")).toBe(true);
  });

  it("a OS agendada salva; a de demanda perdida só cancela", () => {
    expect(textosDaTela(formulario({ os: AGENDADA }))).toContain("Salvar");
    const perdida = textosDaTela(formulario({ os: { ...ABERTA, demandaFora: "perdida" } }));
    expect(perdida).toContain("Demanda perdida");
    expect(perdida).not.toContain("Agendar");
    expect(perdida).toContain("Cancelar OS");
  });

  it("o veículo no dia da revisão preventiva não se escolhe; escolhido antes, impede salvar (parte 3.13b)", () => {
    const veiculos = [{ id: "vei_a", placa: "ABC-1D23", tipo: "Fiorino", ativo: true, revisaoEm: HOJE }];
    const livre = formulario({ veiculos });
    expect(textosDaTela(livre)).toContain("ABC-1D23 · Fiorino · Revisão preventiva");
    expect(livre).toMatch(/<option value="vei_a" disabled="">/);
    expect(travadoNoHtml(livre, "Agendar")).toBe(false);
    const escolhido = formulario({ veiculos, agenda: { ...agenda, veiculoId: "vei_a" } });
    expect(textosDaTela(escolhido)).toContain("ABC-1D23 em revisão preventiva no dia");
    expect(travadoNoHtml(escolhido, "Agendar")).toBe(true);
    expect(textosDaTela(formulario({ veiculos, agenda: { ...agenda, data: "2026-10-24", veiculoId: "vei_a" } }))).not.toContain("ABC-1D23 em revisão preventiva no dia");
  });

  it("não tem problema de acessibilidade", async () => {
    expect(await violacoesDeAcessibilidade(formulario({ erro: "A data do agendamento já passou." }))).toEqual([]);
  });
});

describe("a vistoria pedida no Hoje (parte 3.11c)", () => {
  it("o cartão diz a vistoria e o dia, e leva a planejar a vistoria; sem legenda", async () => {
    const pedida = { ...PLANEJAR, numero: "10060", etapa: "em_montagem", escopo: [], osNumeros: [], entrada: "comercial" as const, visitaTecnica: "2026-10-28", escopoRv: null };
    const html = render({
      quadro: quadroDoHoje({ hoje: HOJE, agora: AGORA, demandas: [pedida], ordens: [], nomesClientes: { ITAU: "DEMO-Banco Aurora" }, nomesPessoas: {}, placas: {}, filtros: SEM_FILTRO, busca: "" }),
    });
    const textos = textosDaTela(html);
    expect(textos).toContain("Vistoria · 28/10/2026");
    expect(textos).toContain("Planejar vistoria");
    expect(textos).not.toContain("Planejar OS");
    expect(html).toContain('href="/operacao/planejar?demanda=10060&amp;vistoria=1"');
    expect(await violacoesDeAcessibilidade(html)).toEqual([]);
  });
});

describe("a solicitação do portal em Para planejar (parte 4.4c)", () => {
  const solicitacao = solicitacaoDaOperacao("sol_0123456789abcdef", {
    status: "recebida",
    customer_code: "ITAU",
    customer_name: "DEMO-Banco Aurora",
    tipo_servico: "transporte",
    data: "2026-10-24",
    horario: "08:00",
    desejada_em: "2026-10-24T11:00:00.000Z",
    recebida_em: "2026-10-23T12:30:00.000Z",
    origem: "Rua das Indústrias, 450",
    destino: "Av. Paulista, 1000",
    descricao: "Levar 12 paletes de mobiliário.",
    contato: { nome: "Roberto Souza", email: "roberto@aurora.example" },
  })!;
  const comSolicitacao = () =>
    render({
      quadro: quadroDoHoje({ hoje: HOJE, agora: AGORA, demandas: [PLANEJAR], ordens: [], solicitacoes: [solicitacao], nomesClientes: { ITAU: "DEMO-Banco Aurora" }, nomesPessoas: {}, placas: {}, filtros: SEM_FILTRO, busca: "" }),
    });

  it("vem antes das demandas, com o tipo, Portal, o cliente, o pedido, os endereços e o texto do cliente; Atender leva ao formulário", () => {
    const html = comSolicitacao();
    const coluna = html.slice(html.indexOf("Para planejar"), html.indexOf("Para agendar"));
    const textos = textosDaTela(coluna);
    expect(textos.slice(0, 10)).toEqual([
      "Para planejar",
      "2",
      "Emergencial",
      "Portal",
      "DEMO-Banco Aurora",
      "Transporte / frete · Sáb 24/10 08:00",
      "Rua das Indústrias, 450 → Av. Paulista, 1000",
      "Levar 12 paletes de mobiliário.",
      "Atender",
      "Planejada",
    ]);
    expect(html).toContain('href="/operacao/nova-demanda?solicitacao=sol_0123456789abcdef"');
    // O contato do cliente fica na solicitação, não no cartão.
    expect(html).not.toMatch(/Roberto|roberto@/);
  });

  it("não tem problema de acessibilidade", async () => {
    expect(await violacoesDeAcessibilidade(comSolicitacao())).toEqual([]);
  });
});

describe("Hoje da Operação sem conexão (carregamento v2, parte 13j)", () => {
  it("o aviso, a faixa e a falha do servidor põem só os rótulos da falta, sem legenda; axe", async () => {
    expect(await estadosDaFalta((leitura, situacao) => tela({ estado: situacao, leitura }))).toEqual(
      rotulosDaFalta({ mensagem: "Não foi possível carregar o Hoje." }),
    );
  });
});
