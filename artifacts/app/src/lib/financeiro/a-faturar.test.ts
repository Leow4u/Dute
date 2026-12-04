import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  DIAS_PARA_FATURAR,
  autorizacaoDoFinanceiro,
  competenciaDoFinanceiro,
  demandaDoFinanceiro,
  diasNaEtapa,
  filtrarLinhas,
  fonteDoValor,
  formComVencimento,
  formInicial,
  gruposPorCliente,
  linhaAFaturar,
  linhaDaArmazenagem,
  linhaDaMedicao,
  medicaoDoFinanceiro,
  mesPorExtenso,
  numerosDaFila,
  pagamentoDoContrato,
  pedidoDaEmissao,
  pedidoDaNf,
  pendenciasDoFinanceiro,
  podeMarcarNaNf,
  problemasDaNf,
  rotuloDaLinha,
  textoDaEmissao,
  textoDoRegistro,
  valorDaRv,
  type AutorizacaoDoFinanceiro,
  type DemandaDoFinanceiro,
  type FormDaNf,
} from "./a-faturar";
import { LEGACY_CUSTOMER_CODE } from "../operations";
import { CALLABLES_DO_FINANCEIRO } from "./api";

/**
 * A fila A faturar do Financeiro (parte 4.1b): a mesma regra de registerNf
 * (functions/financeiro/src/domain/fatura.ts), para a tela só deixar marcar
 * o que o servidor fatura. Dados sintéticos.
 */

const AGORA = new Date("2026-10-23T15:00:00.000Z");
/** O R$ de formatarReais (lib/dominio) vem com espaço que não quebra. */
const reais = (texto: string) => texto.replace(/R\$ /g, "R$\u00a0");
const HOJE = "2026-10-23";

function demanda(numero: string, extra: Record<string, unknown> = {}): DemandaDoFinanceiro {
  const lida = demandaDoFinanceiro(numero, {
    customer_code: "ITAU",
    customer_name: "DEMO-Banco Aurora",
    contrato_id: "ctr_itau",
    titulo: `Serviço ${numero}`,
    etapa: "a_faturar",
    etapa_desde: "2026-10-20T12:00:00.000Z",
    validacao: { rv: 2, autorizacao: "pedido_aceite" },
    autorizacao_ids: ["aut_itau"],
    ...extra,
  });
  if (!lida) throw new Error(`demanda ${numero} fora da fila`);
  return lida;
}

function autorizacoes(...lista: Array<[string, Record<string, unknown>]>): Map<string, AutorizacaoDoFinanceiro> {
  return new Map(lista.map(([id, dados]) => [id, autorizacaoDoFinanceiro(id, dados)]));
}

const ITAU = autorizacoes([
  "aut_itau",
  { customer_code: "ITAU", status: "registrada", tipo: "pedido_aceite", pedido: "4500000009", aceite: "ACE-1", demandas: [{ numero: "10045", rv: 2 }] },
]);

