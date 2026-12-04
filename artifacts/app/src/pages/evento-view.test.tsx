import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Router } from "wouter";
import { ROTULO_DO_MOMENTO } from "@workspace/dominio";

import { historicoDaEdicao, podeRetirarFoto, rotuloDaFoto } from "@/lib/eventos/ficha";
import { linhasIniciais } from "@/lib/eventos/retorno";
import type { EdicaoView } from "@/lib/eventos/tipos";
import { violacoesDeAcessibilidade } from "@/test/acessibilidade";
import { acoesPrincipais } from "@/test/botoes";
import { DEMO_CERRADO_ENVIADA, DEMO_CERRADO_FECHADA, DEMO_CERRADO_NO_EVENTO, DEMO_CERRADO_PARA_RETORNO, DEMO_CERRADO_RASCUNHO, DEMO_CERRADO_RETORNADA, PRECO, SO_COLETA_CONFIRMADA } from "@/test/eventos-ficha";
import { textosForaDaLista } from "@/test/textos";

import { EventoView, type EstadoDaFicha } from "./evento-view";

/**
 * A ficha da edição na Armazenagem (docs/mockups/EventosWmsFicha.dc.html;
 * eventos, parte 8): a edição momento a momento, as fotos, os documentos, a
 * equipe, onde e o histórico. Só rótulos, dados e ações: a lista abaixo é a da
 * prancha, mais o bloco "Onde" (da spec) e a primeira linha da enviada; o
 * bloco do retorno ao estoque é da parte 9, e o preço entra na parte 10.
 * Dados sintéticos (src/test/eventos-ficha.ts).
 */

const HISTORICO = historicoDaEdicao([
  { id: "e1", type: "evento.edicao_enviada", title: "Edição enviada à Dutelog", occurred_at: "2026-11-24T18:14:00.000Z", actor: { name: "Cristiane" } },
  { id: "e2", type: "evento.momento_registrado", title: "Momento registrado", occurred_at: "2027-01-29T11:02:00.000Z", actor: { name: "Guilherme" } },
]);

function pronta(edicao: EdicaoView, cliente = "BTG Pactual"): EstadoDaFicha {
  return {
    fase: "pronta",
    edicao,
    cliente,
    historico: HISTORICO,
    fotos: edicao.fotos.map((foto) => ({ id: foto.id, momento: "Montagem", url: null })),
  };
}

type Props = Parameters<typeof EventoView>[0];

function props(extra: Partial<Props> = {}): Props {
  return {
    estado: pronta(DEMO_CERRADO_NO_EVENTO),
    leitura: { tentando: false, tentar: () => undefined, falta: null, lidaEm: null },
    papel: "admin",
    opera: true,
    onAcao: () => undefined,
    onFotos: () => undefined,
    onAnexar: () => undefined,
    onAbrirDocumento: () => undefined,
    retiraFoto: false,
    onRetirarFoto: () => undefined,
    retorno: null,
    ...extra,
  };
}

const tela = (extra: Partial<Props> = {}) =>
  renderToStaticMarkup(
    <Router ssrPath="/eventos/edicao">
      <EventoView {...props(extra)} />
    </Router>,
  );

