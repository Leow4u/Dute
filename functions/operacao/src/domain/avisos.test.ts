import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  EMAIL_PARA_QUALQUER_CONTATO,
  ENDERECO_DO_APP,
  EVENTOS_DE_AVISO,
  RESEND_AMBIENTES,
  FONTE_DO_EVENTO,
  MODELOS_DE_AVISO,
  avisoDoEvento,
  clienteRecebeOModelo,
  contatoPodeReceber,
  destinatariosDoModelo,
  documentoDoModelo,
  emailDoAviso,
  emailParaQualquerContato,
  enderecoDoApp,
  eventoLido,
  idDoAviso,
  idDoEmail,
  modeloDoEvento,
  segredosDoResend,
  soDaDutelog,
  type EventoLido,
} from "./avisos.js";
import { enviarPeloResend, soParaADutelog, type EnviarEmail } from "./avisos-gravacao.js";
import { conviteHtml } from "./convite-email-template.js";
import { OPERACAO_EVENT_TYPES } from "./events.js";

/**
 * Os avisos por modelo (parte 4.6a): qual evento vira aviso, o texto de cada
 * modelo, quem recebe o e-mail e o envio pelo Resend. Dados sintéticos.
 */

function evento(type: string, payload: Record<string, unknown>, extra: Partial<EventoLido> = {}): EventoLido {
  const source = type.startsWith("nf.") ? "functions_financeiro" : type.startsWith("estoque_parado.") ? "functions_core" : "functions_operacao";
  return { id: "evt_0123456789abcdef01234567", type, source, customer_code: "ITAU", payload, occurred_at: "2026-10-23T13:00:00.000Z", ...extra };
}

const OS = {
  id: "10050-01",
  customer_code: "ITAU",
  tipo: "servico",
  servicos: ["desmontagem", "transporte", "montagem"],
  janela: { data: "2026-10-28", inicio: "08:00", fim: "12:00" },
  // A OS no banco não tem valor; mesmo que viesse um, o aviso não leva.
  valor_cents: 123456,
};

const FATURA = { id: "fat_0123456789abcdef01234567", customer_code: "ITAU", nf: { numero: "1234", serie: "1" }, valor_cents: 123456, vencimento: "2026-11-22" };

const SOLICITACAO = { id: "sol_0123456789abcdef", customer_code: "ITAU", tipo_servico: "mudanca", data: "2026-10-30", horario: "09:00" };

// O alerta do item parado aprovado no núcleo (parte 5.4f): os itens que a coordenação escolheu.
const ALERTA = {
  id: "alerta_0123456789abcdef01234567",
  customer_code: "ITAU",
  status: "aprovada",
  regra: { parado_dias: 90, sem_giro_dias: 180 },
  itens: [{ sku_code: "ITAU-000001" }, { sku_code: "ITAU-000002" }, { sku_code: "ITAU-000003" }],
  itens_enviados: [
    { sku_code: "ITAU-000001", client_item_code: "POLO-M", saldo: 30 },
    { sku_code: "ITAU-000002", client_item_code: null, saldo: 4 },
  ],
};

const CHEGADA = { id: "inb_itau", customer_code: "ITAU", status: "received", putaway_status: "completed" };
const ITENS_GUARDADOS = [
  { sku_code: "ITAU-000001", client_item_code: "POLO-XG", quantity: 41, product_name: "Polo", size: "XG", location_id: "A-01", box_code: "CX-001", valor_cents: 55555 },
  { sku_code: "ITAU-000002", quantity: 30 },
];

function chegadaGuardada(payload: Record<string, unknown> = {}, source = "functions_inbound_boxes"): EventoLido {
  return evento("inventory.arrival_stored", { id: CHEGADA.id, receipt_id: CHEGADA.id, notification_model: "estoque_disponivel", items: ITENS_GUARDADOS, ...payload }, { source });
}

