import { describe, expect, it } from "vitest";

import { DEMO_CERRADO_ENVIADA, DEMO_CERRADO_FECHADA, DEMO_CERRADO_NO_EVENTO, DEMO_CERRADO_RASCUNHO, DEMO_CERRADO_RETORNADA, PRECO, SO_COLETA_CONFIRMADA, feitoPor, retornada } from "@/test/eventos-ficha";

import {
  acaoDoMomento,
  campoDoInstante,
  cronogramaComPrevisto,
  fechadoPor,
  formDoPreco,
  formDoRegistro,
  instanteDoCampo,
  modoDaAcao,
  pedidoDoRegistro,
  fotosPorMomento,
  historicoDaEdicao,
  hrefDaFicha,
  linhasDaFicha,
  oQueFalta,
  podeEditarPrevisto,
  podeFecharPreco,
  podeRetirarFoto,
  rotuloDaFoto,
  subtituloDaFicha,
  textoDasFotos,
  textoDoFeito,
  textoDoPrevisto,
} from "./ficha";
import { PRECO_VAZIO } from "./proposta";
import type { EdicaoView, MomentoView } from "./tipos";

/** O R$ de formatarReais (lib/dominio) vem com espaço que não quebra. */
const reais = (texto: string) => texto.replace(/R\$ /g, "R$\u00a0");

/**
 * A ficha da edição na Armazenagem (docs/mockups/EventosWmsFicha.dc.html;
 * eventos, parte 8): as linhas momento a momento, o previsto e o feito como a
 * prancha escreve, o que falta para fechar e o histórico. As regras puras; a
 * tela fica em pages/evento-view.test.tsx. Dados sintéticos
 * (src/test/eventos-ficha.ts).
 */

const demoCerrado = DEMO_CERRADO_NO_EVENTO;
const doTipo = (view: EdicaoView, tipo: MomentoView["tipo"]) => view.cronograma.find((item) => item.tipo === tipo)!;
const coleta = doTipo(demoCerrado, "coleta_no_cliente");
const montagem = doTipo(demoCerrado, "montagem");
const evento = doTipo(demoCerrado, "evento");

/** A DEMO-Banco Cerrado com três fotos: uma na Coleta no cliente e duas na Montagem, nesta ordem. */
const fotoEm = (id: string, momentoId: string) => ({ ...demoCerrado.fotos[0]!, id, caminho: `eventos/BTG/${demoCerrado.id}/fotos/${id}.jpg`, momento_id: momentoId });
/** Retornada, com tudo feito menos a entrega de volta, e a foto do retorno (parte 10: sem ela, faltariam as fotos). */
const soEntregaDeVolta: EdicaoView = {
  ...demoCerrado,
  status: "retornado",
  cronograma: demoCerrado.cronograma.map((item) => (item.tipo === "entrega_de_volta" || item.feito ? item : { ...item, feito: feitoPor("2027-01-30T12:00:00.000Z") })),
  fotos: [...demoCerrado.fotos, fotoEm("ft_0000000000000030", doTipo(demoCerrado, "retorno_ao_estoque").id)],
};
const comTresFotos: EdicaoView = {
  ...demoCerrado,
  fotos: [fotoEm("ft_0000000000000001", coleta.id), fotoEm("ft_0000000000000002", montagem.id), fotoEm("ft_0000000000000003", montagem.id)],
};
/** E mais um momento "outro", o Ensaio, com a quarta foto. */
const ensaio: MomentoView = { id: "mo_000000e1", tipo: "outro", rotulo: "Ensaio", previsto: { data: "2027-01-28", hora: "17:00", ate: null, local: null, observacao: null }, feito: null };
const comOutro: EdicaoView = { ...comTresFotos, cronograma: [...comTresFotos.cronograma, ensaio], fotos: [...comTresFotos.fotos, fotoEm("ft_0000000000000004", ensaio.id)] };

const tudoFeito = DEMO_CERRADO_FECHADA;
const rascunho = DEMO_CERRADO_RASCUNHO;
const enviadaComSolicitacao = DEMO_CERRADO_ENVIADA;