const PERMITIDOS: ReadonlyArray<string | RegExp> = [
  "Voltar a Eventos",
  // O número do passo na linha, como a prancha.
  /^\d{1,2}$/,
  "B2B Conference DEMO-Banco Cerrado",
  "Encontro de clientes",
  "No evento",
  "Confirmado",
  "Fechado",
  "Retornado",
  "Rascunho",
  "Enviado",
  "BTG Pactual · edição 2027 · 28 e 29/01 · Hotel Unique · PED-0007 separado · lacre 88412",
  "BTG Pactual · edição 2027 · 28 e 29/01 · Hotel Unique",
  "BTG Pactual · edição 2027 · 28 e 29/01 · Hotel Unique · PED-0007",
  "DEMO-Banco Aurora · edição 2027 · 28 e 29/01 · Casa Fasano",
  "Romaneio",
  "Adicionar fotos",
  "Registrar momento",
  "A edição, momento a momento",
  "o previsto pelo cliente e o feito pela Dutelog",
  "Pedido confirmado",
  "Pedido enviado",
  "PED-0007",
  "PED-0007 · 100 itens · 2.000 peças",
  "PED-0007 · 3 itens · 2.000 peças",
  "Separar até 26/01",
  "Editar",
  "Separado",
  "no armazém",
  "38 volumes · lacre 88412",
  "Ver pedido",
  ...Object.values(ROTULO_DO_MOMENTO),
  /^previsto \d{2}\/\d{2}( \d{2}:\d{2})?( às \d{2}:\d{2}| até \d{2}:\d{2})?( · [\w ]+)?$/u,
  /^\d{2}\/\d{2} \d{2}:\d{2}( às \d{2}:\d{2})?$/,
  /^começou \d{2}\/\d{2} \d{2}:\d{2}$/,
  "Guilherme",
  "1 foto",
  "6 fotos",
  "4 fotos",
  "2.190 produtos",
  "120 produtos",
  "Rafael, Marcos e 2 do cliente",
  "Comprovante de entrega",
  "—",
  "Registrar",
  "Registrar fim",
  "Fechar a edição",
  "Fechar edição",
  "Faltam desmontagem, entrega de volta e as fotos do retorno",
  "vira história",
  "Faltam desmontagem, retorno e entrega de volta",
  "Faltam desmontagem e entrega de volta",
  "Faltam coleta, montagem e evento",
  "Faltam coleta, entrega no local, montagem, evento, desmontagem, retorno e entrega de volta",
  "Fotos",
  "11 até agora",
  "Adicionar",
  "Ver as 11 fotos",
  "Montagem",
  "Documentos",
  "Anexar",
  "Layout do evento",
  "· cliente",
  "Abrir",
  "Equipe e veículo",
  "Estoquistas",
  "Do cliente",
  "Veículo",
  "Contato no local",
  "Rafael, Marcos",
  "2",
  "Fiorino · ABC-1D23",
  "Cristiane",
  "Histórico",
  "Edição enviada à Dutelog",
  "Momento registrado",
  "Cristiane · 24/11 15:14",
  "Guilherme · 29/01 08:02",
  "Onde",
  "Local",
  "Endereço",
  "Contato",
  "Telefone",
  "Hotel Unique",
  "Av. Brigadeiro Luís Antônio, 4700",
  "(11) 99999-0000",
  "Casa Fasano",
  "Rua Vittorio Fasano, 88",
  "Marina",
  "(11) 98888-0000",
  // O retorno ao estoque (parte 9): a ação da linha do momento e o bloco, com os dados da DEMO-Banco Cerrado que voltou.
  "Registrar retorno",
  "Registrar o retorno ao estoque",
  /^previsto .+ · \d+ itens · [\d.]+ peças foram$/,
  "Chegou em",
  "Todos",
  "Com diferença",
  "Por conferir",
  /^\d+$/,
  /^Os outros \d+ voltaram iguais$/,
  "Item",
  "Código",
  "Foi",
  "Voltou",
  "Avariadas",
  "Observação",
  ...linhasIniciais(DEMO_CERRADO_PARA_RETORNO).flatMap((linha) => [linha.nome, linha.client_item_code ?? ""]),
  /^[\d.]+$/,
  "Produtos coletados no cliente",
  /^[\d.]+ distribuídos$/,
  /^[\d.]+ peças? fo(i|ram) · [\d.]+ volta(m)? ao estoque · [\d.]+ não volt(ou|aram) · (nenhuma avariada|[\d.]+ avariadas? · a devolução nasce com elas?)$/,
  "Fotos do retorno",
  "Confirmar retorno",
  "Registrando…",
  "Conferir",
  "O que voltou ao estoque",
  /^Chegou em .+ · .+$/,
  "alça quebrada",
];

/** O bloco do retorno como a página o dá a quem opera. */
const RETORNO = { podeRegistrar: true, estado: "repouso" as const, erro: null, onConfirmar: () => undefined, onFotos: () => undefined };