describe("os produtos recebidos e guardados", () => {
  it("avisa a chegada pelas duas fontes do WMS e abre o estoque do cliente", () => {
    for (const source of ["functions_inbound_boxes", "functions"]) {
      const aviso = avisoDoEvento(chegadaGuardada({}, source), CHEGADA);
      assert.deepEqual(aviso, {
        modelo: "estoque_disponivel", customer_code: "ITAU", titulo: "Produtos disponíveis em estoque",
        texto: "71 un. recebidas e guardadas · POLO-XG (41 un.) e ITAU-000002 (30 un.). Consulte o saldo atual no estoque.",
        texto_portal: "71 unidades recebidas e guardadas · Polo XG (41 un.)",
        link: "/portal/estoque", entidade: "inb_itau",
      });
      assert.doesNotMatch(JSON.stringify(aviso), /CX-001|A-01|55555|location|box_code|valor/);
    }
  });

  it("recusa fonte não autorizada e resolve somente a chegada indicada pelo evento", () => {
    for (const source of ["functions_wms", "functions_operacao", "functions_core", ""]) {
      assert.equal(modeloDoEvento(chegadaGuardada({}, source)), null, source);
    }
    const evento = chegadaGuardada();
    const modelo = modeloDoEvento(evento);
    assert.equal(modelo, "estoque_disponivel");
    assert.ok(modelo);
    assert.deepEqual(documentoDoModelo(modelo, evento), { colecao: "inbound_receipts", id: "inb_itau" });
    for (const payload of [{ id: "a/b" }, { id: "" }, { receipt_id: "outra_chegada" }]) {
      assert.equal(documentoDoModelo(modelo, chegadaGuardada(payload)), null);
    }
  });

  it("ignora chegadas anteriores à ativação do aviso mesmo com o cursor antigo", () => {
    for (const notification_model of [undefined, "estoque_parado", ""]) {
      assert.equal(modeloDoEvento(chegadaGuardada({ notification_model })), null);
      assert.equal(avisoDoEvento(chegadaGuardada({ notification_model }), CHEGADA), null);
    }
  });

  it("só avisa a chegada recebida e guardada do cliente explícito do evento", () => {
    const evento = chegadaGuardada();
    for (const documento of [null, { ...CHEGADA, customer_code: "SAFRA" }, { ...CHEGADA, customer_code: "" },
      { ...CHEGADA, customer_code: undefined }, { ...CHEGADA, status: "created" },
      { ...CHEGADA, putaway_status: "pending" }, { ...CHEGADA, id: "outra_chegada" }]) {
      assert.equal(avisoDoEvento(evento, documento), null);
    }
    assert.equal(avisoDoEvento({ ...evento, customer_code: null }, CHEGADA), null);
    assert.equal(avisoDoEvento(chegadaGuardada({ receipt_id: "outra_chegada" }), CHEGADA), null);
  });

  it("não informa quantidades inválidas nem itens sem código de produto", () => {
    for (const items of [[], null, [{ quantity: 4 }], [{ sku_code: "ITAU-000001", quantity: 0 }],
      [{ sku_code: "ITAU-000001", quantity: -1 }], [{ sku_code: "ITAU-000001", quantity: NaN }],
      [{ sku_code: "ITAU-000001", quantity: Infinity }], [{ sku_code: "ITAU-000001", quantity: "4" }],
      [...ITENS_GUARDADOS, { sku_code: "ITAU-000003", quantity: -1 }]]) {
      assert.equal(avisoDoEvento(chegadaGuardada({ items }), CHEGADA), null);
    }
  });

  it("resume até três códigos com as quantidades e mantém o total de todos", () => {
    const items = [
      { sku_code: "ITAU-000001", client_item_code: "POLO-XG", quantity: 41 },
      { sku_code: "ITAU-000002", quantity: 30 },
      { sku_code: "ITAU-000003", quantity: 2.5 },
      { sku_code: "ITAU-000004", quantity: 1 },
    ];
    assert.equal(avisoDoEvento(chegadaGuardada({ items }), CHEGADA)?.texto,
      "74,5 un. recebidas e guardadas · POLO-XG (41 un.), ITAU-000002 (30 un.), ITAU-000003 (2,5 un.) e mais 1. Consulte o saldo atual no estoque.");
  });

  it("preserva quantidades menores que um milésimo aceitas no recebimento por linha", () => {
    const items = [{ sku_code: "ITAU-000001", quantity: 0.0004 }, { sku_code: "ITAU-000002", quantity: 1.2345 }];
    assert.equal(avisoDoEvento(chegadaGuardada({ items }, "functions"), CHEGADA)?.texto,
      "1,2349 un. recebidas e guardadas · ITAU-000001 (0,0004 un.) e ITAU-000002 (1,2345 un.). Consulte o saldo atual no estoque.");
  });

  it("exige WMS e aceita todo papel de contato somente com o modelo ligado", () => {
    const modelo = modeloDoEvento(chegadaGuardada());
    assert.ok(modelo);
    assert.equal(clienteRecebeOModelo(modelo, ["wms"]), true);
    assert.equal(clienteRecebeOModelo(modelo, ["operacao", "financeiro"]), false);
    const contatos = ["gestor_cliente", "financeiro", "gerenciadora", "outro"].map((papel) => ({
      papel, email: `${papel}@exemplo.com`, avisos: ["estoque_disponivel"], ativo: true,
    }));
    assert.deepEqual(destinatariosDoModelo(modelo, contatos), ["financeiro@exemplo.com", "gerenciadora@exemplo.com", "gestor_cliente@exemplo.com", "outro@exemplo.com"]);
    assert.deepEqual(destinatariosDoModelo(modelo, [...contatos.map((contato) => ({ ...contato, avisos: [] })),
      { ...contatos[0], ativo: false }, { ...contatos[1], email: "inválido" }]), []);
  });
});