describe("as linhas da ficha", () => {
  it("as linhas na ordem da prancha: pedido, separado, os sete momentos e fechar", () => {
    expect(linhasDaFicha(demoCerrado, "admin").map((l) => l.titulo)).toEqual([
      "Pedido confirmado",
      "Separado",
      "Coleta no cliente",
      "Entrega no local",
      "Montagem",
      "Evento",
      "Desmontagem e coleta",
      "Retorno ao estoque Dutelog",
      "Entrega de volta no cliente",
      "Fechar a edição",
    ]);
    expect(linhasDaFicha(demoCerrado, "admin").map((l) => l.acao)).toEqual([null, "ver_pedido", "editar", "editar", "editar", "registrar_fim", "registrar", "registrar_retorno", "registrar", null]);
    expect(linhasDaFicha(demoCerrado, "suporte").map((l) => l.acao)).toEqual([null, "ver_pedido", null, null, null, null, null, null, null, null]);
  });

  it("em curso: só o momento começado, com fim previsto e sem o fim (o Evento da prancha); o terminado, o sem fim previsto e as linhas sem momento, não", () => {
    expect(linhasDaFicha(demoCerrado, "suporte").map((l) => l.emCurso)).toEqual([false, false, false, false, false, true, false, false, false, false]);
    expect(linhasDaFicha(tudoFeito, "admin").some((l) => l.emCurso)).toBe(false);
  });

  it("os dados de cada linha: o pedido, o separado, a coleta, o comprovante, a equipe e as fotos", () => {
    const linhas = linhasDaFicha(demoCerrado, "admin");
    expect(linhas[0]).toMatchObject({ dado: "PED-0007 · 100 itens · 2.000 peças", feito: "05/12 11:02", prazo: "Separar até 26/01", quem: null });
    expect(linhas[1]).toMatchObject({ previsto: "no armazém", feito: "26/01 16:40", dado: "38 volumes · lacre 88412", quem: null });
    expect(linhas[2]).toMatchObject({ previsto: "previsto 28/01 05:00 · Faria Lima", feito: "28/01 05:10", quem: "Guilherme", dado: "2.190 produtos", fotos: 1, momento_id: "mo_00000001" });
    expect(linhas[3]).toMatchObject({ dado: "Comprovante de entrega", fotos: 0 });
    expect(linhas[4]).toMatchObject({ feito: "28/01 10:05 às 18:40", dado: "Rafael, Marcos e 2 do cliente", fotos: 6 });
    expect(linhas[5]).toMatchObject({ feito: "começou 29/01 08:00", dado: "Rafael, Marcos e 2 do cliente", fotos: 4 });
    expect(linhas[9]).toMatchObject({ previsto: "vira história", dado: "Faltam desmontagem, retorno e entrega de volta", acao: null, momento_id: null });
  });

  it("o previsto e o feito como a prancha escreve", () => {
    expect(textoDoPrevisto(coleta)).toBe("previsto 28/01 05:00 · Faria Lima");
    expect(textoDoPrevisto(montagem)).toBe("previsto 28/01 10:00 às 19:00");
    expect(textoDoFeito(montagem.feito)).toBe("28/01 10:05 às 18:40");
    expect(textoDoFeito(evento.feito)).toBe("começou 29/01 08:00");
    // Sem o fim previsto, o feito é o instante: a coleta não "começou", aconteceu.
    expect(textoDoFeito(coleta.feito, false)).toBe("28/01 05:10");
    expect(textoDoFeito(null)).toBeNull();
    expect([textoDasFotos(0), textoDasFotos(1), textoDasFotos(6)]).toEqual([null, "1 foto", "6 fotos"]);
  });

  it("o previsto sem hora diz só o dia: a hora só é obrigatória na entrega no local", () => {
    const montagemSemHora = { ...montagem, previsto: { ...montagem.previsto, hora: null } };
    expect(textoDoPrevisto({ ...coleta, previsto: { ...coleta.previsto, hora: null } })).toBe("previsto 28/01 · Faria Lima");
    expect(textoDoPrevisto(montagemSemHora)).toBe("previsto 28/01 até 19:00");
    expect(textoDoPrevisto({ ...montagemSemHora, previsto: { ...montagemSemHora.previsto, ate: null } })).toBe("previsto 28/01");
  });

  it("o que falta: os momentos sem feito, e nada quando tudo foi registrado", () => {
    expect(oQueFalta(demoCerrado)).toBe("Faltam desmontagem, retorno e entrega de volta");
    expect(oQueFalta(soEntregaDeVolta)).toBe("Falta a entrega de volta");
    expect(oQueFalta(tudoFeito)).toBeNull();
  });

  it("o link da ficha", () => {
    expect(hrefDaFicha("ced_0123456789abcdef")).toBe("/eventos/edicao?id=ced_0123456789abcdef");
  });

  it("em rascunho e enviado nenhuma linha tem ação: o registro é de confirmado a retornado, e o Separar até, de confirmado e separado", () => {
    expect(linhasDaFicha(rascunho, "admin").map((l) => l.acao).filter(Boolean)).toEqual([]);
    expect(linhasDaFicha(enviadaComSolicitacao, "admin").map((l) => l.acao).filter(Boolean)).toEqual([]);
  });

  it("a primeira linha: em enviado, 'Pedido enviado' com o número da solicitação, sem feito e sem ação; de confirmado em diante, 'Pedido confirmado'", () => {
    expect(linhasDaFicha(enviadaComSolicitacao, "admin")[0]).toMatchObject({ titulo: "Pedido enviado", dado: "PED-0007", feito: null, acao: null });
    const confirmada = { ...enviadaComSolicitacao, status: "confirmado" as const, separar_ate: "2027-01-26" };
    expect(linhasDaFicha(confirmada, "admin")[0]).toMatchObject({ titulo: "Pedido confirmado", acao: "editar_separar_ate" });
    // O Separar até é da coordenação: o wms não o edita.
    expect(linhasDaFicha(confirmada, "wms")[0]).toMatchObject({ titulo: "Pedido confirmado", acao: null });
  });

  it("a edição cancelada não leva ao pedido", () => {
    expect(linhasDaFicha({ ...demoCerrado, status: "cancelado" }, "admin").map((l) => l.acao).filter(Boolean)).toEqual([]);
  });
});

