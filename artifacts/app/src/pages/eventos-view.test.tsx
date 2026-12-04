// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";

import { GRUPOS_DA_AGENDA, linhaDaAgenda, type GrupoDaAgenda, type LinhaDaAgenda } from "@/lib/eventos/agenda";
import type { EdicaoView } from "@/lib/eventos/tipos";
import { violacoesDeAcessibilidade } from "@/test/acessibilidade";
import {
  CONVENCAO_CONFIRMADA,
  ENCONTRO_RETORNADO,
  FEIRA_EM_RASCUNHO,
  HOJE_DA_AGENDA,
  DEMO_CERRADO_ENVIADA_COM_PEDIDO,
  WORKSHOP_NO_EVENTO,
  pedidoDaEdicao,
} from "@/test/eventos-agenda";
import { CANCELADA } from "@/test/eventos-lista";
import { estadosDaFalta, rotulosDaFalta } from "@/test/sem-conexao";
import { textosForaDaLista } from "@/test/textos";

import { EventosView } from "./eventos-view";

/**
 * Armazenagem › Eventos, a agenda (docs/mockups/EventosWmsLista.dc.html;
 * eventos, parte 7): de todos os clientes, "Para confirmar" sempre e, pelo
 * filtro, Próximos (as confirmadas e os rascunhos dos clientes), Em
 * andamento, Para fechar ou Fechados. Só rótulos, dados e ações: os grupos
 * sem a frase de legenda (decisão 7 da parte 7). As linhas vêm da regra
 * (linhaDaAgenda), com os períodos que contam a montagem. Dados sintéticos
 * (src/test/eventos-agenda.ts).
 */

const NOMES: Record<string, string> = { BTG: "BTG Pactual", "DEMO-Banco Aurora": "DEMO-Banco Aurora" };
const linha = (view: EdicaoView): LinhaDaAgenda => linhaDaAgenda(view, NOMES[view.customer_code] ?? "", HOJE_DA_AGENDA);

const SEM_LINHAS = Object.fromEntries(GRUPOS_DA_AGENDA.map((grupo) => [grupo, { linhas: [] as LinhaDaAgenda[] }])) as Record<GrupoDaAgenda, { linhas: LinhaDaAgenda[] }>;

const GRUPOS: Record<GrupoDaAgenda, { linhas: LinhaDaAgenda[] }> = {
  para_confirmar: { linhas: [linha(DEMO_CERRADO_ENVIADA_COM_PEDIDO)] },
  proximos: { linhas: [linha(CONVENCAO_CONFIRMADA)] },
  rascunhos: { linhas: [linha(FEIRA_EM_RASCUNHO)] },
  em_andamento: { linhas: [linha(WORKSHOP_NO_EVENTO)] },
  para_fechar: { linhas: [linha(ENCONTRO_RETORNADO)] },
  fechados: { linhas: [linha(CANCELADA)] },
};

type Props = Parameters<typeof EventosView>[0];

it("só a coordenação pode adotar na linha enviada sem pedido", () => {
  const semPedido = linha({ ...DEMO_CERRADO_ENVIADA_COM_PEDIDO, pedido: null });
  const grupos = { ...GRUPOS, para_confirmar: { linhas: [semPedido] } };
  expect(tela({ grupos, papel: "admin" })).toContain("Adotar pedido");
  expect(tela({ grupos, papel: "wms" })).not.toContain("Adotar pedido");
  expect(tela({ papel: "admin" })).not.toContain("Adotar pedido");
});

function props(extra: Partial<Props> = {}): Props {
  return {
    estado: "pronto",
    leitura: { tentando: false, tentar: () => undefined, falta: null, lidaEm: null },
    filtro: "proximos",
    onFiltro: () => undefined,
    contagens: { proximos: 3, em_andamento: 1, para_fechar: 1, fechados: 8 },
    busca: "",
    onBusca: () => undefined,
    grupos: GRUPOS,
    podeConfirmar: true,
    papel: "admin",
    confirmacao: null,
    adocao: null,
    onAdotar: () => undefined,
    onConfirmar: () => undefined,
    ...extra,
  };
}

const tela = (extra: Partial<Props> = {}) =>
  renderToStaticMarkup(
    <Router ssrPath="/eventos">
      <EventosView {...props(extra)} />
    </Router>,
  );