describe("qual evento vira aviso", () => {
  it("a OS agendada (ou planejada com a data), iniciada e concluída, a NF registrada e a solicitação do portal", () => {
    assert.equal(modeloDoEvento(evento("os.scheduled", { id: "10050-01" })), "os_agendada");
    assert.equal(modeloDoEvento(evento("os.planned", { id: "10050-01", data: "2026-10-28" })), "os_agendada");
    assert.equal(modeloDoEvento(evento("os.planned", { id: "10050-01", data: null })), null);
    assert.equal(modeloDoEvento(evento("os.started", { id: "10050-01" })), "os_iniciada");
    assert.equal(modeloDoEvento(evento("os.completed", { id: "10050-01" })), "os_concluida");
    assert.equal(modeloDoEvento(evento("nf.registered", { id: FATURA.id })), "nf_emitida");
    assert.equal(modeloDoEvento(evento("portal.service_requested", { id: SOLICITACAO.id })), "pedido_do_portal");
    assert.equal(modeloDoEvento(evento("estoque_parado.aprovado", { id: ALERTA.id, itens: 2 })), "estoque_parado");
    for (const type of ["os.cancelled", "os.reviewed", "nf.sent", "expedicao.delivery_set", "estoque_parado.descartado"]) assert.equal(modeloDoEvento(evento(type, { id: "x" })), null, type);
  });

  it("o tipo vale só da codebase que grava o tipo", () => {
    assert.equal(modeloDoEvento(evento("os.completed", { id: "10050-01" }, { source: "functions_wms" })), null);
    assert.equal(modeloDoEvento(evento("nf.registered", { id: FATURA.id }, { source: "functions_operacao" })), null);
    assert.equal(modeloDoEvento(evento("os.completed", { id: "10050-01" }, { source: "" })), null);
    assert.equal(modeloDoEvento(evento("estoque_parado.aprovado", { id: ALERTA.id }, { source: "functions_operacao" })), null);
  });

  it("os tipos da Operação que dão aviso existem na lista de eventos da Operação; o do núcleo, na do núcleo", () => {
    for (const type of EVENTOS_DE_AVISO.filter((tipo) => FONTE_DO_EVENTO[tipo] === "functions_operacao")) assert.ok((OPERACAO_EVENT_TYPES as readonly string[]).includes(type), type);
    const doNucleo = readFileSync(fileURLToPath(new URL("../../../core/src/domain/eventos.ts", import.meta.url)), "utf8");
    for (const type of EVENTOS_DE_AVISO.filter((tipo) => FONTE_DO_EVENTO[tipo] === "functions_core")) assert.ok(doNucleo.includes(`"${type}"`), type);
    assert.match(doNucleo, /CORE_EVENT_SOURCE = "functions_core"/);
  });

  it("o documento de cada modelo, nunca um caminho", () => {
    assert.deepEqual(documentoDoModelo("os_agendada", evento("os.scheduled", { id: "10050-01" })), { colecao: "service_orders", id: "10050-01" });
    assert.deepEqual(documentoDoModelo("nf_emitida", evento("nf.registered", { id: FATURA.id })), { colecao: "client_faturas", id: FATURA.id });
    assert.deepEqual(documentoDoModelo("pedido_do_portal", evento("portal.service_requested", { id: SOLICITACAO.id })), { colecao: "service_requests", id: SOLICITACAO.id });
    assert.deepEqual(documentoDoModelo("estoque_parado", evento("estoque_parado.aprovado", { id: ALERTA.id })), { colecao: "ai_stock_alerts", id: ALERTA.id });
    assert.equal(documentoDoModelo("os_agendada", evento("os.scheduled", { id: "a/b" })), null);
    assert.equal(documentoDoModelo("os_agendada", evento("os.scheduled", {})), null);
  });

  it("o evento lido do banco, com o que falta vazio", () => {
    assert.deepEqual(eventoLido("evt_1", { type: "os.started", source: "functions_operacao", customer_code: " ITAU ", payload: { id: "10050-01" } }), {
      id: "evt_1",
      type: "os.started",
      source: "functions_operacao",
      customer_code: "ITAU",
      payload: { id: "10050-01" },
      occurred_at: null,
    });
    assert.deepEqual(eventoLido("evt_2", { payload: ["x"] }).payload, {});
  });
});

