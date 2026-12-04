import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Router } from "wouter";

import { RELATORIO_DO_ACERTO, resumoDoAcerto, sugestaoDoAcerto, tabelaDoAcerto } from "@/lib/memoria/acerto";
import { RELATORIOS_DA_OPERACAO, filtroInicial, osDoRelatorio, resumoDasOs, tabelaDaEquipe, tabelaPorPeriodo, type OsDoRelatorio } from "@/lib/operacao/relatorios";
import { violacoesDeAcessibilidade } from "@/test/acessibilidade";
import { textosDaTela, textosForaDaLista } from "@/test/textos";
import { estadosDaFalta, rotulosDaFalta } from "@/test/sem-conexao";

import { RelatoriosView, hrefDoRelatorio, resumoDasOsEmTexto, type RelatoriosViewProps } from "./relatorios-view";

/**
 * Os relatórios da Operação (parte 4.8a; docs/mockups/Relatorios.dc.html):
 * a lista, os filtros, os números e a tabela, com Excel e PDF. Sem valor e
 * sem legenda.
 */

const os = (numero: string, extra: Record<string, unknown> = {}) =>
  osDoRelatorio(numero, {
    numero,
    customer_code: "ITAU",
    cliente_nome: "DEMO-Banco Aurora",
    status: "revisada",
    servicos: ["transporte"],
    janela: { data: "2026-10-06", fim: "12:00" },
    conclusao: { instante: "2026-10-06T14:30:00.000Z" },
    equipe: [{ colaborador_id: "col_ana", nome: "Ana Lima" }],
    veiculos: [{ veiculo_id: "vei_van", placa: "ABC1D23" }],
    valor_cents: 123456,
    ...extra,
  })!;

const OSS: OsDoRelatorio[] = [os("10050-01"), os("10050-02", { status: "cancelada", conclusao: null, janela: { data: "2026-10-14" } })];
const FILTRO = { ...filtroInicial("2026-10-23"), de: "2026-10-01" };
const noop = () => undefined;

function tela(props: Partial<RelatoriosViewProps> = {}) {
  const base: RelatoriosViewProps = {
    relatorio: "periodo",
    filtro: FILTRO,
    clientes: [{ code: "ITAU", nome: "DEMO-Banco Aurora" }],
    estado: "pronto",
    problema: null,
    resumo: resumoDasOsEmTexto(resumoDasOs(OSS)),
    tabela: tabelaPorPeriodo(OSS, "semana"),
    acoes: { mudarFiltro: noop, exportar: noop, imprimir: noop },
  };
  return (
    <Router ssrPath="/operacao/relatorios">
      <RelatoriosView {...base} {...props} />
    </Router>
  );
}

function render(props: Partial<RelatoriosViewProps> = {}) {
  return renderToStaticMarkup(tela(props));
}

describe("Relatórios da Operação", () => {
  it("o título, as exportações, a lista, os filtros, os números e a tabela, na ordem", () => {
    expect(textosDaTela(render())).toEqual([
      "Relatórios",
      "Excel",
      "PDF",
      "OS por período",
      "OS por cliente",
      "OS por tipo",
      "Produtividade da equipe",
      "Uso dos veículos",
      "Solicitações do portal",
      "De",
      "Até",
      "Cliente",
      "Todos",
      "DEMO-Banco Aurora",
      "Agrupar",
      "Semana",
      "Mês",
      "01/10/2026 a 23/10/2026",
      "OS no período",
      "2",
      "Concluídas",
      "1",
      "Canceladas",
      "No prazo",
      "100%",
      "OS",
      "No prazo (%)",
      "05/10 – 11/10",
      "0",
      "12/10 – 18/10",
      "—",
      "Total",
    ]);
  });

  it("nenhum valor, mesmo com valor no documento da OS", () => {
    const html = render();
    expect(html).not.toMatch(/R\$|1\.234,56|123456/);
    expect(textosForaDaLista(html, [/^[^$]*$/])).toEqual([]);
  });

  it("o relatório aberto fica marcado; cada um tem o link dele", () => {
    const html = render({ relatorio: "equipe", resumo: resumoDasOsEmTexto(resumoDasOs(OSS)), tabela: tabelaDaEquipe(OSS) });
    expect(html).toMatch(/<a aria-current="page" href="\/operacao\/relatorios\?relatorio=equipe"/);
    expect(hrefDoRelatorio("periodo")).toBe("/operacao/relatorios");
    expect(textosDaTela(html)).toContain("Ana Lima");
    expect(textosDaTela(html)).not.toContain("Agrupar");
  });

  it("só o relatório vai para o PDF: os filtros, a lista e os botões ficam fora da impressão", () => {
    const html = render();
    expect(html).toMatch(/<section aria-labelledby="titulo-do-relatorio" class="[^"]*\bprint-area\b/);
    expect(html).toMatch(/<header class="no-print/);
    expect(html).toMatch(/<nav aria-label="Relatórios da Operação" class="no-print/);
  });

  it("lendo e na falha, o relatório fica nas cores do tema: o papel claro da impressão é só do relatório lido (no escuro, o rótulo da espera e o Tentar de novo não somem)", () => {
    for (const html of [render({ estado: "carregando", tabela: null }), render({ estado: "erro", tabela: null })]) {
      expect(html).toMatch(/<section aria-labelledby="titulo-do-relatorio" class="[^"]*"/);
      expect(html).not.toMatch(/<section aria-labelledby="titulo-do-relatorio" class="[^"]*\bprint-area\b/);
    }
  });

  it("filtro errado diz o que corrigir e não exporta; carregando e erro também não", () => {
    const comProblema = render({ problema: "O início vem antes do fim.", tabela: null, resumo: null });
    expect(comProblema).toMatch(/<p role="alert"[^>]*>O início vem antes do fim\.<\/p>/);
    for (const html of [comProblema, render({ estado: "carregando", tabela: null }), render({ estado: "erro", tabela: null })]) {
      expect(html).toMatch(/<button[^>]*disabled=""[^>]*>.*?Excel<\/button>/);
      expect(html).toMatch(/<button[^>]*disabled=""[^>]*>.*?PDF<\/button>/);
    }
    // A falha diz o que não carregou, com "Tentar de novo"; lendo, a região da espera e os blocos, sem o bloco rosado (parte 13g).
    expect(textosDaTela(render({ estado: "erro", tabela: null }))).toEqual(expect.arrayContaining(["Não foi possível carregar o relatório.", "Tentar de novo"]));
    const lendo = render({ estado: "carregando", tabela: null });
    expect(lendo).toContain("data-carregando-na-regiao");
    expect(lendo).not.toContain("animate-pulse");
  });

  it("sem OS no período, a tabela diz que não há", () => {
    expect(textosDaTela(render({ tabela: tabelaPorPeriodo([], "semana"), resumo: resumoDasOsEmTexto(resumoDasOs([])) }))).toContain("Nenhuma OS no período.");
  });

  it("passa nas regras WCAG 2.1 A e AA do axe", async () => {
    expect(await violacoesDeAcessibilidade(render())).toEqual([]);
    expect(await violacoesDeAcessibilidade(render({ relatorio: "equipe", tabela: tabelaDaEquipe(OSS) }))).toEqual([]);
  });
});