describe("a demanda na fila do Financeiro", () => {
  it("lê só A faturar e Aguardando autorização; faturada, perdida e as outras ficam fora", () => {
    expect(demanda("10045")).toMatchObject({ numero: "10045", customerCode: "ITAU", cliente: "DEMO-Banco Aurora", rv: 2, autorizacao: "pedido_aceite", autorizacaoIds: ["aut_itau"] });
    for (const etapa of ["faturada", "perdida", "para_planejar", "cancelada"]) expect(demandaDoFinanceiro("1", { etapa }), etapa).toBeNull();
    // O campo antigo autorizacao_id também vale, sem repetir.
    expect(demanda("10046", { autorizacao_id: "aut_itau", autorizacao_ids: ["aut_itau", "aut_2"] }).autorizacaoIds).toEqual(["aut_itau", "aut_2"]);
  });

  it("pronta quando o contrato pede autorização e ela está registrada, do mesmo cliente e citando a RV validada", () => {
    const linha = linhaAFaturar(demanda("10045"), ITAU, 1_234_500);
    expect([linha.situacao, linha.origem, linha.autorizacaoTexto, rotuloDaLinha(linha)]).toEqual(["pronta", "RV 2", "Pedido 4500000009 · aceite ACE-1", "10045 – RV02"]);
  });

  it("não fica pronta pelos mesmos motivos que registerNf recusa", () => {
    const cancelada = autorizacoes(["aut_itau", { customer_code: "ITAU", status: "cancelada" }]);
    const deOutroCliente = autorizacoes(["aut_itau", { customer_code: "SAFRA", status: "registrada" }]);
    const outraRv = autorizacoes(["aut_itau", { customer_code: "ITAU", status: "registrada", demandas: [{ numero: "10045", rv: 1 }] }]);
    expect(linhaAFaturar(demanda("10045"), cancelada, 100).situacao).toBe("sem_autorizacao");
    expect(linhaAFaturar(demanda("10045"), deOutroCliente, 100).situacao).toBe("sem_autorizacao");
    expect(linhaAFaturar(demanda("10045"), outraRv, 100).situacao).toBe("rv_diferente");
    expect(linhaAFaturar(demanda("10045", { etapa: "aguardando_autorizacao" }), ITAU, 100).situacao).toBe("aguardando_autorizacao");
    expect(linhaAFaturar(demanda("10045", { medicao_pendente: true }), ITAU, 100).situacao).toBe("medicao_pendente");
    expect(linhaAFaturar(demanda("10045"), ITAU, null).situacao).toBe("sem_valor");
  });

  it("sem exigência de autorização no contrato, a validação do cliente basta", () => {
    const linha = linhaAFaturar(demanda("10060", { validacao: { rv: 0, autorizacao: "nenhuma" }, autorizacao_ids: [] }), new Map(), 50_000);
    expect([linha.situacao, linha.autorizacaoTexto, rotuloDaLinha(linha)]).toEqual(["pronta", "Sem exigência de autorização", "10060"]);
  });

  it("a demanda por demanda num contrato que autoriza pela medição fica pronta sem autorização: ela não entra em medição", () => {
    const linha = linhaAFaturar(demanda("10061", { validacao: { rv: 0, etapa: "a_faturar", autorizacao: "medicao_aprovada" }, autorizacao_ids: [] }), new Map(), 50_000);
    // Antes, "Sem autorização registrada", como o servidor recusava, e nada no Comercial a destravava.
    expect([linha.situacao, linha.autorizacaoTexto]).toEqual(["pronta", "Sem exigência de autorização"]);
  });

  it("o valor sai da RV validada; a demanda sem RV não tem de onde ler", () => {
    const daRv = demanda("10045");
    expect(fonteDoValor(daRv)).toBe("quotes/10045/revisoes/2");
    expect(valorDaRv({ total_cents: 1_234_500 })).toBe(1_234_500);
    expect(valorDaRv({ total_cents: "1234" })).toBeNull();
    expect(fonteDoValor(demanda("10070", { validacao: { autorizacao: "pedido_aceite" } }))).toBeNull();
  });
});