describe("o texto de cada modelo", () => {
  it("a OS agendada: os serviços e a janela", () => {
    assert.deepEqual(avisoDoEvento(evento("os.scheduled", { id: "10050-01" }), OS), {
      modelo: "os_agendada",
      customer_code: "ITAU",
      titulo: "OS 10050-01 agendada",
      texto: "Desmontagem, transporte e montagem · 28/10/2026 08:00–12:00",
      link: "/portal/servicos?os=10050-01",
      entidade: "10050-01",
    });
    const semJanela = avisoDoEvento(evento("os.planned", { id: "10050-01", data: "2026-10-29" }), { ...OS, servicos: ["transporte"], janela: null });
    assert.equal(semJanela?.texto, "Transporte · 29/10/2026");
  });

  it("a OS iniciada e concluída, com a hora de São Paulo", () => {
    assert.equal(avisoDoEvento(evento("os.started", { id: "10050-01", instante: "2026-10-28T11:05:00.000Z" }), OS)?.texto, "Desmontagem, transporte e montagem · desde 08:05");
    assert.equal(avisoDoEvento(evento("os.completed", { id: "10050-01", instante: "2026-10-28T14:40:00.000Z" }), OS)?.texto, "Desmontagem, transporte e montagem · concluída em 28/10/2026 11:40");
    assert.equal(avisoDoEvento(evento("os.completed", { id: "10050-01" }), OS)?.titulo, "OS 10050-01 concluída");
    // A concluída abre o comprovante do portal (parte 4.3d); as outras, o andamento.
    assert.equal(avisoDoEvento(evento("os.completed", { id: "10050-01" }), OS)?.link, "/portal/servicos/comprovante?os=10050-01");
    assert.equal(avisoDoEvento(evento("os.started", { id: "10050-01" }), OS)?.link, "/portal/servicos?os=10050-01");
  });

  it("nenhum aviso da OS leva valor", () => {
    for (const type of ["os.scheduled", "os.started", "os.completed"]) {
      const aviso = avisoDoEvento(evento(type, { id: "10050-01", instante: "2026-10-28T11:05:00.000Z" }), OS);
      assert.ok(aviso, type);
      assert.doesNotMatch(`${aviso.titulo} ${aviso.texto}`, /R\$|1\.234|123456/, type);
    }
  });

  it("a NF: o número, o valor e o vencimento, que o cliente vê nas próprias faturas", () => {
    assert.deepEqual(avisoDoEvento(evento("nf.registered", { id: FATURA.id }), FATURA), {
      modelo: "nf_emitida",
      customer_code: "ITAU",
      titulo: "NF 1234 emitida",
      texto: "R$ 1.234,56 · vence 22/11/2026",
      link: "/portal/faturas",
      entidade: FATURA.id,
    });
    assert.equal(avisoDoEvento(evento("nf.registered", { id: FATURA.id }), { ...FATURA, nf: {} }), null);
  });

  it("a solicitação recebida: o tipo de serviço e o dia pedido", () => {
    assert.equal(avisoDoEvento(evento("portal.service_requested", { id: SOLICITACAO.id }), SOLICITACAO)?.texto, "Mudança / transporte dedicado · 30/10/2026 09:00");
  });

  it("o alerta aprovado: quantos itens, o limite da regra e os códigos que a coordenação escolheu", () => {
    assert.deepEqual(avisoDoEvento(evento("estoque_parado.aprovado", { id: ALERTA.id, itens: 2 }), ALERTA), {
      modelo: "estoque_parado",
      customer_code: "ITAU",
      titulo: "2 itens parados no estoque",
      texto: "Sem movimento há 90 dias ou mais · POLO-M e ITAU-000002",
      texto_portal: "Sem movimento há 90 dias ou mais",
      link: "/portal/estoque",
      entidade: ALERTA.id,
    });
    const um = avisoDoEvento(evento("estoque_parado.aprovado", { id: ALERTA.id, itens: 1 }), { ...ALERTA, regra: { parado_dias: 120 }, itens_enviados: ALERTA.itens_enviados.slice(0, 1) });
    assert.equal(um?.titulo, "1 item parado no estoque");
    assert.equal(um?.texto, "Sem movimento há 120 dias ou mais · POLO-M");
    const muitos = Array.from({ length: 5 }, (_, i) => ({ sku_code: `ITAU-00000${i + 1}` }));
    assert.equal(avisoDoEvento(evento("estoque_parado.aprovado", { id: ALERTA.id, itens: 5 }), { ...ALERTA, itens_enviados: muitos })?.texto, "Sem movimento há 90 dias ou mais · ITAU-000001, ITAU-000002, ITAU-000003 e mais 2");
  });

  it("o alerta ainda proposto, descartado ou sem item enviado não vira aviso; nenhum leva o saldo", () => {
    for (const status of ["proposta", "descartada"]) assert.equal(avisoDoEvento(evento("estoque_parado.aprovado", { id: ALERTA.id }), { ...ALERTA, status }), null, status);
    assert.equal(avisoDoEvento(evento("estoque_parado.aprovado", { id: ALERTA.id }), { ...ALERTA, itens_enviados: [] }), null);
    assert.equal(avisoDoEvento(evento("estoque_parado.aprovado", { id: ALERTA.id }), { ...ALERTA, itens_enviados: [{ sku_code: "" }] }), null);
    const aviso = avisoDoEvento(evento("estoque_parado.aprovado", { id: ALERTA.id }), ALERTA);
    assert.doesNotMatch(`${aviso?.titulo} ${aviso?.texto}`, /\b30\b|\b4\b|saldo/i);
  });

  it("sem o documento, de outro cliente, sem cliente ou na vistoria, não há aviso", () => {
    assert.equal(avisoDoEvento(evento("os.scheduled", { id: "10050-01" }), null), null);
    assert.equal(avisoDoEvento(evento("os.scheduled", { id: "10050-01" }), { ...OS, customer_code: "SAFRA" }), null);
    assert.equal(avisoDoEvento(evento("os.scheduled", { id: "10050-01" }, { customer_code: null }), OS), null);
    for (const type of ["os.scheduled", "os.started", "os.completed"]) assert.equal(avisoDoEvento(evento(type, { id: "10050-01" }), { ...OS, tipo: "vistoria" }), null, type);
  });
});