describe("o acerto da memória (parte 5.6)", () => {
  const sugestoes = [
    sugestaoDoAcerto("a", { tipo: "duracao_os", customer_code: "ITAU", criada_em: "2026-10-10T12:00:00.000Z", decisao: "aceitou", sugestao: { minutos_total: 180, completa: true }, minutos_escolhidos: 180, valor_real: 210 })!,
    sugestaoDoAcerto("b", { tipo: "duracao_os", customer_code: "ITAU", criada_em: "2026-10-12T12:00:00.000Z", decisao: "mudou", sugestao: { minutos_total: 120, completa: true }, minutos_escolhidos: 240, valor_real: 240 })!,
  ];
  const html = () =>
    render({
      relatorio: RELATORIO_DO_ACERTO,
      relatorios: [...RELATORIOS_DA_OPERACAO, RELATORIO_DO_ACERTO],
      resumo: resumoDoAcerto(sugestoes),
      tabela: tabelaDoAcerto(sugestoes, () => "DEMO-Banco Aurora"),
    });

  it("é o último da lista, com o link dele, os números e a tabela por cliente, sem legenda", () => {
    expect(hrefDoRelatorio(RELATORIO_DO_ACERTO)).toBe("/operacao/relatorios?relatorio=acerto");
    const textos = textosDaTela(html());
    expect(textos.slice(0, 10)).toEqual(["Relatórios", "Excel", "PDF", "OS por período", "OS por cliente", "OS por tipo", "Produtividade da equipe", "Uso dos veículos", "Solicitações do portal", "Acerto da memória"]);
    expect(
      textosForaDaLista(html(), [
        "Relatórios", "Excel", "PDF", "OS por período", "OS por cliente", "OS por tipo", "Produtividade da equipe", "Uso dos veículos", "Solicitações do portal", "Acerto da memória",
        "De", "Até", "Cliente", "Todos", "DEMO-Banco Aurora", "01/10/2026 a 23/10/2026",
        "Sugestões", "Aceite", "Erro da sugestão", "Erro do planejado", "Aceitas", "Mudadas", "Recusadas", "Aceite (%)", "Com o tempo real", "Erro da sugestão (%)", "Erro do planejado (%)", "Total",
        /^\d+%?$/,
      ]),
    ).toEqual([]);
  });

  it("passa nas regras WCAG 2.1 A e AA do axe", async () => {
    expect(await violacoesDeAcessibilidade(html())).toEqual([]);
  });
});

describe("Os Relatórios da Operação sem conexão (carregamento v2, parte 13j)", () => {
  it("o aviso, a faixa com a hora do relatório e a falha do servidor põem só os rótulos da falta, sem legenda; axe", async () => {
    expect(await estadosDaFalta((leitura, situacao) => tela({ estado: situacao, leitura }))).toEqual(
      rotulosDaFalta({ mensagem: "Não foi possível carregar o relatório.", objeto: "relatório" }),
    );
  });
});