describe("a ação de cada momento", () => {
  it("fora de confirmado a retornado ou sem operar, nenhuma; o retorno se registra só no evento, por quem opera", () => {
    expect(acaoDoMomento(coleta, "fechado", true)).toBeNull();
    expect(acaoDoMomento(coleta, "enviado", true)).toBeNull();
    expect(acaoDoMomento(coleta, "no_evento", false)).toBeNull();
    const retorno = doTipo(demoCerrado, "retorno_ao_estoque");
    expect(acaoDoMomento(retorno, "no_evento", true)).toBe("registrar_retorno");
    expect(acaoDoMomento(retorno, "confirmado", true)).toBeNull();
    expect(acaoDoMomento(retorno, "separado", true)).toBeNull();
    expect(acaoDoMomento(retorno, "retornado", true)).toBeNull();
    expect(acaoDoMomento(retorno, "no_evento", false)).toBeNull();
  });

  it("sem feito, registrar; com início e fim previsto, registrar o fim; o resto, editar", () => {
    expect(acaoDoMomento(doTipo(demoCerrado, "desmontagem"), "confirmado", true)).toBe("registrar");
    expect(acaoDoMomento(evento, "no_evento", true)).toBe("registrar_fim");
    expect(acaoDoMomento({ ...evento, tipo: "outro", rotulo: "Coquetel", previsto: { ...evento.previsto, ate: null } }, "no_evento", true)).toBe("registrar_fim");
    expect(acaoDoMomento(montagem, "retornado", true)).toBe("editar");
    expect(acaoDoMomento(coleta, "separado", true)).toBe("editar");
  });
});