describe("quem recebe", () => {
  const contatos = [
    { nome: "Gestora", email: "Gestora@aurora.example", papel: "gestor_cliente", avisos: ["os_agendada", "nf_emitida"] },
    { nome: "Financeiro", email: "financeiro@aurora.example", papel: "financeiro", avisos: ["nf_emitida"] },
    { nome: "Gerenciadora", email: "obra@gerenciadora.com", papel: "gerenciadora", avisos: ["os_agendada", "nf_emitida"] },
    { nome: "Sem o modelo", email: "outro@aurora.example", papel: "outro", avisos: [] },
    { nome: "Inativo", email: "inativo@aurora.example", papel: "gestor_cliente", avisos: ["os_agendada"], ativo: false },
    { nome: "Sem e-mail", email: null, papel: "gestor_cliente", avisos: ["os_agendada"] },
    { nome: "E-mail inválido", email: "sem-arroba", papel: "gestor_cliente", avisos: ["os_agendada"] },
    { nome: "Repetido", email: "gestora@aurora.example", papel: "gestor_cliente", avisos: ["os_agendada"] },
  ];

  it("o e-mail só vai a quem ligou o modelo, ativo e com e-mail", () => {
    assert.deepEqual(destinatariosDoModelo("os_agendada", contatos), ["gestora@aurora.example", "obra@gerenciadora.com"]);
    assert.deepEqual(destinatariosDoModelo("os_concluida", contatos), []);
  });

  it("a NF, que leva valor, só ao gestor e ao financeiro do cliente, nunca à gerenciadora", () => {
    assert.deepEqual(destinatariosDoModelo("nf_emitida", contatos), ["financeiro@aurora.example", "gestora@aurora.example"]);
    assert.equal(contatoPodeReceber("nf_emitida", "gerenciadora"), false);
    assert.equal(contatoPodeReceber("nf_emitida", "outro"), false);
    assert.equal(contatoPodeReceber("os_concluida", "gerenciadora"), true);
  });

  it("o cliente recebe o modelo só com o módulo no contrato", () => {
    assert.equal(clienteRecebeOModelo("os_agendada", ["wms", "operacao"]), true);
    assert.equal(clienteRecebeOModelo("os_agendada", ["wms", "financeiro"]), false);
    assert.equal(clienteRecebeOModelo("pedido_do_portal", ["financeiro"]), false);
    assert.equal(clienteRecebeOModelo("nf_emitida", ["wms", "financeiro"]), true);
    assert.equal(clienteRecebeOModelo("nf_emitida", ["operacao"]), false);
    assert.equal(clienteRecebeOModelo("estoque_parado", ["wms"]), true);
    assert.equal(clienteRecebeOModelo("estoque_parado", ["operacao", "financeiro"]), false);
    for (const modelo of MODELOS_DE_AVISO) assert.equal(clienteRecebeOModelo(modelo, []), false, modelo);
  });
});