describe("a NF", () => {
  const prontaAurora = linhaAFaturar(demanda("10045"), ITAU, 1_234_500);
  const outraAurora = linhaAFaturar(demanda("10046", { validacao: { rv: 0, autorizacao: "pedido_aceite" } }), ITAU, 250_000);
  const horizonte = linhaAFaturar(demanda("10060", { customer_code: "SAFRA", customer_name: "DEMO-Banco Horizonte", validacao: { rv: 0, autorizacao: "nenhuma" }, autorizacao_ids: [] }), new Map(), 50_000);

  it("é de um cliente só: com uma demanda marcada, só as prontas do mesmo cliente entram", () => {
    expect(podeMarcarNaNf(prontaAurora, [])).toBe(true);
    expect(podeMarcarNaNf(outraAurora, [prontaAurora])).toBe(true);
    expect(podeMarcarNaNf(horizonte, [prontaAurora])).toBe(false);
    expect(podeMarcarNaNf(linhaAFaturar(demanda("10047"), new Map(), 100), [])).toBe(false);
  });

  it("os grupos vêm por cliente, com o total; a busca acha número, cliente, título ou pedido", () => {
    expect(gruposPorCliente([horizonte, outraAurora, prontaAurora]).map((grupo) => [grupo.cliente, grupo.linhas.map((linha) => linha.demanda.numero), grupo.totalCents])).toEqual([
      ["DEMO-Banco Aurora", ["10045", "10046"], 1_484_500],
      ["DEMO-Banco Horizonte", ["10060"], 50_000],
    ]);
    expect(filtrarLinhas([prontaAurora, horizonte], "horizonte").map((linha) => linha.demanda.numero)).toEqual(["10060"]);
    expect(filtrarLinhas([prontaAurora, horizonte], "4500000009").map((linha) => linha.demanda.numero)).toEqual(["10045"]);
    expect(filtrarLinhas([prontaAurora, horizonte], "  ")).toHaveLength(2);
  });

  it("o formulário confere número, série, emissão (não no futuro), vencimento depois da emissão e a observação", () => {
    const form: FormDaNf = { ...formInicial(HOJE, null), numero: "1234", vencimento: "2026-11-20" };
    expect(problemasDaNf(form, [prontaAurora], HOJE)).toEqual([]);
    expect(problemasDaNf({ ...form, numero: "12a" }, [], HOJE)).toEqual(["Marque ao menos uma demanda.", "Informe o número da NF, só dígitos."]);
    expect(problemasDaNf({ ...form, emissao: "2026-10-24" }, [prontaAurora], HOJE)).toEqual(["A data de emissão ainda não chegou."]);
    expect(problemasDaNf({ ...form, vencimento: "2026-10-22" }, [prontaAurora], HOJE)).toEqual(["O vencimento vem depois da emissão."]);
    expect(problemasDaNf({ ...form, vencimento: "2026-02-31" }, [prontaAurora], HOJE)).toEqual(["Informe o vencimento."]);
    expect(problemasDaNf({ ...form, serie: "" }, [prontaAurora], HOJE)).toEqual(["Informe a série da NF."]);
    expect(problemasDaNf({ ...form, observacao: "x".repeat(301) }, [prontaAurora], HOJE)).toEqual(["Use até 300 caracteres na observação."]);
  });

  it("o pedido para registerNf leva as demandas e a NF, nunca o valor", () => {
    const form: FormDaNf = { ...formInicial(HOJE, null), numero: " 1234 ", serie: "a1", vencimento: "2026-11-20", forma: "pix", observacao: "  " };
    const pedido = pedidoDaNf(form, [prontaAurora, outraAurora], "chave-1");
    expect(pedido).toEqual({
      idempotency_key: "chave-1",
      demandas: ["10045", "10046"],
      nf: { numero: "1234", serie: "A1", emitida_em: HOJE },
      vencimento: "2026-11-20",
      forma: "pix",
    });
    expect(JSON.stringify(pedido)).not.toMatch(/cents|valor/);
    expect(textoDoRegistro(form, { valor_cents: 1_484_500, demandas: ["10045", "10046"] })).toBe(reais("NF 1234 registrada: 2 demandas faturadas · R$ 14.845,00"));
  });

  it("o vencimento segue a regra de pagamento do contrato até a pessoa mexer nele", () => {
    const dias = pagamentoDoContrato({ pagamento: { tipo: "dias_apos_nf", dias: 28, faixas: [] } });
    const faixas = pagamentoDoContrato({
      pagamento: {
        tipo: "faixas_do_dia_da_nf",
        faixas: [
          { de: 1, ate: 15, dia: 30, mes: "mesmo" },
          { de: 16, ate: 31, dia: 15, mes: "seguinte" },
        ],
      },
    });
    const base = formInicial(HOJE, null);
    expect(base.vencimento).toBe("");
    expect(formComVencimento(base, false, dias).vencimento).toBe("2026-11-20");
    expect(formComVencimento(base, false, faixas).vencimento).toBe("2026-11-15");
    expect(formComVencimento({ ...base, vencimento: "2026-12-01" }, true, dias).vencimento).toBe("2026-12-01");
    expect(formComVencimento(base, false, pagamentoDoContrato({ pagamento: { tipo: "texto", texto: "Conforme pedido" } })).vencimento).toBe("");
    expect(pagamentoDoContrato({ pagamento: { tipo: "outro" } })).toBeNull();
    expect(pagamentoDoContrato(null)).toBeNull();
  });
});