describe("o resto da ficha", () => {
  it("o previsto se edita pela coordenação em enviado e confirmado", () => {
    expect(podeEditarPrevisto("admin", "enviado")).toBe(true);
    expect(podeEditarPrevisto("interno", "confirmado")).toBe(true);
    expect(podeEditarPrevisto("owner", "separado")).toBe(false);
    expect(podeEditarPrevisto("wms", "enviado")).toBe(false);
    expect(podeEditarPrevisto("suporte", "confirmado")).toBe(false);
  });

  it("as fotos por momento", () => {
    expect(Object.fromEntries(fotosPorMomento(demoCerrado.fotos))).toEqual({ mo_00000001: 1, mo_00000003: 6, mo_00000004: 4 });
  });

  it("o subtítulo: o cliente, a edição, as datas, o local e o pedido", () => {
    expect(subtituloDaFicha(demoCerrado, "BTG Pactual")).toBe("BTG Pactual · edição 2027 · 28 e 29/01 · Hotel Unique · PED-0007 separado · lacre 88412");
    expect(subtituloDaFicha(enviadaComSolicitacao, "")).toBe("BTG · edição 2027 · 28 e 29/01 · Hotel Unique · PED-0007");
  });

  it("o histórico: do mais novo ao mais antigo, um por evento, com quem e quando", () => {
    expect(
      historicoDaEdicao([
        { id: "e1", type: "evento.edicao_enviada", title: "Edição enviada à Dutelog", occurred_at: "2026-11-24T18:14:00.000Z", actor: { name: "Cristiane" } },
        { id: "e3", type: "evento.momento_registrado", title: "Momento registrado", occurred_at: "2027-01-29T11:02:00.000Z", actor: { name: "Guilherme" } },
        { id: "e2", type: "evento.edicao_salva", title: "Edição do evento salva", occurred_at: "2026-12-05T14:02:00.000Z", actor: { name: null } },
        { id: "e4", type: "evento.edicao_salva", title: "Edição do evento salva", occurred_at: "2026-12-05T14:03:00.000Z", actor: { name: "Guilherme" } },
      ]),
    ).toEqual([
      { id: "e3", titulo: "Momento registrado", linha: "Guilherme · 29/01 08:02" },
      { id: "e4", titulo: "Edição do evento salva", linha: "Guilherme · 05/12 11:03" },
      { id: "e2", titulo: "Edição do evento salva", linha: "05/12 11:02" },
      { id: "e1", titulo: "Edição enviada à Dutelog", linha: "Cristiane · 24/11 15:14" },
    ]);
  });
});