describe("o e-mail", () => {
  const aviso = avisoDoEvento(evento("os.scheduled", { id: "10050-01" }), OS)!;

  it("sem destinatário, não há e-mail", () => {
    assert.equal(emailDoAviso(aviso, [], "https://app.dutelog.com.br"), null);
  });

  it("o assunto, o texto e o link da tela do portal no endereço do ambiente", () => {
    assert.deepEqual(emailDoAviso(aviso, ["gestora@aurora.example"], "https://app.dutelog.com.br/"), {
      to: ["gestora@aurora.example"],
      subject: "OS 10050-01 agendada · Dutelog",
      text: "OS 10050-01 agendada\nDesmontagem, transporte e montagem · 28/10/2026 08:00–12:00\n\nhttps://app.dutelog.com.br/portal/servicos?os=10050-01\n\nDutelog Soluções Logísticas",
    });
  });

  it("o da OS concluída diz que o comprovante, com a assinatura e as fotos do final, está no link", () => {
    const concluida = avisoDoEvento(evento("os.completed", { id: "10050-01", instante: "2026-10-28T14:40:00.000Z" }), OS)!;
    assert.equal(
      emailDoAviso(concluida, ["gestora@aurora.example"], "https://app.dutelog.com.br")?.text,
      "OS 10050-01 concluída\nDesmontagem, transporte e montagem · concluída em 28/10/2026 11:40\n\nO comprovante, com a assinatura e as fotos do final, está no portal:\nhttps://app.dutelog.com.br/portal/servicos/comprovante?os=10050-01\n\nDutelog Soluções Logísticas",
    );
  });

  it("o endereço do app por ambiente; o dute-btg fica de fora", () => {
    assert.equal(enderecoDoApp("dute-prod"), "https://app.dutelog.com.br");
    assert.equal(enderecoDoApp(" dute-homolog "), ENDERECO_DO_APP["dute-homolog"]);
    assert.equal(enderecoDoApp("dute-btg"), null);
    assert.equal(enderecoDoApp(""), null);
  });

  it("o id do aviso e do e-mail sai do evento", () => {
    assert.equal(idDoAviso("evt_1"), "ntf_evt_1");
    assert.equal(idDoEmail("evt_1"), "mail_evt_1");
  });
});