describe("o Início do Financeiro", () => {
  const pronta = (numero: string, desde: string, extra: Record<string, unknown> = {}) =>
    linhaAFaturar(demanda(numero, { etapa_desde: desde, ...extra }), ITAU, 100_000);

  it("as prontas viram um item, crítico depois de alguns dias; as que esperam, itens de informação", () => {
    const linhas = [
      pronta("10045", "2026-10-20T12:00:00.000Z"),
      linhaAFaturar(demanda("10046", { etapa: "aguardando_autorizacao" }), ITAU, 100),
      linhaAFaturar(demanda("10047", { medicao_pendente: true }), ITAU, 100),
    ];
    expect(pendenciasDoFinanceiro(linhas, AGORA, "/financeiro/a-faturar").map((item) => [item.tone, item.title, item.detail, item.actionLabel, item.href])).toEqual([
      ["attention", "1 demanda a faturar", reais("DEMO-Banco Aurora · R$ 1.000,00"), "Faturar", "/financeiro/a-faturar"],
      ["info", "1 demanda aguardando autorização", "DEMO-Banco Aurora", "Ver", "/financeiro/a-faturar"],
      ["info", "1 demanda sem valor para faturar", "DEMO-Banco Aurora", "Ver", "/financeiro/a-faturar"],
    ]);
    const antiga = pronta("10040", new Date(AGORA.getTime() - (DIAS_PARA_FATURAR + 1) * 86_400_000).toISOString());
    expect(pendenciasDoFinanceiro([antiga], AGORA, "/x")[0].tone).toBe("critical");
    expect(diasNaEtapa(antiga, AGORA)).toBe(DIAS_PARA_FATURAR + 1);
    expect(pendenciasDoFinanceiro([], AGORA, "/x")).toEqual([]);
    expect(numerosDaFila(linhas)).toEqual({ prontas: 1, prontasCents: 100_000, aguardando: 1, semValor: 1 });
  });
});