/** O cabeçalho e o filtro: as opções com a contagem saem como "Próximos ·" e o número à parte. */
const CABECALHO = [
  "Eventos",
  "As edições dos clientes, da mais próxima à mais distante, e o que a Armazenagem faz antes de cada uma.",
  "Próximos ·",
  "Em andamento ·",
  "Para fechar ·",
  "Fechados ·",
  /^\d+$/,
  "Para confirmar",
];

/** A linha da edição pelo nome, como HTML: do título até o próximo. */
function linhaNoHtml(html: string, evento: string): string {
  const inicio = html.indexOf(`>${evento}</h3>`);
  expect(inicio, evento).toBeGreaterThan(-1);
  const fim = html.indexOf("</h3>", inicio + evento.length + 6);
  return html.slice(inicio, fim === -1 ? undefined : fim);
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("Armazenagem › Eventos, a agenda", () => {
  it("a agenda cheia: só rótulos, dados e ações, e passa no axe", async () => {
    const html = tela();
    expect(
      textosForaDaLista(html, [
        ...CABECALHO,
        "B2B Conference DEMO-Banco Cerrado",
        "BTG Pactual · Hotel Unique",
        "28 e 29/01/2027",
        "Montagem 28/01 10:00 · Desmontagem 29/01 20:00",
        "Enviado",
        "PED-0007 · 100 itens · 2.000 peças · coleta no cliente 2.190",
        "Separar até Qua 27/01",
        "Confirmar",
        "Próximos",
        "Convenção regional",
        "DEMO-Banco Aurora · Centro de convenções Rebouças",
        "11 e 12/03/2027",
        "Montagem 11/03 14:00",
        "Confirmado",
        "PED-0009 · 14 itens · 38 peças",
        "Separar até Seg 08/03",
        "Abrir",
        "Feira de Investimentos",
        "BTG Pactual · Expo Center Norte",
        "13 a 16/05/2027",
        "Montagem 13/05 08:00",
        "Rascunho do cliente",
        "Edição 2027 · 18 itens · ainda sem envio",
      ]),
    ).toEqual([]);
    expect(await violacoesDeAcessibilidade(html)).toEqual([]);
    // Os grupos não têm frase de legenda; a busca da prancha tem o nome dela.
    expect(html).not.toContain("edição enviada pelo cliente");
    expect(html).toContain('aria-label="Buscar evento, cliente ou local"');
    expect(html).toContain('placeholder="Evento, cliente ou local"');
    expect(html).toContain('aria-label="Situação"');
    expect(html).not.toContain("Nenhuma edição");
    // Os de fora do filtro não aparecem.
    expect(html).not.toContain("Workshop de líderes");
    expect(html).not.toContain("Encontro de parceiros");
  });

  it("Em andamento e Para fechar: as linhas da prancha", async () => {
    const andamento = tela({ filtro: "em_andamento" });
    expect(
      textosForaDaLista(andamento, [
        ...CABECALHO,
        "B2B Conference DEMO-Banco Cerrado",
        "BTG Pactual · Hotel Unique",
        "28 e 29/01/2027",
        "Montagem 28/01 10:00 · Desmontagem 29/01 20:00",
        "Enviado",
        "PED-0007 · 100 itens · 2.000 peças · coleta no cliente 2.190",
        "Separar até Qua 27/01",
        "Confirmar",
        "Em andamento",
        "Workshop de líderes",
        "BTG Pactual · Grand Hyatt",
        "24 e 25/11/2026",
        "Evento começou 25/11 08:00",
        "No evento",
        "9 itens · 22 peças · 4 fotos",
        "Desmontagem hoje 18:00",
        "Abrir",
        "Registrar",
      ]),
    ).toEqual([]);
    expect(andamento).toMatch(/aria-pressed="true"[^>]*>Em andamento/);
    expect(await violacoesDeAcessibilidade(andamento)).toEqual([]);
    const fechar = tela({ filtro: "para_fechar" });
    for (const texto of ["Para fechar", "Encontro de parceiros", "BTG Pactual · Hotel Tivoli", "18/11/2026", "Retornou 19/11 10:20", "Retornado", "7 itens · voltaram 7", "Fechar edição"]) {
      expect(fechar, texto).toContain(`>${texto}<`);
    }
    expect(fechar).not.toContain("Workshop de líderes");
    const fechados = tela({ filtro: "fechados" });
    expect(fechados).toContain(">Lançamento do Fundo<");
    expect(fechados).toContain(">Cancelado<");
  });

  it("cada linha leva à ficha (parte 8): Abrir, Registrar no evento e Fechar edição na retornada; sem poder confirmar, a enviada só com o Abrir", () => {
    const html = tela({ podeConfirmar: false, papel: "wms" });
    expect(html).not.toContain(">Confirmar<");
    expect(html).not.toContain("Ver pedido");
    expect(linhaNoHtml(html, "B2B Conference DEMO-Banco Cerrado")).toContain('href="/eventos/edicao?id=ced_0123456789abcdef"');
    expect(linhaNoHtml(html, "B2B Conference DEMO-Banco Cerrado")).toContain(">Abrir<");
    expect(linhaNoHtml(html, "Feira de Investimentos")).toContain('href="/eventos/edicao?id=ced_00000000000000a8"');
    expect(linhaNoHtml(html, "Feira de Investimentos")).toContain(">Abrir<");
    expect(linhaNoHtml(html, "Convenção regional")).toContain('href="/eventos/edicao?id=ced_00000000000000a7"');
    const coordenacao = tela();
    expect(linhaNoHtml(coordenacao, "B2B Conference DEMO-Banco Cerrado")).toContain(">Confirmar<");
    expect(linhaNoHtml(coordenacao, "B2B Conference DEMO-Banco Cerrado")).toContain(">Abrir<");
    const andamento = linhaNoHtml(tela({ filtro: "em_andamento" }), "Workshop de líderes");
    expect(andamento).toContain(">Registrar<");
    expect(andamento).toContain('href="/eventos/edicao?id=ced_00000000000000a9"');
    expect(linhaNoHtml(tela({ filtro: "para_fechar" }), "Encontro de parceiros")).toContain(">Fechar edição<");
    // O wms abre a retornada; o suporte abre também a no evento.
    expect(linhaNoHtml(tela({ filtro: "para_fechar", papel: "wms" }), "Encontro de parceiros")).toContain(">Abrir<");
    expect(linhaNoHtml(tela({ filtro: "em_andamento", papel: "suporte" }), "Workshop de líderes")).toContain(">Abrir<");
    expect(linhaNoHtml(tela({ filtro: "para_fechar", papel: "suporte" }), "Encontro de parceiros")).toContain(">Abrir<");
  });

  it("as linhas reservam a mesma coluna de ações, que acomoda o botão do preço e permite empilhar Abrir; no celular, o filtro quebra em duas linhas", () => {
    const html = tela({ escreveValores: true });
    expect(html).not.toContain('<div aria-hidden="true" class="max-lg:hidden"></div>');
    expect(html).toContain("lg:grid-cols-2 xl:grid-cols-");
    expect(html).toContain("_10rem_minmax(0,1.5fr)_17rem]");
    expect(linhaNoHtml(html, "B2B Conference DEMO-Banco Cerrado")).toContain("flex flex-wrap");
    expect(html).not.toContain("_auto]");
    expect(html).toMatch(/role="group" aria-label="Situação" class="[^"]*max-sm:grid-cols-2/);
  });

  it("a edição cancelada com o pedido, em Fechados, fica só com o Abrir: o pedido cancelado não está em Pedidos", () => {
    const cancelada = linha({ ...CANCELADA, pedido: pedidoDaEdicao({ request_id: "creq_1", order_id: "ord_creq_1", order_number: "PED-0001" }) });
    const html = tela({ filtro: "fechados", grupos: { ...GRUPOS, fechados: { linhas: [cancelada] } } });
    expect(linhaNoHtml(html, "Lançamento do Fundo")).toContain(">Cancelado<");
    expect(linhaNoHtml(html, "Lançamento do Fundo")).not.toContain("/pedidos");
    expect(linhaNoHtml(html, "Lançamento do Fundo").match(/<(button|a)\b/g)).toHaveLength(1);
    expect(linhaNoHtml(html, "Lançamento do Fundo")).toContain(">Abrir<");
  });

  it("quem escreve valores (parte 10): a ação de Para confirmar diz Confirmar e fechar preço; sem escrever valores, Confirmar; passa no axe", async () => {
    const comPreco = tela({ escreveValores: true });
    expect(linhaNoHtml(comPreco, "B2B Conference DEMO-Banco Cerrado")).toContain(">Confirmar e fechar preço<");
    expect(linhaNoHtml(comPreco, "B2B Conference DEMO-Banco Cerrado")).not.toContain(">Confirmar<");
    expect(await violacoesDeAcessibilidade(comPreco)).toEqual([]);
    const semPreco = tela({ escreveValores: false });
    expect(linhaNoHtml(semPreco, "B2B Conference DEMO-Banco Cerrado")).toContain(">Confirmar<");
    expect(semPreco).not.toContain("fechar preço");
    // Sem a prop, o rótulo da parte 7.
    expect(linhaNoHtml(tela(), "B2B Conference DEMO-Banco Cerrado")).toContain(">Confirmar<");
  });

  it("o Confirmar da linha abre o diálogo dela", async () => {
    const abertas: LinhaDaAgenda[] = [];
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const raiz = createRoot(container);
    await act(async () =>
      raiz.render(
        <Router>
          <EventosView {...props({ onConfirmar: (aberta) => abertas.push(aberta) })} />
        </Router>,
      ),
    );
    const confirmar = [...container.querySelectorAll("button")].find((botao) => botao.textContent === "Confirmar");
    await act(async () => confirmar?.click());
    expect(abertas.map((aberta) => aberta.id)).toEqual([DEMO_CERRADO_ENVIADA_COM_PEDIDO.id]);
    act(() => raiz.unmount());
  });

  it("os vazios de cada grupo e, com a busca, 'Nenhuma edição encontrada.'", async () => {
    const vazia = tela({ grupos: SEM_LINHAS, contagens: { proximos: 0, em_andamento: 0, para_fechar: 0, fechados: 0 } });
    expect(vazia).toContain("Nenhuma edição enviada pelo cliente.");
    expect(vazia).toContain("Nenhuma edição confirmada ou em rascunho.");
    expect(await violacoesDeAcessibilidade(vazia)).toEqual([]);
    expect(tela({ grupos: SEM_LINHAS, filtro: "em_andamento" })).toContain("Nenhuma edição no evento.");
    expect(tela({ grupos: SEM_LINHAS, filtro: "para_fechar" })).toContain("Nenhuma edição retornada.");
    expect(tela({ grupos: SEM_LINHAS, filtro: "fechados" })).toContain("Nenhuma edição fechada ou cancelada.");
    const buscando = tela({ busca: "aurora" });
    expect(buscando).toContain("Convenção regional");
    expect(buscando).not.toContain("B2B Conference DEMO-Banco Cerrado");
    expect(buscando).not.toContain("Feira de Investimentos");
    expect(buscando).toContain("Nenhuma edição encontrada.");
    expect(buscando).not.toContain("Nenhuma edição enviada pelo cliente.");
    // A busca não muda a contagem do filtro.
    expect(buscando).toMatch(/Próximos · <span[^>]*>3<\/span>/);
  });

  it("lendo: o título e, na região, 'Carregando as edições…' aos 300 ms; nunca 'Nenhuma edição…' antes de ler", async () => {
    const lendo = { estado: "carregando" as const, grupos: SEM_LINHAS, contagens: { proximos: null, em_andamento: null, para_fechar: null, fechados: null } };
    const html = tela(lendo);
    expect(html).toContain(">Eventos</h1>");
    expect(html).toContain("data-carregando-na-regiao");
    expect(html).not.toContain("Nenhuma edição");
    expect(await violacoesDeAcessibilidade(html)).toEqual([]);
    vi.useFakeTimers();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const raiz = createRoot(container);
    await act(async () =>
      raiz.render(
        <Router>
          <EventosView {...props(lendo)} />
        </Router>,
      ),
    );
    expect(container.textContent).not.toContain("Carregando as edições…");
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(container.textContent).toContain("Carregando as edições…");
    expect(container.textContent).not.toContain("Nenhuma edição enviada pelo cliente.");
    act(() => raiz.unmount());
  });

  it("a falha: o servidor diz 'Não foi possível carregar as edições.', a conexão diz 'Sem conexão.', e a lista lida fica com a faixa", async () => {
    expect(
      await estadosDaFalta((leitura, situacao) => (
        <Router ssrPath="/eventos">
          <EventosView {...props({ estado: situacao, leitura })} />
        </Router>
      )),
    ).toEqual(rotulosDaFalta({ mensagem: "Não foi possível carregar as edições." }));
    const falhou = tela({ estado: "erro", leitura: { tentando: false, tentar: () => undefined, falta: "servidor", lidaEm: null } });
    expect(falhou).toContain("Não foi possível carregar as edições.");
    expect(falhou).toContain("Tentar de novo");
    expect(falhou).not.toContain("Nenhuma edição");
    // A contagem que não veio é "—", nunca 0.
    expect(tela({ estado: "erro", contagens: { proximos: "falhou", em_andamento: "falhou", para_fechar: "falhou", fechados: "falhou" } })).toContain("—");
  });
});