describe("o envio pelo Resend", () => {
  const email = { id: "mail_evt_1", from: "Dutelog <avisos@dutelog.com.br>", to: ["gestora@aurora.example"], subject: "OS agendada · Dutelog", text: "texto" };

  it("manda a chave no cabeçalho e o id do e-mail como chave de idempotência", async () => {
    const chamadas: Array<{ url: string; init: RequestInit }> = [];
    const buscar = (async (url: string, init: RequestInit) => {
      chamadas.push({ url, init });
      return new Response(JSON.stringify({ id: "re_123" }), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as unknown as typeof fetch;
    assert.deepEqual(await enviarPeloResend("re_chave", buscar)(email), { status: "sent", provider_id: "re_123" });
    assert.equal(chamadas.length, 1);
    assert.equal(chamadas[0].url, "https://api.resend.com/emails");
    const headers = chamadas[0].init.headers as Record<string, string>;
    assert.equal(headers.Authorization, "Bearer re_chave");
    assert.equal(headers["Idempotency-Key"], "mail_evt_1");
    assert.deepEqual(JSON.parse(String(chamadas[0].init.body)), { from: email.from, to: email.to, subject: email.subject, text: email.text });
  });

  it("a recusa do provedor vira erro, para a fila tentar de novo", async () => {
    const buscar = (async () => new Response(JSON.stringify({ message: "Domínio não verificado" }), { status: 403 })) as unknown as typeof fetch;
    await assert.rejects(enviarPeloResend("re_chave", buscar)(email), /Resend recusou o envio \(403\): Domínio não verificado/);
  });

  it("a chave é declarada só onde o segredo existe", () => {
    assert.deepEqual([...RESEND_AMBIENTES], ["dute-homolog", "dute-prod"]);
    for (const projeto of RESEND_AMBIENTES) assert.deepEqual(segredosDoResend(projeto), ["RESEND_API_KEY"]);
    for (const projeto of ["dute-btg", "demo-dute-operacao", "", null, undefined]) assert.deepEqual(segredosDoResend(projeto), [], String(projeto));
  });

  it("só a produção manda para qualquer contato; a homologação, só para a Dutelog, e o resto fica auditado", async () => {
    assert.deepEqual([...EMAIL_PARA_QUALQUER_CONTATO], ["dute-prod"]);
    assert.equal(emailParaQualquerContato("dute-prod"), true);
    for (const projeto of ["dute-homolog", "dute-btg", "", undefined]) assert.equal(emailParaQualquerContato(projeto), false, String(projeto));
    assert.equal(soDaDutelog(["ana@dutelog.com.br", " Leo@Dutelog.com.br "]), true);
    for (const para of [["gestora@aurora.example"], ["ana@dutelog.com.br", "gestora@aurora.example"], ["ana@dutelog.com.br.aurora.example"], []]) {
      assert.equal(soDaDutelog(para), false, para.join(","));
    }
    const enviados: string[][] = [];
    const enviar: EnviarEmail = async (mensagem) => {
      enviados.push(mensagem.to);
      return { status: "sent", provider_id: "re_1" };
    };
    assert.deepEqual(await soParaADutelog(enviar)({ ...email, to: ["ana@dutelog.com.br"] }), { status: "sent", provider_id: "re_1" });
    assert.deepEqual(await soParaADutelog(enviar)(email), { status: "audit" });
    assert.deepEqual(enviados, [["ana@dutelog.com.br"]]);
  });
});

describe("template do convite", () => {
  it("destaca o aceite, mantém link alternativo e escapa dados da pessoa", () => {
    const html = conviteHtml({ nome: '<Maria & Ana>', email: 'maria@example.com', link: 'https://app.dutelog.com.br/convite?invite=teste' });
    assert.match(html, /Aceitar convite/);
    assert.match(html, /&lt;Maria &amp; Ana&gt;/);
    assert.ok(!html.includes('<Maria & Ana>'));
    assert.match(html, /maria@example.com/);
    assert.match(html, /role="presentation"/);
    assert.equal(html.match(/href="https:\/\/app.dutelog.com.br\/convite\?invite=teste"/g)?.length, 2);
  });
  it("envia HTML junto com a alternativa em texto para o provedor", async () => {
    let body: Record<string, unknown> = {};
    const enviar = enviarPeloResend("chave-de-teste", (async (_url, init) => {
      body = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ id: "email-teste" }), { status: 200 });
    }) as typeof fetch);
    await enviar({ id: "id-teste", from: "Dutelog <avisos@dutelog.com.br>", to: ["maria@example.com"], subject: "Convite", text: "Alternativa em texto", html: "<h1>Convite</h1>" });
    assert.equal(body.html, "<h1>Convite</h1>");
    assert.equal(body.text, "Alternativa em texto");
  });
});