describe("o preço e o fechamento da ficha", () => {
  it("o preço, a proposta e a autoria na ficha do admin; no papel wms só aparecem os dados da operação", async () => {
    const html = tela({ preco: PRECO });
    expect(textosForaDaLista(html, [...PERMITIDOS, "BTG Pactual · edição 2027 · 28 e 29/01 · Hotel Unique · PED-0007 separado · lacre 88412 · R$ 9.800,00",
      "Pedido confirmado e preço fechado", "R$ 9.800,00 · proposta anexa", "Preço fechado", "Alterar", "R$ 9.800,00", "Cobre", "Frete, equipe e montagem",
      "Proposta", "proposta-demo-cerrado-2027.pdf", "Fechado por", "Guilherme · 05/12/2026"])).toEqual([]);
    expect(html).toContain("proposta-demo-cerrado-2027.pdf");
    expect(html).toContain("Guilherme · 05/12/2026");
    expect(await violacoesDeAcessibilidade(html)).toEqual([]);
    expect(tela({ papel: "wms", preco: PRECO })).not.toMatch(/R\$|preço fechado|proposta|Fechado por|Alterar/i);
  });

  it("a edição fechada preserva o valor e a proposta; a pendência de leitura não afirma que falta o preço", () => {
    const fechada = tela({ estado: pronta(DEMO_CERRADO_FECHADA), preco: PRECO });
    expect(fechada).toContain("proposta-demo-cerrado-2027.pdf");
    expect(acoes(fechada)).not.toContain("Alterar");
    const pendente = tela({ estado: pronta(DEMO_CERRADO_RETORNADA), precoPendente: { estado: "erro", tentando: false, tentar() {} } });
    expect(pendente).toContain("Não foi possível carregar o preço.");
    expect(pendente).not.toContain("Sem preço fechado");
    expect(pendente).not.toContain("o preço fechado e as fotos");
    expect(acoes(pendente)).not.toContain("Fechar preço");
    expect(acoes(tela({ estado: pronta(DEMO_CERRADO_RETORNADA), papel: "wms" }))).not.toContain("Fechar edição");
  });
});

/** Os botões e os links de ação, pelo texto. */
function acoes(html: string): string[] {
  const dom = new JSDOM(`<!doctype html><body>${html}</body>`);
  const rotulos = [...dom.window.document.querySelectorAll("button, a, label")]
    .map((elemento) => elemento.textContent?.replace(/\s+/g, " ").trim() ?? "")
    .filter((texto) => texto && texto !== "Voltar a Eventos");
  dom.window.close();
  return rotulos;
}

/** Os aria-label dos botões de retirar a foto, na ordem da tela. */
function rotulosDeRetirar(html: string): string[] {
  const dom = new JSDOM(`<!doctype html><body>${html}</body>`);
  const rotulos = [...dom.window.document.querySelectorAll('button[aria-label^="Retirar foto "]')].map((botao) => botao.getAttribute("aria-label") ?? "");
  dom.window.close();
  return rotulos;
}

/** A DEMO-Banco Cerrado no evento com três fotos: uma na Coleta no cliente e duas na Montagem. */
const fotoEm = (id: string, momentoId: string) => ({ ...DEMO_CERRADO_NO_EVENTO.fotos[0]!, id, caminho: `eventos/BTG/${DEMO_CERRADO_NO_EVENTO.id}/fotos/${id}.jpg`, momento_id: momentoId });
const NO_EVENTO_COM_TRES_FOTOS: EdicaoView = {
  ...DEMO_CERRADO_NO_EVENTO,
  fotos: [fotoEm("ft_0000000000000001", "mo_00000001"), fotoEm("ft_0000000000000002", "mo_00000003"), fotoEm("ft_0000000000000003", "mo_00000003")],
};

const SEM_ACAO = ["Registrar", "Registrar fim", "Registrar momento", "Adicionar fotos", "Adicionar", "Anexar", "Editar", "Registrar retorno", "Confirmar retorno"];