describe("a armazenagem do WMS na fila (parte 7.2b)", () => {
  const EMITIDA = {
    customer_code: "ITAU",
    competencia: "2026-09",
    status: "emitido",
    emitido_em: "2026-10-02T12:00:00.000Z",
    total_cents: 99,
    invoice_snapshot: { competencia: "2026-09", status: "emitido", total_cents: 7_508 },
  };
  const armazenagem = linhaDaArmazenagem(competenciaDoFinanceiro("ITAU__2026-09", EMITIDA)!);
  const demanda = linhaAFaturar(demandaDoFinanceiro("10060", { customer_code: "ITAU", customer_name: "DEMO-Banco Aurora", etapa: "a_faturar", validacao: { rv: 0, autorizacao: "nenhuma" } })!, new Map(), 50_000);

  it("só a emitida e fora de NF entra, pelo total da foto da emissão", () => {
    expect(competenciaDoFinanceiro("ITAU__2026-09", EMITIDA)).toEqual({ periodoId: "ITAU__2026-09", customerCode: "ITAU", competencia: "2026-09", emitidaEm: "2026-10-02T12:00:00.000Z", valorCents: 7_508, emissaoNf: null });
    expect(competenciaDoFinanceiro("ITAU__2026-09", { ...EMITIDA, status: "aberto" })).toBeNull();
    expect(competenciaDoFinanceiro("ITAU__2026-09", { ...EMITIDA, status: "pago" })).toBeNull();
    expect(competenciaDoFinanceiro("ITAU__2026-09", { ...EMITIDA, faturamento: { fatura_id: "fat_1" } })).toBeNull();
    expect(competenciaDoFinanceiro("ITAU__2026-09", { ...EMITIDA, invoice_snapshot: null })?.valorCents).toBeNull();
    // O id antigo é só da BTG.
    expect(competenciaDoFinanceiro("2026-08", { status: "emitido", invoice_snapshot: { total_cents: 1_234 } })?.customerCode).toBe(LEGACY_CUSTOMER_CODE);
    expect(competenciaDoFinanceiro("SAFRA__2026-09", { status: "emitido" })).toBeNull();
    expect(competenciaDoFinanceiro("qualquer", EMITIDA)).toBeNull();
  });

  it("vira uma linha pronta, com o rótulo do mês e o dia da emissão; sem a foto, espera", () => {
    expect([armazenagem.periodoId, armazenagem.situacao, armazenagem.valorCents, rotuloDaLinha(armazenagem)]).toEqual(["ITAU__2026-09", "pronta", 7_508, "Armazenagem 09/2026"]);
    expect([armazenagem.origem, armazenagem.autorizacaoTexto, armazenagem.demanda.desde]).toEqual(["Fatura do WMS", "Emitida na Armazenagem", "2026-10-02T12:00:00.000Z"]);
    expect(linhaDaArmazenagem(competenciaDoFinanceiro("ITAU__2026-09", { ...EMITIDA, invoice_snapshot: null })!).situacao).toBe("sem_valor");
    expect(filtrarLinhas([armazenagem, demanda], "armazenagem")).toEqual([armazenagem]);
  });

  it("entra na NF com as demandas do mesmo cliente, no grupo dele e com o nome da demanda", () => {
    expect(podeMarcarNaNf(armazenagem, [demanda])).toBe(true);
    const horizonte = linhaDaArmazenagem(competenciaDoFinanceiro("SAFRA__2026-09", { ...EMITIDA, customer_code: "SAFRA" })!);
    expect(podeMarcarNaNf(horizonte, [demanda])).toBe(false);
    const [grupo] = gruposPorCliente([armazenagem, demanda]);
    expect([grupo.cliente, grupo.totalCents, grupo.linhas.length]).toEqual(["DEMO-Banco Aurora", 57_508, 2]);
  });

  it("o pedido leva a armazenagem à parte, e só quando há", () => {
    const form: FormDaNf = { ...formInicial(HOJE, null), numero: "500", vencimento: "2026-11-20" };
    expect(pedidoDaNf(form, [demanda, armazenagem], "k")).toMatchObject({ demandas: ["10060"], armazenagem: ["ITAU__2026-09"] });
    expect(pedidoDaNf(form, [armazenagem], "k")).toMatchObject({ demandas: [], armazenagem: ["ITAU__2026-09"] });
    expect(pedidoDaNf(form, [demanda], "k")).not.toHaveProperty("armazenagem");
  });

  it("a confirmação diz a armazenagem de cada mês", () => {
    const form: FormDaNf = { ...formInicial(HOJE, null), numero: "500" };
    expect(textoDoRegistro(form, { valor_cents: 7_508, demandas: [], armazenagem: ["ITAU__2026-09"] })).toBe(reais("NF 500 registrada: a armazenagem de 09/2026 faturada · R$ 75,08"));
    expect(textoDoRegistro(form, { valor_cents: 57_508, demandas: ["10060"], armazenagem: ["2026-08", "ITAU__2026-09"] })).toBe(
      reais("NF 500 registrada: 1 demanda e a armazenagem de 08/2026 e 09/2026 faturadas · R$ 575,08"),
    );
    expect(textoDoRegistro(form, { demandas: ["10060"] })).toBe("NF 500 registrada: 1 demanda faturada");
  });

  it("no Início, a armazenagem conta à parte da demanda", () => {
    expect(pendenciasDoFinanceiro([demanda, armazenagem], AGORA, "/x")[0]?.title).toBe("1 demanda e 1 armazenagem a faturar");
    expect(pendenciasDoFinanceiro([armazenagem], AGORA, "/x")[0]?.title).toBe("1 armazenagem a faturar");
  });
});