describe("o que cada diálogo manda (nenhum campo undefined)", () => {
  const semUndefined = (valor: object) => expect(JSON.stringify(valor, (_k, v) => (v === undefined ? "UNDEFINED" : v))).not.toContain("UNDEFINED");
  const confirmada = { ...demoCerrado, status: "confirmado" as const, pedido: { ...demoCerrado.pedido!, entregue_em: null }, cronograma: demoCerrado.cronograma.map((item) => (item.tipo === "entrega_no_local" ? { ...item, feito: null } : item)) };

  it("o campo da hora em São Paulo e de volta", () => {
    expect(campoDoInstante("2027-01-28T13:05:00.000Z")).toBe("2027-01-28T10:05");
    expect(instanteDoCampo("2027-01-28T10:05")).toBe("2027-01-28T10:05:00-03:00");
    expect(instanteDoCampo("  ")).toBeNull();
  });

  it("o modo de cada ação: a entrega do pedido ainda não entregue pede quem levou; o Editar é a correção", () => {
    const entrega = doTipo(confirmada, "entrega_no_local");
    expect(modoDaAcao(confirmada, entrega, "registrar")).toBe("entrega");
    expect(modoDaAcao(demoCerrado, doTipo(demoCerrado, "desmontagem"), "registrar")).toBe("registrar");
    expect(modoDaAcao(demoCerrado, evento, "registrar_fim")).toBe("registrar_fim");
    expect(modoDaAcao(demoCerrado, montagem, "editar")).toBe("corrigir");
  });

  it("registrar: o início, e o fim e a observação só quando preenchidos", () => {
    const form = { ...formDoRegistro(demoCerrado, doTipo(demoCerrado, "desmontagem"), "registrar"), inicio: "2027-01-29T20:05" };
    const pedido = pedidoDoRegistro(demoCerrado, form, "chave-0001");
    expect(pedido).toEqual({ edition_id: demoCerrado.id, momento_id: "mo_00000005", inicio: "2027-01-29T20:05:00-03:00", idempotency_key: "chave-0001" });
    semUndefined(pedido);
  });

  it("registrar o fim: só o fim e a observação", () => {
    const form = { ...formDoRegistro(demoCerrado, evento, "registrar_fim"), fim: "2027-01-29T20:10", observacao: "Tudo certo" };
    expect(pedidoDoRegistro(demoCerrado, form, "chave-0002")).toEqual({ edition_id: demoCerrado.id, momento_id: "mo_00000004", fim: "2027-01-29T20:10:00-03:00", observacao: "Tudo certo", idempotency_key: "chave-0002" });
  });

  it("a correção leva a versão e o que está no formulário; a do pedido, só a observação, e a vazia apaga", () => {
    const form = formDoRegistro(demoCerrado, montagem, "corrigir");
    expect(form).toMatchObject({ inicio: "2027-01-28T10:05", fim: "2027-01-28T18:40", observacao: "" });
    expect(pedidoDoRegistro(demoCerrado, { ...form, inicio: "2027-01-28T10:00" }, "chave-0003")).toEqual({
      edition_id: demoCerrado.id,
      momento_id: "mo_00000003",
      inicio: "2027-01-28T10:00:00-03:00",
      fim: "2027-01-28T18:40:00-03:00",
      observacao: "",
      corrigir: true,
      expected_edicao: 9,
      idempotency_key: "chave-0003",
    });
    const doPedido = formDoRegistro(demoCerrado, doTipo(demoCerrado, "entrega_no_local"), "corrigir");
    expect(pedidoDoRegistro(demoCerrado, { ...doPedido, observacao: "Doca 2" }, "chave-0004")).toEqual({
      edition_id: demoCerrado.id,
      momento_id: "mo_00000002",
      observacao: "Doca 2",
      corrigir: true,
      expected_edicao: 9,
      idempotency_key: "chave-0004",
    });
  });

  it("a entrega do pedido: quem levou e a placa, sem início; quem recebeu só preenchido", () => {
    const form = { ...formDoRegistro(confirmada, doTipo(confirmada, "entrega_no_local"), "entrega"), quem_levou: " Rafael ", placa: "ABC1D23" };
    const pedido = pedidoDoRegistro(confirmada, form, "chave-0005");
    expect(pedido).toEqual({ edition_id: demoCerrado.id, momento_id: "mo_00000002", entrega: { quem_levou: "Rafael", placa: "ABC1D23" }, idempotency_key: "chave-0005" });
    semUndefined(pedido);
  });

  it("o Editar do previsto: o cronograma inteiro, com os ids, só a linha mudada; a hora vazia vai null", () => {
    const cronograma = cronogramaComPrevisto(SO_COLETA_CONFIRMADA, "mo_000000b1", { data: "2027-01-27", hora: "", ate: "", local: "Portaria", observacao: "" });
    expect(cronograma).toEqual([
      { id: "mo_000000b1", tipo: "coleta_no_cliente", data: "2027-01-27", hora: null, ate: null, local: "Portaria", observacao: null },
      { id: "mo_000000b2", tipo: "montagem", data: "2027-01-28", hora: null, ate: "19:00", local: null, observacao: null },
      { id: "mo_000000b3", tipo: "evento", data: "2027-01-29", hora: "08:00", ate: null, local: null, observacao: null },
    ]);
    semUndefined(cronograma);
    expect(JSON.stringify(cronograma)).not.toContain('""');
  });
});

describe("a retirada da foto (decisão 16 da spec)", () => {
  it("retira a foto só a coordenação, de confirmado a retornado", () => {
    for (const papel of ["owner", "admin", "interno"]) {
      expect((["confirmado", "separado", "no_evento", "retornado"] as const).map((status) => podeRetirarFoto(papel, status))).toEqual([true, true, true, true]);
      expect((["rascunho", "enviado", "fechado", "cancelado"] as const).map((status) => podeRetirarFoto(papel, status))).toEqual([false, false, false, false]);
    }
    expect(["wms", "suporte", "cliente", null].map((papel) => podeRetirarFoto(papel, "no_evento"))).toEqual([false, false, false, false]);
  });

  it("o rótulo da foto: a posição entre as do mesmo momento, com o nome dele; a foto de fora da edição e a sem momento no cronograma não têm rótulo", () => {
    expect(rotuloDaFoto(comTresFotos, "ft_0000000000000003")).toBe("foto 2 de Montagem");
    expect(rotuloDaFoto(comTresFotos, "ft_0000000000000002")).toBe("foto 1 de Montagem");
    expect(rotuloDaFoto(comTresFotos, "ft_0000000000000001")).toBe("foto 1 de Coleta no cliente");
    expect(rotuloDaFoto(comOutro, "ft_0000000000000004")).toBe("foto 1 de Ensaio");
    expect(rotuloDaFoto(comTresFotos, "ft_ffffffffffffffff")).toBeNull();
    expect(rotuloDaFoto({ ...comTresFotos, fotos: comTresFotos.fotos.map((foto) => ({ ...foto, momento_id: null })) }, "ft_0000000000000001")).toBeNull();
    expect(rotuloDaFoto({ ...comTresFotos, fotos: comTresFotos.fotos.map((foto) => ({ ...foto, momento_id: "mo_ffffffff" })) }, "ft_0000000000000001")).toBeNull();
  });
});