describe("a ficha da edição na Armazenagem", () => {
  it("no evento, como a prancha: os momentos, as fotos, os documentos, a equipe, onde e o histórico", async () => {
    const html = tela();
    expect(textosForaDaLista(html, PERMITIDOS)).toEqual([]);
    for (const texto of [
      "B2B Conference DEMO-Banco Cerrado",
      "No evento",
      "BTG Pactual · edição 2027 · 28 e 29/01 · Hotel Unique · PED-0007 separado · lacre 88412",
      "Registrar momento",
      "Pedido confirmado",
      "PED-0007 · 100 itens · 2.000 peças",
      "Separar até 26/01",
      "38 volumes · lacre 88412",
      "previsto 28/01 05:00 · Faria Lima",
      "28/01 10:05 às 18:40",
      "começou 29/01 08:00",
      "Registrar fim",
      "Faltam desmontagem, retorno e entrega de volta",
      "11 até agora",
      "Ver as 11 fotos",
      "Layout do evento",
      "Fiorino · ABC-1D23",
      "Guilherme · 29/01 08:02",
      "Av. Brigadeiro Luís Antônio, 4700",
    ]) {
      expect(html, texto).toContain(texto);
    }
    // Depois da entrega, o pedido sai da bancada: o Romaneio fica, o Ver pedido não.
    expect(html).toContain('href="/pedidos/romaneio?pedido=ord_creq_0000000000000007"');
    expect(html).not.toContain("/pedidos/separar");
    expect(acoesPrincipais(html)).toEqual(["Registrar momento"]);
    expect(await violacoesDeAcessibilidade(html)).toEqual([]);
  });

  it("o input das fotos abre a câmera e aceita várias; o do documento aceita PDF, imagem e planilha", () => {
    const html = tela();
    const dom = new JSDOM(`<!doctype html><body>${html}</body>`);
    const fotos = [...dom.window.document.querySelectorAll('input[type="file"][capture]')];
    expect(fotos.length).toBeGreaterThan(0);
    for (const input of fotos) {
      expect(input.getAttribute("capture")).toBe("environment");
      expect(input.getAttribute("accept")).toBe("image/*");
      expect(input.hasAttribute("multiple")).toBe(true);
    }
    expect(dom.window.document.querySelector('input[type="file"]:not([capture])')?.getAttribute("accept")).toContain("application/pdf");
    dom.window.close();
  });

  it("confirmada sem pedido: o previsto sem hora diz só o dia; o Editar de Onde e do previsto para quem edita", async () => {
    const html = tela({ estado: pronta(SO_COLETA_CONFIRMADA, "DEMO-Banco Aurora") });
    expect(textosForaDaLista(html, PERMITIDOS)).toEqual([]);
    expect(html).toContain("previsto 28/01 até 19:00");
    expect(html).not.toContain("Pedido confirmado");
    expect(html).toContain('aria-label="Editar onde"');
    expect(html).toContain('aria-label="Editar o previsto de Montagem"');
    expect(html).toContain('aria-label="Registrar Coleta no cliente"');
    expect(acoes(html)).toContain("Adicionar fotos");
    expect(await violacoesDeAcessibilidade(html)).toEqual([]);
    // O wms opera, mas não edita o previsto nem onde.
    const wms = tela({ estado: pronta(SO_COLETA_CONFIRMADA, "DEMO-Banco Aurora"), papel: "wms" });
    expect(wms).not.toContain('aria-label="Editar onde"');
    expect(wms).not.toContain("Editar o previsto");
    expect(wms).toContain('aria-label="Registrar Coleta no cliente"');
  });

  it("em rascunho, só os dados e o Anexar", async () => {
    const html = tela({ estado: pronta(DEMO_CERRADO_RASCUNHO) });
    expect(textosForaDaLista(html, PERMITIDOS)).toEqual([]);
    expect(acoes(html)).toEqual(["Anexar"]);
    expect(await violacoesDeAcessibilidade(html)).toEqual([]);
  });

  it("enviada: Anexar e os Editar do previsto e de Onde; a primeira linha é o Pedido enviado, sem ação", async () => {
    const html = tela({ estado: pronta(DEMO_CERRADO_ENVIADA) });
    expect(textosForaDaLista(html, PERMITIDOS)).toEqual([]);
    expect(html).toContain(">Pedido enviado<");
    expect(html).not.toContain("Pedido confirmado");
    const vistas = acoes(html);
    expect(vistas).toContain("Anexar");
    expect(vistas.filter((texto) => texto === "Editar").length).toBe(8);
    for (const texto of ["Registrar", "Registrar fim", "Registrar momento", "Adicionar fotos", "Adicionar"]) expect(vistas, texto).not.toContain(texto);
    expect(html).toContain('aria-label="Editar onde"');
    expect(html).not.toContain('aria-label="Editar a equipe"');
    expect(await violacoesDeAcessibilidade(html)).toEqual([]);
  });

  it("fechada, e para quem não opera: nenhuma ação além do Romaneio", async () => {
    const fechada = tela({ estado: pronta(DEMO_CERRADO_FECHADA) });
    expect(textosForaDaLista(fechada, PERMITIDOS)).toEqual([]);
    for (const texto of SEM_ACAO) expect(acoes(fechada), texto).not.toContain(texto);
    expect(acoes(fechada)).toContain("Romaneio");
    expect(acoesPrincipais(fechada)).toEqual([]);
    expect(await violacoesDeAcessibilidade(fechada)).toEqual([]);
    const suporte = tela({ papel: "suporte", opera: false });
    for (const texto of SEM_ACAO) expect(acoes(suporte), texto).not.toContain(texto);
    expect(acoesPrincipais(suporte)).toEqual([]);
  });

  it("confirmada com o pedido: Ver pedido leva à bancada e o Separar até se edita", () => {
    const confirmada: EdicaoView = { ...DEMO_CERRADO_ENVIADA, status: "confirmado", separar_ate: "2027-01-26", confirmada_em: "2026-12-05T14:02:00.000Z", pedido: { ...DEMO_CERRADO_NO_EVENTO.pedido!, separado_em: null, lacre: null, volumes_total: null, entregue_em: null } };
    const html = tela({ estado: pronta(confirmada) });
    expect(html).toContain('href="/pedidos/separar?pedido=ord_creq_0000000000000007"');
    expect(html).not.toContain("/pedidos/romaneio");
    expect(html).toContain('aria-label="Editar o Separar até"');
  });

  it("lendo, a falha e a edição que não existe", async () => {
    const lendo = tela({ estado: { fase: "carregando" } });
    expect(lendo).toContain("data-carregando-na-regiao");
    expect(lendo).not.toContain("Edição não encontrada.");
    expect(await violacoesDeAcessibilidade(lendo)).toEqual([]);
    const falhou = tela({ estado: { fase: "falha" }, leitura: { tentando: false, tentar: () => undefined, falta: "servidor", lidaEm: null } });
    expect(falhou).toContain("Não foi possível carregar a edição.");
    expect(await violacoesDeAcessibilidade(falhou)).toEqual([]);
    const nenhuma = tela({ estado: { fase: "nao_encontrada" } });
    expect(nenhuma).toContain("Edição não encontrada.");
    expect(await violacoesDeAcessibilidade(nenhuma)).toEqual([]);
  });

  it("o Histórico segue o carregamento: lendo, a região que carrega, sem o '—'; na falha, a frase e 'Tentar de novo', sem virar vazio; lido e vazio, o '—'", async () => {
    const historico = (html: string) => {
      const dom = new JSDOM(`<!doctype html><body>${html}</body>`);
      const secao = [...dom.window.document.querySelectorAll("section")].find((item) => item.querySelector("h2")?.textContent === "Histórico");
      const conteudo = { html: secao?.innerHTML ?? "", texto: secao?.textContent ?? "" };
      dom.window.close();
      return conteudo;
    };
    const comHistorico = (historicoPendente?: NonNullable<Extract<EstadoDaFicha, { fase: "pronta" }>["historicoPendente"]>): EstadoDaFicha => ({
      ...(pronta(DEMO_CERRADO_NO_EVENTO) as Extract<EstadoDaFicha, { fase: "pronta" }>),
      historico: [],
      historicoPendente,
    });
    const lendo = tela({ estado: comHistorico({ estado: "carregando", tentando: false, tentar: () => undefined }) });
    expect(historico(lendo).html).toContain("data-carregando-na-regiao");
    expect(historico(lendo).texto).not.toContain("—");
    expect(await violacoesDeAcessibilidade(lendo)).toEqual([]);
    const falhou = tela({ estado: comHistorico({ estado: "erro", tentando: false, tentar: () => undefined, falta: "servidor" }) });
    expect(historico(falhou).texto).toContain("Não foi possível carregar o histórico.");
    expect(historico(falhou).texto).toContain("Tentar de novo");
    expect(historico(falhou).texto).not.toContain("—");
    expect(await violacoesDeAcessibilidade(falhou)).toEqual([]);
    expect(historico(tela({ estado: comHistorico() })).texto).toBe("Histórico—");
  });

  it("o marcador do passo: o feito com o check; o em curso (Evento, começado e sem o fim) vermelho, com o número, e não o check; o por fazer com o número", () => {
    const dom = new JSDOM(`<!doctype html><body>${tela()}</body>`);
    const marcador = (titulo: string) => {
      const linha = [...dom.window.document.querySelectorAll("li")].find((item) => item.querySelector("h3")?.textContent === titulo)!;
      const span = linha.querySelector('span[aria-hidden="true"]')!;
      return { check: Boolean(span.querySelector("svg")), texto: span.textContent, classe: span.getAttribute("class") ?? "" };
    };
    expect(marcador("Montagem")).toMatchObject({ check: true, texto: "" });
    expect(marcador("Montagem").classe).toContain("bg-success-soft");
    const evento = marcador("Evento");
    expect(evento).toMatchObject({ check: false, texto: "6" });
    expect(evento.classe).toContain("bg-primary");
    expect(evento.classe).not.toContain("bg-success-soft");
    expect(marcador("Desmontagem e coleta")).toMatchObject({ check: false, texto: "7" });
    expect(marcador("Desmontagem e coleta").classe).toContain("bg-muted");
    dom.window.close();
  });

  it("abaixo de lg, a linha mostra o marcador e só as colunas com dado: as vazias (o '—') ficam só no computador", () => {
    const dom = new JSDOM(`<!doctype html><body>${tela()}</body>`);
    const linhaDe = (titulo: string) => [...dom.window.document.querySelectorAll("li")].find((item) => item.querySelector("h3")?.textContent === titulo)!;
    const classes = (elemento: Element) => (elemento.getAttribute("class") ?? "").split(" ");
    for (const titulo of ["Desmontagem e coleta", "Retorno ao estoque Dutelog", "Entrega de volta no cliente", "Montagem"]) {
      const linha = linhaDe(titulo);
      const marcador = linha.querySelector('span[aria-hidden="true"]')!;
      expect(classes(marcador), titulo).not.toContain("hidden");
      const colunas = [...linha.children].slice(2);
      for (const coluna of colunas) {
        const vazia = !coluna.textContent?.trim() || coluna.textContent?.trim() === "—";
        if (vazia) expect(classes(coluna), `${titulo}: ${coluna.outerHTML}`).toEqual(expect.arrayContaining(["hidden"]));
        else expect(classes(coluna), `${titulo}: ${coluna.textContent}`).not.toContain("hidden");
      }
    }
    // A Desmontagem: as três colunas vazias, só no computador.
    expect([...linhaDe("Desmontagem e coleta").children].slice(2, 5).every((coluna) => classes(coluna).includes("lg:block"))).toBe(true);
    dom.window.close();
  });

  it("com retiraFoto, as miniaturas de Fotos têm o botão de retirar com o rótulo da foto, só ícone: os textos da tela não mudam", async () => {
    const html = tela({ retiraFoto: true });
    const rotulos = rotulosDeRetirar(html);
    const nomes = DEMO_CERRADO_NO_EVENTO.fotos.map((foto) => `Retirar ${rotuloDaFoto(DEMO_CERRADO_NO_EVENTO, foto.id)}`);
    expect(rotulos.length).toBeGreaterThan(0);
    expect(new Set(rotulos).size).toBe(rotulos.length);
    expect(rotulos.filter((rotulo) => !nomes.includes(rotulo))).toEqual([]);
    expect(textosForaDaLista(html, PERMITIDOS)).toEqual([]);
    expect(await violacoesDeAcessibilidade(html)).toEqual([]);
  });

  it("o rótulo da miniatura não disputa o topo com a lixeira: com o botão, a faixa do rótulo deixa a coluna dele livre (pr-8) e o rótulo quebra em até duas linhas; sem o botão, a faixa vai à borda", () => {
    const faixas = (html: string) => {
      const dom = new JSDOM(`<!doctype html><body>${html}</body>`);
      const miniaturas = [...dom.window.document.querySelectorAll("li.aspect-video")].map((item) => {
        const rotulo = [...item.querySelectorAll("span")].find((span) => span.textContent === "Montagem")!;
        return { faixa: rotulo.parentElement?.getAttribute("class") ?? "", rotulo: rotulo.getAttribute("class") ?? "", botao: Boolean(item.querySelector("button")) };
      });
      dom.window.close();
      return miniaturas;
    };
    const comBotao = faixas(tela({ retiraFoto: true }));
    expect(comBotao.length).toBeGreaterThan(0);
    for (const miniatura of comBotao) {
      expect(miniatura.botao).toBe(true);
      expect(miniatura.faixa.split(" ")).toEqual(expect.arrayContaining(["absolute", "pr-8"]));
      expect(miniatura.rotulo.split(" ")).toContain("line-clamp-2");
      expect(miniatura.rotulo.split(" ")).not.toContain("absolute");
    }
    for (const miniatura of faixas(tela())) expect(miniatura.faixa.split(" ")).not.toContain("pr-8");
  });

  it("com três fotos, cada miniatura tem o seu botão", () => {
    expect(rotulosDeRetirar(tela({ estado: pronta(NO_EVENTO_COM_TRES_FOTOS), retiraFoto: true })).sort()).toEqual([
      "Retirar foto 1 de Coleta no cliente",
      "Retirar foto 1 de Montagem",
      "Retirar foto 2 de Montagem",
    ]);
  });

  it("sem retiraFoto (o wms e o suporte) e na fechada, nenhum botão de retirar", () => {
    for (const papel of ["wms", "suporte"]) expect(rotulosDeRetirar(tela({ papel, retiraFoto: podeRetirarFoto(papel, "no_evento") }))).toEqual([]);
    expect(rotulosDeRetirar(tela({ estado: pronta(DEMO_CERRADO_FECHADA), retiraFoto: podeRetirarFoto("admin", "fechado") }))).toEqual([]);
  });

  it("o retorno ao estoque: no evento, o bloco e o Registrar retorno da linha; confirmada, nenhum dos dois; fechada sem o retorno gravado, sem o bloco; retornada, o que voltou", async () => {
    const noEvento = tela({ estado: pronta(DEMO_CERRADO_PARA_RETORNO), retorno: RETORNO });
    expect(textosForaDaLista(noEvento, PERMITIDOS)).toEqual([]);
    expect(noEvento).toContain("Registrar o retorno ao estoque");
    expect(acoes(noEvento)).toContain("Registrar retorno");
    expect(await violacoesDeAcessibilidade(noEvento)).toEqual([]);
    const confirmada: EdicaoView = { ...DEMO_CERRADO_PARA_RETORNO, status: "confirmado" };
    const html = tela({ estado: pronta(confirmada), retorno: null });
    expect(html).not.toContain("Registrar o retorno ao estoque");
    expect(acoes(html)).not.toContain("Registrar retorno");
    const fechada = tela({ estado: pronta(DEMO_CERRADO_FECHADA), retorno: { ...RETORNO, podeRegistrar: false } });
    expect(DEMO_CERRADO_FECHADA.retorno).toBeNull();
    expect(fechada).not.toContain("O que voltou ao estoque");
    const retornada = tela({ estado: pronta(DEMO_CERRADO_RETORNADA), retorno: { ...RETORNO, podeRegistrar: false } });
    expect(textosForaDaLista(retornada, PERMITIDOS)).toEqual([]);
    expect(retornada).toContain("O que voltou ao estoque");
    expect(retornada).not.toContain("Registrar o retorno ao estoque");
    expect(await violacoesDeAcessibilidade(retornada)).toEqual([]);
  });
});