describe("as callables", () => {
  it("toda callable que o app chama existe em functions/financeiro", () => {
    const fonte = readFileSync(new URL("../../../../../functions/financeiro/src/index.ts", import.meta.url), "utf8");
    const exportadas = Array.from(fonte.matchAll(/^export const (\w+) = onCall\(/gm), (match) => match[1]);
    expect([...CALLABLES_DO_FINANCEIRO].sort()).toEqual([...exportadas].sort());
  });
});

describe("a NFS-e pela Omie na fila (parte 7.4e)", () => {
  const RESERVA = { emissao_nf: { id: "nfe_0123456789abcdef0123", desde: "2026-10-23T14:00:00.000Z" } };
  const pronta = linhaAFaturar(demandaDoFinanceiro("10060", { customer_code: "ITAU", customer_name: "DEMO-Banco Aurora", etapa: "a_faturar", validacao: { rv: 0, autorizacao: "nenhuma" } })!, new Map(), 50_000);
  const reservada = linhaAFaturar(demandaDoFinanceiro("10061", { customer_code: "ITAU", customer_name: "DEMO-Banco Aurora", etapa: "a_faturar", validacao: { rv: 0, autorizacao: "nenhuma" }, ...RESERVA })!, new Map(), 70_000);
  const armazenagem = linhaDaArmazenagem(competenciaDoFinanceiro("ITAU__2026-09", { customer_code: "ITAU", competencia: "2026-09", status: "emitido", invoice_snapshot: { total_cents: 7_508 } })!);
  const armazenagemReservada = linhaDaArmazenagem(competenciaDoFinanceiro("ITAU__2026-08", { customer_code: "ITAU", competencia: "2026-08", status: "emitido", invoice_snapshot: { total_cents: 6_000 }, ...RESERVA })!);

  it("a demanda e a competência reservadas ficam Na emissão: não entram na NF nem contam como a faturar", () => {
    expect([reservada.situacao, armazenagemReservada.situacao]).toEqual(["na_emissao", "na_emissao"]);
    expect(reservada.demanda.emissaoNf).toBe("nfe_0123456789abcdef0123");
    expect(podeMarcarNaNf(reservada, [])).toBe(false);
    expect(numerosDaFila([pronta, reservada]).prontas).toBe(1);
    const pendencias = pendenciasDoFinanceiro([reservada, armazenagemReservada], new Date("2026-10-23T15:00:00.000Z"), "/financeiro/a-faturar");
    expect(pendencias).toEqual([]);
  });

  it("pela Omie, o formulário pede só o vencimento de hoje em diante, a forma e a observação", () => {
    const form = { ...formInicial("2026-10-23", null, true), vencimento: "2026-11-20" };
    expect(form.via).toBe("omie");
    expect(formInicial("2026-10-23", null).via).toBe("fora");
    expect(problemasDaNf(form, [pronta], "2026-10-23")).toEqual([]);
    expect(problemasDaNf({ ...form, vencimento: "2026-10-22" }, [pronta], "2026-10-23")).toEqual(["O vencimento vem de hoje em diante."]);
    // Emitida fora, volta a pedir o número da NF.
    expect(problemasDaNf({ ...form, via: "fora" }, [pronta], "2026-10-23")).toContain("Informe o número da NF, só dígitos.");
  });

  it("o pedido da emissão é o do registro sem a NF; a confirmação diz o que foi pedido à Omie", () => {
    const form = { ...formInicial("2026-10-23", null, true), vencimento: "2026-11-20", observacao: " Pedido 42 " };
    expect(pedidoDaEmissao(form, [pronta, armazenagem], "k-1")).toEqual({
      idempotency_key: "k-1",
      demandas: ["10060"],
      armazenagem: ["ITAU__2026-09"],
      vencimento: "2026-11-20",
      forma: "boleto",
      observacao: "Pedido 42",
    });
    expect(textoDaEmissao([pronta, armazenagem])).toBe("NFS-e pedida à Omie: 1 demanda e a armazenagem de 09/2026");
    expect(textoDaEmissao([pronta])).toBe("NFS-e pedida à Omie: 1 demanda");
  });
});

describe("a medição aprovada na fila (pergunta 64)", () => {
  const ID = "ctr_safra_2026-10";
  const MEDICAO = {
    customer_code: "SAFRA",
    contrato_id: "ctr_safra",
    competencia: "2026-10",
    status: "aprovada",
    aprovada_em: "2026-10-21T14:00:00.000Z",
    autorizacao_id: `aut_${ID}`,
    total_cents: 266_500,
    linhas: [
      { demanda_numero: "10051", total_cents: 99_000 },
      { demanda_numero: "10050", total_cents: 30_000 },
      { demanda_numero: "10050", total_cents: 12_500 },
      { demanda_numero: null, total_cents: 80_000, itens: [{ servico: "Equipe fixa", total_cents: 80_000 }] },
      { total_cents: 45_000, itens: [{ servico: "Equipe fixa", total_cents: 40_000 }, { total_cents: 5_000 }] },
    ],
  };
  const daMedicao = (numero: string, extra: Record<string, unknown> = {}) =>
    demanda(numero, {
      customer_code: "SAFRA",
      customer_name: "DEMO-Banco Horizonte",
      medicao_id: ID,
      validacao: { autorizacao: "medicao_aprovada", medicao_id: ID },
      autorizacao_ids: [`aut_${ID}`],
      ...extra,
    });
  const fila = (...lista: DemandaDoFinanceiro[]) => new Map(lista.map((item) => [item.numero, item]));
  const DEMANDAS = fila(daMedicao("10050"), daMedicao("10051"));
  const AUTORIZADA = autorizacoes([`aut_${ID}`, { customer_code: "SAFRA", status: "registrada", tipo: "medicao_aprovada" }]);
  const lida = medicaoDoFinanceiro(ID, MEDICAO)!;

  it("lê a enviada e a aprovada fora de NF; o total das linhas, as demandas na ordem e as linhas sem demanda pelo serviço", () => {
    expect([lida.totalCents, lida.demandas, lida.semDemanda, lida.desde, lida.autorizacaoId]).toEqual([
      266_500,
      [
        { numero: "10051", valorCents: 99_000 },
        { numero: "10050", valorCents: 42_500 },
      ],
      [
        { servico: "Equipe fixa", valorCents: 120_000 },
        { servico: "Sem serviço", valorCents: 5_000 },
      ],
      "2026-10-21T14:00:00.000Z",
      `aut_${ID}`,
    ]);
    expect(medicaoDoFinanceiro(ID, { ...MEDICAO, status: "rascunho" })).toBeNull();
    expect(medicaoDoFinanceiro(ID, { ...MEDICAO, faturamento: { fatura_id: "fat_1" } })).toBeNull();
    expect(medicaoDoFinanceiro(ID, { ...MEDICAO, total_cents: 266_501 })?.totalCents).toBeNull();
    expect(medicaoDoFinanceiro(ID, { ...MEDICAO, status: "enviada", enviada_em: "2026-11-02T12:00:00.000Z" })?.desde).toBe("2026-11-02T12:00:00.000Z");
    expect(mesPorExtenso("2026-10")).toBe("Outubro de 2026");
  });

  it("vira uma linha pelo total aprovado, com a NF linha por linha; pronta como o servidor fatura", () => {
    const linha = linhaDaMedicao(lida, DEMANDAS, AUTORIZADA, "CT-2026-007");
    expect([linha.situacao, linha.valorCents, linha.medicaoId, rotuloDaLinha(linha), linha.origem, linha.autorizacaoTexto, linha.resumo, linha.demanda.cliente]).toEqual([
      "pronta",
      266_500,
      ID,
      "Medição 10/2026",
      "Contrato CT-2026-007",
      "Medição aprovada 21/10",
      "2 demandas, equipe fixa e sem serviço",
      "DEMO-Banco Horizonte",
    ]);
    expect(linha.composicao.map((item) => [item.rotulo, item.detalhe, item.valorCents])).toEqual([
      ["Demanda 10051", "Serviço 10051", 99_000],
      ["Demanda 10050", "Serviço 10050", 42_500],
      ["Equipe fixa", "Outubro de 2026", 120_000],
      ["Sem serviço", "Outubro de 2026", 5_000],
    ]);
    expect(linhaDaMedicao(lida, DEMANDAS, AUTORIZADA).origem).toBe("Medição mensal");
    // A busca acha a medição pelas demandas dela.
    expect(filtrarLinhas([linha], "10051")).toEqual([linha]);
    expect(filtrarLinhas([linha], "ct-2026")).toEqual([linha]);
  });

  it("espera pelos mesmos motivos que o servidor recusa, na mesma ordem", () => {
    const situacao = (medicao = lida, demandas = DEMANDAS, autorizadas = AUTORIZADA) => linhaDaMedicao(medicao, demandas, autorizadas).situacao;
    expect(situacao(medicaoDoFinanceiro(ID, { ...MEDICAO, emissao_nf: { id: "nfe_1" } })!)).toBe("na_emissao");
    expect(situacao(medicaoDoFinanceiro(ID, { ...MEDICAO, status: "enviada" })!)).toBe("medicao_pendente");
    expect(situacao(medicaoDoFinanceiro(ID, { ...MEDICAO, total_cents: 1 })!)).toBe("sem_valor");
    // A demanda que não está na fila A faturar, a que espera a medição, a de outra medição e a reservada por outra emissão.
    expect(situacao(lida, fila(daMedicao("10050")))).toBe("demanda_pendente");
    expect(situacao(lida, fila(daMedicao("10050"), daMedicao("10051", { etapa: "aguardando_autorizacao" })))).toBe("demanda_pendente");
    expect(situacao(lida, fila(daMedicao("10050"), daMedicao("10051", { medicao_pendente: true })))).toBe("demanda_pendente");
    expect(situacao(lida, fila(daMedicao("10050"), daMedicao("10051", { medicao_id: "ctr_safra_2026-09", validacao: { medicao_id: "ctr_safra_2026-09" } })))).toBe("demanda_pendente");
    expect(situacao(lida, fila(daMedicao("10050"), daMedicao("10051", { emissao_nf: { id: "nfe_2" } })))).toBe("demanda_pendente");
    expect(linhaDaMedicao(lida, fila(daMedicao("10050")), AUTORIZADA).resumo).toBe("2 demandas, equipe fixa e sem serviço · pendente: 10051");
    expect(situacao(lida, DEMANDAS, new Map())).toBe("sem_autorizacao");
    expect(situacao(lida, DEMANDAS, autorizacoes([`aut_${ID}`, { customer_code: "SAFRA", status: "cancelada" }]))).toBe("sem_autorizacao");
  });

  it("o pedido leva a medição à parte; a confirmação e o Início dizem a medição", () => {
    const linha = linhaDaMedicao(lida, DEMANDAS, AUTORIZADA);
    const form: FormDaNf = { ...formInicial(HOJE, null), numero: "2318", vencimento: "2026-11-20" };
    expect(pedidoDaNf(form, [linha], "k")).toMatchObject({ demandas: [], medicoes: [ID] });
    expect(pedidoDaNf(form, [linha], "k")).not.toHaveProperty("armazenagem");
    expect(pedidoDaEmissao({ ...form, via: "omie" }, [linha], "k")).toEqual({ idempotency_key: "k", demandas: [], medicoes: [ID], vencimento: "2026-11-20", forma: "boleto" });
    expect(textoDoRegistro(form, { valor_cents: 266_500, demandas: [], armazenagem: [], medicoes: [ID] })).toBe(reais("NF 2318 registrada: a medição de 10/2026 faturada · R$ 2.665,00"));
    expect(textoDoRegistro(form, { valor_cents: 1, demandas: ["10060"], armazenagem: ["ITAU__2026-09"], medicoes: [ID] })).toBe(
      reais("NF 2318 registrada: 1 demanda, a armazenagem de 09/2026 e a medição de 10/2026 faturadas · R$ 0,01"),
    );
    expect(textoDoRegistro(form, { demandas: [], medicoes: [ID, "ctr_safra_2026-09"] })).toBe("NF 2318 registrada: as medições de 10/2026 e 09/2026 faturadas");
    expect(textoDaEmissao([linha])).toBe("NFS-e pedida à Omie: a medição de 10/2026");
    expect(pendenciasDoFinanceiro([linha], AGORA, "/x")[0]?.title).toBe("1 medição a faturar");
    const pendente = linhaDaMedicao(lida, fila(daMedicao("10050")), AUTORIZADA);
    expect(pendenciasDoFinanceiro([pendente], AGORA, "/x").map((item) => [item.title, item.detail])).toEqual([["1 medição aguardando autorização", "DEMO-Banco Horizonte"]]);
  });
});