describe("o preço fechado e o fechamento da edição (parte 10)", () => {
  it("o que falta numa conta só: os momentos, o preço (só de quem lê valores) e as fotos do retorno, com o verbo que concorda", () => {
    expect(oQueFalta(retornada(), { ...PRECO, fechado_cents: null })).toBe("Faltam o preço fechado e as fotos do retorno");
    expect(oQueFalta(retornada(), null)).toBe("Faltam o preço fechado e as fotos do retorno");
    expect(oQueFalta(retornada(), undefined)).toBe("Faltam as fotos do retorno");
    expect(oQueFalta(retornada({ fotoDoRetorno: true }), { ...PRECO, fechado_cents: null })).toBe("Falta o preço fechado");
    expect(oQueFalta(retornada({ fotoDoRetorno: true }), PRECO)).toBeNull();
    expect(oQueFalta(retornada({ fotoDoRetorno: true }), undefined)).toBeNull();
    // O caso misto da prancha: os momentos sem o artigo, o preço e as fotos com ele.
    expect(oQueFalta(DEMO_CERRADO_RETORNADA, null)).toBe("Faltam desmontagem, entrega de volta, o preço fechado e as fotos do retorno");
    expect(oQueFalta(DEMO_CERRADO_RETORNADA, undefined)).toBe("Faltam desmontagem, entrega de volta e as fotos do retorno");
  });

  it("o preço e as fotos do retorno só contam na retornada: no evento, o retorno ainda não foi registrado; a fechada é história", () => {
    expect(oQueFalta(demoCerrado, null)).toBe("Faltam desmontagem, retorno e entrega de volta");
    expect(oQueFalta({ ...demoCerrado, status: "confirmado" }, null)).toBe("Faltam desmontagem, retorno e entrega de volta");
    expect(tudoFeito.fotos.some((foto) => foto.momento_id === doTipo(tudoFeito, "retorno_ao_estoque").id)).toBe(false);
    expect(oQueFalta(tudoFeito, null)).toBeNull();
  });

  it("a linha Fechar a edição tem a ação só em retornado e só para quem confirma, com o que falta da mesma conta", () => {
    expect(linhasDaFicha(retornada(), "admin", PRECO).at(-1)?.acao).toBe("fechar");
    for (const papel of ["owner", "interno"]) expect(linhasDaFicha(retornada(), papel).at(-1)?.acao, papel).toBe("fechar");
    for (const papel of ["wms", "suporte", null]) expect(linhasDaFicha(retornada(), papel, undefined).at(-1)?.acao, String(papel)).toBeNull();
    expect(linhasDaFicha(demoCerrado, "admin", PRECO).at(-1)?.acao).toBeNull();
    expect(linhasDaFicha(tudoFeito, "admin", PRECO).at(-1)?.acao).toBeNull();
    expect(linhasDaFicha(retornada(), "admin", { ...PRECO, fechado_cents: null }).at(-1)?.dado).toBe("Faltam o preço fechado e as fotos do retorno");
    expect(linhasDaFicha(retornada(), "wms").at(-1)?.dado).toBe("Faltam as fotos do retorno");
  });

  it("o pedido confirmado com o preço: o título e o valor, com a proposta anexa; sem o preço, e para quem não lê valores, Pedido confirmado", () => {
    expect(linhasDaFicha(demoCerrado, "admin", PRECO)[0]).toMatchObject({ titulo: "Pedido confirmado e preço fechado", valor: reais("R$ 9.800,00 · proposta anexa") });
    expect(linhasDaFicha(demoCerrado, "admin", { ...PRECO, documentos: [] })[0]?.valor).toBe(reais("R$ 9.800,00"));
    expect(linhasDaFicha(demoCerrado, "admin", { ...PRECO, fechado_cents: null })[0]).toMatchObject({ titulo: "Pedido confirmado", valor: null });
    expect(linhasDaFicha(demoCerrado, "admin", null)[0]).toMatchObject({ titulo: "Pedido confirmado", valor: null });
    expect(linhasDaFicha(demoCerrado, "wms")[0]).toMatchObject({ titulo: "Pedido confirmado", valor: null });
    expect(linhasDaFicha(demoCerrado, "admin", PRECO).slice(1).every((linha) => linha.valor === null)).toBe(true);
  });

  it("o cabeçalho leva o preço fechado no fim, só com ele", () => {
    expect(subtituloDaFicha(demoCerrado, "BTG Pactual", PRECO)).toBe(reais("BTG Pactual · edição 2027 · 28 e 29/01 · Hotel Unique · PED-0007 separado · lacre 88412 · R$ 9.800,00"));
    expect(subtituloDaFicha(demoCerrado, "BTG Pactual", { ...PRECO, fechado_cents: null })).toBe("BTG Pactual · edição 2027 · 28 e 29/01 · Hotel Unique · PED-0007 separado · lacre 88412");
    expect(subtituloDaFicha(demoCerrado, "BTG Pactual", undefined)).not.toContain("R$");
  });

  it("Fechado por: quem fechou e o dia com o ano, na hora de São Paulo", () => {
    expect(fechadoPor(PRECO)).toBe("Guilherme · 05/12/2026");
    // 23:30 de 05/12 em São Paulo já é 06/12 em UTC.
    expect(fechadoPor({ ...PRECO, fechado_em: "2026-12-06T02:30:00.000Z" })).toBe("Guilherme · 05/12/2026");
    expect(fechadoPor({ ...PRECO, fechado_por: null })).toBe("05/12/2026");
    expect(fechadoPor({ ...PRECO, fechado_por: null, fechado_em: null })).toBeNull();
  });

  it("Fechar preço e Alterar: quem escreve valores (owner, admin e financeiro), de confirmado a retornado", () => {
    for (const papel of ["owner", "admin", "financeiro"]) {
      expect((["confirmado", "separado", "no_evento", "retornado"] as const).map((status) => podeFecharPreco(papel, status)), papel).toEqual([true, true, true, true]);
      expect((["rascunho", "enviado", "fechado", "cancelado"] as const).map((status) => podeFecharPreco(papel, status)), papel).toEqual([false, false, false, false]);
    }
    expect(["interno", "wms", "suporte", "comercial", "cliente", null].map((papel) => podeFecharPreco(papel, "retornado"))).toEqual([false, false, false, false, false, false]);
  });

  it("o formulário do Alterar abre com o preço em reais e o que ele cobre, sem proposta; sem preço, vazio", () => {
    expect(formDoPreco(PRECO)).toEqual({ preco: reais("R$ 9.800,00"), cobre: "Frete, equipe e montagem", proposta: null });
    expect(formDoPreco({ ...PRECO, fechado_cents: null, fechado_observacao: null })).toEqual(PRECO_VAZIO);
    expect(formDoPreco(null)).toEqual(PRECO_VAZIO);
  });

  it("o histórico não mostra o preço fechado a quem não lê valores: o título revelaria o fechamento", () => {
    const eventos = [
      { id: "e1", type: "evento.edicao_confirmada", title: "Edição confirmada", occurred_at: "2026-12-05T14:02:00.000Z", actor: { name: "Guilherme" } },
      { id: "e2", type: "evento.preco_fechado", title: "Preço fechado", occurred_at: "2026-12-05T14:02:01.000Z", actor: { name: "Guilherme" } },
      { id: "e3", type: "evento.edicao_fechada", title: "Edição fechada", occurred_at: "2027-02-03T12:00:00.000Z", actor: { name: "Guilherme" } },
    ];
    expect(historicoDaEdicao(eventos, true).map((linha) => linha.titulo)).toEqual(["Edição fechada", "Preço fechado", "Edição confirmada"]);
    expect(historicoDaEdicao(eventos, false).map((linha) => linha.titulo)).toEqual(["Edição fechada", "Edição confirmada"]);
    // Sem dizer, a ficha não mostra o preço.
    expect(historicoDaEdicao(eventos).map((linha) => linha.titulo)).toEqual(["Edição fechada", "Edição confirmada"]);
  });
});
