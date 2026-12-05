import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import { deleteApp, initializeApp } from "firebase-admin/app";
import { Timestamp, getFirestore, type Firestore } from "firebase-admin/firestore";

import {
  CLIENT_NOTIFICATION_READS_COLLECTION,
  CLIENT_NOTIFICATIONS_COLLECTION,
  CURSOR_ID,
  EMAIL_OUTBOX_COLLECTION,
  NOTIFICATION_CURSORS_COLLECTION,
  TENTATIVAS_DO_EMAIL,
  enviarFila,
  enviarSoAuditoria,
  markNotificationsReadFor,
  relatoDosDesistidos,
  runNotificationsFor,
  type EnviarEmail,
} from "./avisos-gravacao.js";
import { EVENTS_COLLECTION } from "./events.js";

/**
 * A rotina dos avisos no emulador (parte 4.6a): a primeira rodada só marca o
 * cursor; depois, cada evento novo vira um aviso no sino e, para quem ligou
 * o modelo, um e-mail na fila, uma vez só, mesmo rodando de novo; o evento
 * do último minuto espera a próxima rodada; o cliente sem o módulo, o com o
 * portal desligado e o evento de outra codebase não dão aviso; a fila envia,
 * audita ou tenta de novo. Dados sintéticos.
 */

const PROJECT_ID = "demo-dute-operacao";
const ORIGEM = "https://app.dutelog.com.br";
const REMETENTE = "Dutelog <avisos@dutelog.com.br>";
const AS_10H = new Date("2026-10-28T13:00:00.000Z");

let db: Firestore;
let app: ReturnType<typeof initializeApp>;

before(() => {
  app = initializeApp({ projectId: PROJECT_ID }, "operacao-avisos-test");
  db = getFirestore(app);
});

after(async () => {
  await deleteApp(app);
});

function minutos(base: Date, quantos: number): Date {
  return new Date(base.getTime() + quantos * 60_000);
}

async function evento(id: string, type: string, payload: Record<string, unknown>, criadoEm: Date, extra: Record<string, unknown> = {}) {
  await db.collection(EVENTS_COLLECTION).doc(id).set({
    id,
    type,
    source: type.startsWith("nf.") ? "functions_financeiro" : "functions_operacao",
    customer_code: "ITAU",
    payload,
    occurred_at: criadoEm.toISOString(),
    created_at: Timestamp.fromDate(criadoEm),
    ...extra,
  });
}

async function rodar(agora: Date, enviar: EnviarEmail = enviarSoAuditoria) {
  return runNotificationsFor(db, { origem: ORIGEM, remetente: REMETENTE, enviar, agora: () => agora });
}

async function avisos() {
  return (await db.collection(CLIENT_NOTIFICATIONS_COLLECTION).get()).docs.map((doc) => doc.data()).sort((a, b) => String(a.id).localeCompare(String(b.id)));
}

async function emails() {
  return (await db.collection(EMAIL_OUTBOX_COLLECTION).get()).docs.map((doc) => doc.data()).sort((a, b) => String(a.id).localeCompare(String(b.id)));
}

beforeEach(async () => {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  if (!host) throw new Error("FIRESTORE_EMULATOR_HOST não definido.");
  await fetch(`http://${host}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: "DELETE" });
  const batch = db.batch();
  batch.set(db.collection("client_access").doc("ITAU"), { customer_code: "ITAU", modules: ["wms", "operacao", "financeiro"] });
  // A Safra contratou só a armazenagem e as faturas: a OS dela não dá aviso.
  batch.set(db.collection("client_access").doc("SAFRA"), { customer_code: "SAFRA", modules: ["wms", "financeiro"] });
  batch.set(db.collection("customer_contacts").doc("ct_gestora"), { customer_code: "ITAU", email: "gestora@itau.com", papel: "gestor_cliente", ativo: true, avisos: ["os_agendada", "nf_emitida"] });
  batch.set(db.collection("customer_contacts").doc("ct_obra"), { customer_code: "ITAU", email: "obra@gerenciadora.com", papel: "gerenciadora", ativo: true, avisos: ["os_agendada", "nf_emitida"] });
  batch.set(db.collection("customer_contacts").doc("ct_safra"), { customer_code: "SAFRA", email: "gestor@safra.com", papel: "gestor_cliente", ativo: true, avisos: ["os_agendada"] });
  batch.set(db.collection("service_orders").doc("10050-01"), { id: "10050-01", customer_code: "ITAU", tipo: "servico", servicos: ["transporte"], janela: { data: "2026-10-29", inicio: "08:00", fim: "12:00" } });
  batch.set(db.collection("service_orders").doc("10060-01"), { id: "10060-01", customer_code: "SAFRA", tipo: "servico", servicos: ["transporte"], janela: { data: "2026-10-29", inicio: "08:00", fim: null } });
  batch.set(db.collection("client_faturas").doc("fat_itau"), { id: "fat_itau", customer_code: "ITAU", nf: { numero: "1234" }, valor_cents: 50000, vencimento: "2026-11-27" });
  await batch.commit();
});

describe("a rotina dos avisos", () => {
  it("a primeira rodada só marca o cursor: o que veio antes não vira aviso", async () => {
    await evento("evt_antes", "os.scheduled", { id: "10050-01" }, minutos(AS_10H, -60));
    const resultado = await rodar(AS_10H);
    assert.equal(resultado.iniciou, true);
    assert.equal(resultado.eventos, 0);
    assert.deepEqual(await avisos(), []);
    const cursor = await db.collection(NOTIFICATION_CURSORS_COLLECTION).doc(CURSOR_ID).get();
    assert.equal(cursor.get("created_at").toMillis(), AS_10H.getTime());
    // A segunda rodada parte do cursor: o evento de antes continua fora.
    assert.equal((await rodar(minutos(AS_10H, 5))).avisos, 0);
  });

  it("o evento novo vira um aviso no sino e um e-mail para quem ligou o modelo, uma vez só", async () => {
    await rodar(AS_10H);
    await evento("evt_os", "os.scheduled", { id: "10050-01" }, minutos(AS_10H, 1));
    await evento("evt_nf", "nf.registered", { id: "fat_itau" }, minutos(AS_10H, 2));
    const resultado = await rodar(minutos(AS_10H, 5));
    assert.deepEqual(resultado, { iniciou: false, eventos: 2, avisos: 2, emails: 2, enviados: 0, auditados: 2, falhas: 0, desistidos: [] });

    const [daNf, daOs] = await avisos();
    assert.equal(daOs.id, "ntf_evt_os");
    assert.equal(daOs.customer_code, "ITAU");
    assert.equal(daOs.titulo, "OS 10050-01 agendada");
    assert.equal(daOs.texto, "Transporte · 29/10/2026 08:00–12:00");
    assert.equal(daOs.link, "/portal/servicos?os=10050-01");
    assert.equal(daNf.texto, "R$ 500,00 · vence 27/11/2026");

    const [daNfPorEmail, daOsPorEmail] = await emails();
    // A OS vai à gestora e à gerenciadora; a NF, que leva valor, só à gestora.
    assert.deepEqual(daOsPorEmail.to, ["gestora@itau.com", "obra@gerenciadora.com"]);
    assert.deepEqual(daNfPorEmail.to, ["gestora@itau.com"]);
    assert.equal(daOsPorEmail.status, "audit");
    assert.match(daOsPorEmail.text, /https:\/\/app\.dutelog\.com\.br\/portal\/servicos\?os=10050-01/);

    // Rodar de novo, mesmo com o cursor de volta ao começo, não duplica.
    await db.collection(NOTIFICATION_CURSORS_COLLECTION).doc(CURSOR_ID).set({ created_at: Timestamp.fromDate(AS_10H), evento_id: "" });
    const outra = await rodar(minutos(AS_10H, 6));
    assert.equal(outra.eventos, 2);
    assert.equal(outra.avisos, 0);
    assert.equal(outra.emails, 0);
    assert.equal((await avisos()).length, 2);
    assert.equal((await emails()).length, 2);
  });

  it("o evento do último minuto espera a próxima rodada", async () => {
    await rodar(AS_10H);
    await evento("evt_os", "os.scheduled", { id: "10050-01" }, minutos(AS_10H, 4.5));
    assert.equal((await rodar(minutos(AS_10H, 5))).eventos, 0);
    assert.equal((await rodar(minutos(AS_10H, 6))).avisos, 1);
  });

  it("o cliente sem o módulo, o evento de outra codebase e o evento sem aviso ficam de fora", async () => {
    await rodar(AS_10H);
    await evento("evt_safra", "os.scheduled", { id: "10060-01" }, minutos(AS_10H, 1), { customer_code: "SAFRA" });
    await evento("evt_wms", "os.scheduled", { id: "10050-01" }, minutos(AS_10H, 1), { source: "functions_wms" });
    await evento("evt_sem_data", "os.planned", { id: "10050-01", data: null }, minutos(AS_10H, 1));
    await evento("evt_cancelada", "os.cancelled", { id: "10050-01" }, minutos(AS_10H, 1));
    await evento("evt_sem_os", "os.started", { id: "10099-01" }, minutos(AS_10H, 1));
    const resultado = await rodar(minutos(AS_10H, 5));
    assert.equal(resultado.eventos, 4);
    assert.equal(resultado.avisos, 0);
    assert.deepEqual(await avisos(), []);
    assert.deepEqual(await emails(), []);
  });

  it("o cliente com o portal desligado não recebe aviso, nem no sino nem por e-mail; o portal religado volta a receber os novos (pergunta 71)", async () => {
    await rodar(AS_10H);
    await db.collection("client_access").doc("ITAU").set({ portal_ativo: false }, { merge: true });
    await evento("evt_cortado", "os.scheduled", { id: "10050-01" }, minutos(AS_10H, 1));
    const cortado = await rodar(minutos(AS_10H, 5));
    assert.deepEqual([cortado.eventos, cortado.avisos, cortado.emails], [1, 0, 0]);
    assert.deepEqual([await avisos(), await emails()], [[], []]);

    // Religado, o evento novo dá aviso; o de quando estava desligado não volta.
    await db.collection("client_access").doc("ITAU").set({ portal_ativo: true }, { merge: true });
    await evento("evt_religado", "os.scheduled", { id: "10050-01" }, minutos(AS_10H, 6));
    const religado = await rodar(minutos(AS_10H, 10));
    assert.deepEqual([religado.eventos, religado.avisos, religado.emails], [1, 1, 1]);
    assert.deepEqual((await avisos()).map((aviso) => aviso.id), ["ntf_evt_religado"]);
  });

  it("o alerta de itens parados aprovado no núcleo vira aviso; o proposto e o do cliente sem armazenagem, não (parte 5.4f)", async () => {
    await rodar(AS_10H);
    const alerta = { customer_code: "ITAU", regra: { parado_dias: 90, sem_giro_dias: 180 }, itens_enviados: [{ sku_code: "ITAU-000001", client_item_code: "POLO-M", saldo: 30 }] };
    await db.collection("ai_stock_alerts").doc("alerta_itau").set({ id: "alerta_itau", status: "aprovada", ...alerta });
    await db.collection("ai_stock_alerts").doc("alerta_proposto").set({ id: "alerta_proposto", status: "proposta", ...alerta });
    await db.collection("ai_stock_alerts").doc("alerta_obra").set({ id: "alerta_obra", status: "aprovada", ...alerta, customer_code: "OBRA" });
    await db.collection("client_access").doc("OBRA").set({ customer_code: "OBRA", modules: ["operacao"] });
    await db.collection("customer_contacts").doc("ct_gestora").update({ avisos: ["os_agendada", "nf_emitida", "estoque_parado"] });
    const doNucleo = { source: "functions_core" };
    await evento("evt_parado", "estoque_parado.aprovado", { id: "alerta_itau", itens: 1 }, minutos(AS_10H, 1), doNucleo);
    await evento("evt_proposto", "estoque_parado.aprovado", { id: "alerta_proposto", itens: 1 }, minutos(AS_10H, 1), doNucleo);
    await evento("evt_obra", "estoque_parado.aprovado", { id: "alerta_obra", itens: 1 }, minutos(AS_10H, 1), { ...doNucleo, customer_code: "OBRA" });
    await evento("evt_descartado", "estoque_parado.descartado", { id: "alerta_itau", itens: 0 }, minutos(AS_10H, 1), doNucleo);
    await evento("evt_outra_fonte", "estoque_parado.aprovado", { id: "alerta_itau", itens: 1 }, minutos(AS_10H, 1));
    const resultado = await rodar(minutos(AS_10H, 5));
    assert.equal(resultado.eventos, 4);
    assert.equal(resultado.avisos, 1);
    assert.equal(resultado.emails, 1);
    const [aviso] = await avisos();
    assert.equal(aviso.id, "ntf_evt_parado");
    assert.equal(aviso.titulo, "1 item parado no estoque");
    assert.equal(aviso.texto, "Sem movimento há 90 dias ou mais · POLO-M");
    assert.equal(aviso.link, "/portal/estoque");
    const [email] = await emails();
    assert.deepEqual(email.to, ["gestora@itau.com"]);
    assert.match(email.text, /https:\/\/app\.dutelog\.com\.br\/portal\/estoque/);
  });

  it("separa os avisos e o e-mail pelos usuários com acesso ao estoque da chegada ou do alerta", async () => {
    await rodar(AS_10H);
    const stock = db.doc("client_access/ITAU").collection("stocks");
    const models = ["estoque_disponivel", "estoque_parado"];
    await Promise.all([
      stock.doc("store").set({ name: "STORE", allowed_user_ids: ["gestora"] }),
      stock.doc("inst").set({ name: "INSTITUCIONAL", allowed_user_ids: ["obra", "bloqueada", "outro-cliente"] }),
      db.doc("users/gestora").set({ role: "cliente", customer_code: "ITAU", email: "gestora@itau.com" }),
      db.doc("users/obra").set({ role: "cliente", customer_code: "ITAU", email: "OBRA@gerenciadora.com" }),
      db.doc("users/bloqueada").set({ role: "cliente", customer_code: "ITAU", email: "semacesso@itau.com", access_disabled: true }),
      db.doc("users/outro-cliente").set({ role: "cliente", customer_code: "SAFRA", email: "outra@itau.com" }),
      db.doc("customer_contacts/ct_gestora").update({ avisos: models }),
      db.doc("customer_contacts/ct_obra").update({ avisos: models }),
      ...["semacesso", "outra", "sem-login"].map(nome => db.doc("customer_contacts/" + nome).set({ customer_code: "ITAU", email: nome + "@itau.com", ativo: true, avisos: models })),
    ]);
    for (const [id, origem] of [["chegada-inst", { stock_id: "inst" }], ["chegada-store", {}]] as const) {
      await db.doc("inbound_receipts/" + id).set({ id, customer_code: "ITAU", ...origem, status: "received", putaway_status: "completed" });
      await evento(id, "inventory.arrival_stored", { id, receipt_id: id, notification_model: "estoque_disponivel", items: [{ sku_code: id, quantity: 2 }] }, minutos(AS_10H, 1), { source: "functions" });
    }
    await evento("origem-divergente", "inventory.arrival_stored", {
      id: "chegada-inst", receipt_id: "chegada-inst", notification_model: "estoque_disponivel",
      stock_id: "store", items: [{ sku_code: "OUTRO", quantity: 8 }],
    }, minutos(AS_10H, 1), { source: "functions", stock_id: "inst" });
    for (const [id, origem, itens] of [
      ["parado-inst", { stock_id: "inst" }, [{ sku_code: "CAD", stock_id: "inst" }]],
      ["parado-legado", {}, [{ sku_code: "CAD" }]],
      ["parado-inconsistente", { stock_id: "inst" }, [{ sku_code: "SEGREDO", stock_id: "store" }]],
      ["parado-sem-origem-no-item", { stock_id: "inst" }, [{ sku_code: "INCERTO" }]],
    ] as const) {
      await db.doc("ai_stock_alerts/" + id).set({ id, customer_code: "ITAU", status: "aprovada", ...origem, itens_enviados: itens });
      await evento(id, "estoque_parado.aprovado", { id }, minutos(AS_10H, 1), { source: "functions_core" });
    }
    const resultado = await rodar(minutos(AS_10H, 5));
    assert.equal(resultado.avisos, 3);
    assert.equal(resultado.emails, 3);
    assert.deepEqual((await avisos()).map(row => [row.entidade, row.stock_id]), [["chegada-inst", "inst"], ["chegada-store", "store"], ["parado-inst", "inst"]]);
    for (const row of await emails()) {
      assert.deepEqual(row.to, row.stock_id === "inst" ? ["obra@gerenciadora.com"] : ["gestora@itau.com"]);
    }
  });

  it("sem contato com o modelo ligado, só o sino", async () => {
    await rodar(AS_10H);
    await evento("evt_concluida", "os.completed", { id: "10050-01", instante: minutos(AS_10H, 1).toISOString() }, minutos(AS_10H, 1));
    const resultado = await rodar(minutos(AS_10H, 5));
    assert.equal(resultado.avisos, 1);
    assert.equal(resultado.emails, 0);
    assert.deepEqual(await emails(), []);
  });

  it("a chegada guardada por caixa ou linha dá um aviso e e-mail por evento, sem duplicar no replay", async () => {
    await rodar(AS_10H);
    await db.collection("customer_contacts").doc("ct_obra").update({ avisos: ["estoque_disponivel"] });
    await db.collection("customer_contacts").doc("ct_safra").update({ avisos: ["estoque_disponivel"] });
    for (const [id, source] of [["inb_caixa", "functions_inbound_boxes"], ["inb_linha", "functions"]]) {
      await db.collection("inbound_receipts").doc(id).set({ id, customer_code: "ITAU", status: "received", putaway_status: "completed" });
      await evento(`evt_${id}`, "inventory.arrival_stored", {
        id, receipt_id: id, notification_model: "estoque_disponivel",
        items: [{ sku_code: "ITAU-000001", client_item_code: "POLO-XG", quantity: 41, box_code: "CX-001", location_id: "A-01", valor_cents: 55555 }],
      }, minutos(AS_10H, 1), { source });
    }
    const resultado = await rodar(minutos(AS_10H, 5));
    assert.deepEqual([resultado.eventos, resultado.avisos, resultado.emails, resultado.auditados], [2, 2, 2, 2]);
    for (const aviso of await avisos()) {
      assert.equal(aviso.customer_code, "ITAU");
      assert.equal(aviso.modelo, "estoque_disponivel");
      assert.equal(aviso.titulo, "Produtos disponíveis em estoque");
      assert.equal(aviso.link, "/portal/estoque");
      assert.doesNotMatch(JSON.stringify(aviso), /CX-001|A-01|55555/);
    }
    for (const email of await emails()) {
      assert.deepEqual(email.to, ["obra@gerenciadora.com"]);
      assert.match(email.text, /41 un\. recebidas e guardadas/);
      assert.match(email.text, /Consulte o saldo atual no estoque\./);
      assert.match(email.text, /https:\/\/app\.dutelog\.com\.br\/portal\/estoque/);
    }
    await db.collection(NOTIFICATION_CURSORS_COLLECTION).doc(CURSOR_ID).set({ created_at: Timestamp.fromDate(AS_10H), evento_id: "" });
    const replay = await rodar(minutos(AS_10H, 6));
    assert.deepEqual([replay.eventos, replay.avisos, replay.emails], [2, 0, 0]);
    assert.deepEqual([(await avisos()).length, (await emails()).length], [2, 2]);
  });

  it("sem adesão ao novo modelo, a chegada guardada aparece somente no sino", async () => {
    await rodar(AS_10H);
    await db.collection("inbound_receipts").doc("inb_sem_optin").set({ customer_code: "ITAU", status: "received", putaway_status: "completed" });
    await evento("evt_chegada", "inventory.arrival_stored", {
      id: "inb_sem_optin", receipt_id: "inb_sem_optin", notification_model: "estoque_disponivel", items: [{ sku_code: "ITAU-000001", quantity: 3 }],
    }, minutos(AS_10H, 1), { source: "functions_inbound_boxes" });
    const resultado = await rodar(minutos(AS_10H, 5));
    assert.deepEqual([resultado.avisos, resultado.emails], [1, 0]);
    assert.equal((await avisos())[0].modelo, "estoque_disponivel");
    assert.deepEqual(await emails(), []);
  });

  it("não avisa estoque de outro cliente, sem dono, incompleto, de outra fonte ou com acesso desligado", async () => {
    await rodar(AS_10H);
    const casos = [
      { id: "inb_outro", customer: "ITAU", owner: "SAFRA" },
      { id: "inb_sem_dono", customer: "ITAU", owner: "" },
      { id: "inb_incompleto", customer: "ITAU", owner: "ITAU", putaway: "pending" },
      { id: "inb_fonte", customer: "ITAU", owner: "ITAU", source: "functions_operacao" },
      { id: "inb_sem_wms", customer: "OBRA", owner: "OBRA" },
      { id: "inb_sem_portal", customer: "SAFRA", owner: "SAFRA" },
      { id: "inb_referencia", customer: "ITAU", owner: "ITAU", receipt_id: "outro_id" },
    ];
    await db.collection("client_access").doc("OBRA").set({ modules: ["operacao", "financeiro"] });
    await db.collection("client_access").doc("SAFRA").update({ portal_ativo: false });
    await db.collection("customer_contacts").doc("ct_obra").update({ avisos: ["estoque_disponivel"] });
    for (const caso of casos) {
      await db.collection("inbound_receipts").doc(caso.id).set({ customer_code: caso.owner, status: "received", putaway_status: caso.putaway ?? "completed" });
      await evento(`evt_${caso.id}`, "inventory.arrival_stored", {
        id: caso.id, receipt_id: caso.receipt_id ?? caso.id, notification_model: "estoque_disponivel", items: [{ sku_code: "ITAU-000001", quantity: 3 }],
      }, minutos(AS_10H, 1), { customer_code: caso.customer, source: caso.source ?? "functions_inbound_boxes" });
    }
    const resultado = await rodar(minutos(AS_10H, 5));
    assert.deepEqual([resultado.eventos, resultado.avisos, resultado.emails], [7, 0, 0]);
    assert.deepEqual([await avisos(), await emails()], [[], []]);
  });

  it("não envia a chegada histórica sem o marcador novo mesmo que ela esteja após o cursor", async () => {
    await rodar(AS_10H);
    await db.collection("customer_contacts").doc("ct_obra").update({ avisos: ["estoque_disponivel"] });
    await db.collection("inbound_receipts").doc("inb_legado").set({ customer_code: "ITAU", status: "received", putaway_status: "completed" });
    await evento("evt_chegada_legada", "inventory.arrival_stored", {
      id: "inb_legado", receipt_id: "inb_legado", items: [{ sku_code: "ITAU-000001", quantity: 3 }],
    }, minutos(AS_10H, 1), { source: "functions_inbound_boxes" });
    const resultado = await rodar(minutos(AS_10H, 5));
    assert.deepEqual([resultado.eventos, resultado.avisos, resultado.emails], [1, 0, 0]);
    assert.deepEqual([await avisos(), await emails()], [[], []]);
  });
});

describe("a fila de e-mail", () => {
  async function pendente(id: string, tentativas = 0) {
    await db.collection(EMAIL_OUTBOX_COLLECTION).doc(id).set({ id, to: ["gestora@itau.com"], subject: "Assunto", text: "Texto", status: "pending", tentativas });
  }

  it("o enviado guarda o id do provedor e não sai de novo", async () => {
    await pendente("mail_a");
    let chamadas = 0;
    const enviar: EnviarEmail = async (email) => {
      chamadas += 1;
      assert.equal(email.from, REMETENTE);
      assert.equal(email.id, "mail_a");
      return { status: "sent", provider_id: "re_1" };
    };
    assert.deepEqual(await enviarFila(db, enviar, REMETENTE), { enviados: 1, auditados: 0, falhas: 0, desistidos: [] });
    const enviado = (await db.collection(EMAIL_OUTBOX_COLLECTION).doc("mail_a").get()).data()!;
    assert.equal(enviado.status, "sent");
    assert.equal(enviado.provider_id, "re_1");
    assert.ok(enviado.enviado_em);
    assert.deepEqual(await enviarFila(db, enviar, REMETENTE), { enviados: 0, auditados: 0, falhas: 0, desistidos: [] });
    assert.equal(chamadas, 1);
  });

  it("a falha tenta de novo e, na quinta, fica como falha", async () => {
    await pendente("mail_b", TENTATIVAS_DO_EMAIL - 2);
    const falhar: EnviarEmail = async () => {
      throw new Error("Resend recusou o envio (500): fora do ar");
    };
    const primeira = await enviarFila(db, falhar, REMETENTE);
    assert.equal(primeira.falhas, 1);
    assert.deepEqual(primeira.desistidos, []);
    let lido = (await db.collection(EMAIL_OUTBOX_COLLECTION).doc("mail_b").get()).data()!;
    assert.equal(lido.status, "pending");
    assert.equal(lido.tentativas, TENTATIVAS_DO_EMAIL - 1);
    assert.match(lido.erro, /fora do ar/);
    const quinta = await enviarFila(db, falhar, REMETENTE);
    lido = (await db.collection(EMAIL_OUTBOX_COLLECTION).doc("mail_b").get()).data()!;
    assert.equal(lido.status, "failed");
    assert.equal(lido.tentativas, TENTATIVAS_DO_EMAIL);
    assert.deepEqual(quinta.desistidos, [{ id: "mail_b", erro: "Resend recusou o envio (500): fora do ar" }]);
  });

  it("o e-mail que desistiu vira uma linha de erro com a primeira linha fixa e sem o endereço", () => {
    assert.equal(relatoDosDesistidos([]), null);
    assert.equal(
      relatoDosDesistidos([
        { id: "mail_b", erro: "Resend recusou o envio (422): gestora@itau.com não existe" },
        { id: "mail_c", erro: "Resend recusou o envio (500): fora do ar" },
      ]),
      [
        `E-mail sem envio depois de ${TENTATIVAS_DO_EMAIL} tentativas (runNotifications)`,
        "mail_b: Resend recusou o envio (422): <e-mail> não existe",
        "mail_c: Resend recusou o envio (500): fora do ar",
      ].join("\n"),
    );
  });
});

describe("o sino visto (parte 4.6c)", () => {
  const roberto = { uid: "cli-itau", role: "cliente" as const, customer_code: "ITAU" };

  it("grava até quando o login viu os avisos; repetir só avança o instante", async () => {
    assert.deepEqual(await markNotificationsReadFor(db, roberto, {}, () => AS_10H), { lidos_ate: AS_10H.toISOString() });
    let marca = (await db.collection(CLIENT_NOTIFICATION_READS_COLLECTION).doc("cli-itau").get()).data()!;
    assert.equal(marca.customer_code, "ITAU");
    assert.equal(marca.lidos_ate.toMillis(), AS_10H.getTime());
    await markNotificationsReadFor(db, roberto, undefined, () => minutos(AS_10H, 3));
    marca = (await db.collection(CLIENT_NOTIFICATION_READS_COLLECTION).doc("cli-itau").get()).data()!;
    assert.equal(marca.lidos_ate.toMillis(), minutos(AS_10H, 3).getTime());
    assert.equal((await db.collection(EVENTS_COLLECTION).get()).size, 0, "marcar como visto não é evento");
  });

  it("campo a mais ou quem não é cliente, recusa", async () => {
    await assert.rejects(markNotificationsReadFor(db, roberto, { ate: "2026-10-28" }), /Campo não aceito/);
    await assert.rejects(markNotificationsReadFor(db, { uid: "interno-1", role: "interno" }, {}), /Só o cliente/);
    assert.equal((await db.collection(CLIENT_NOTIFICATION_READS_COLLECTION).get()).size, 0);
  });
});

describe("permissões dos e-mails de estoque já enfileirados", () => {
  const cliente = "ITAU";
  const arrival = "estoque_disponivel";
  const stale = "estoque_parado";
  const gestor = "gestora@itau.com";
  const obra = "obra@gerenciadora.com";
  const stock = (id: string) => db.collection("client_access").doc(cliente).collection("stocks").doc(id);
  const fila = (id: string) => db.collection(EMAIL_OUTBOX_COLLECTION).doc(id);

  beforeEach(async () => {
    const batch = db.batch();
    for (const [uid, email] of [["gestora", gestor], ["obra", obra]]) {
      batch.set(db.collection("users").doc(uid), { role: "cliente", customer_code: cliente, email });
      batch.update(db.collection("customer_contacts").doc(`ct_${uid}`), { avisos: [arrival, stale] });
    }
    batch.set(stock("institucional"), { allowed_user_ids: ["gestora", "obra"] });
    batch.set(stock("store"), { allowed_user_ids: ["obra"] });
    await batch.commit();
  });

  async function enfileirar(id: string, modelo: string, extras: Record<string, unknown>) {
    await fila(id).set({ status: "pending", customer_code: cliente, modelo, to: [gestor, obra],
      subject: "Estoque", text: "Itens no estoque", tentativas: 0, ...extras });
  }

  it("remove o login revogado e revalida a adesão em uma nova tentativa", async () => {
    await enfileirar("institucional", arrival, { stock_id: "institucional" });
    await stock("institucional").update({ allowed_user_ids: ["gestora"] });
    const destinatarios: string[][] = [];
    assert.equal((await enviarFila(db, async email => {
      destinatarios.push(email.to);
      throw new Error("Indisponível");
    }, REMETENTE)).falhas, 1);
    assert.deepEqual(destinatarios, [[gestor]]);
    assert.deepEqual((await fila("institucional").get()).get("to"), [gestor]);

    await db.collection("customer_contacts").doc("ct_gestora").update({ avisos: [] });
    const resultado = await enviarFila(db, async email => {
      destinatarios.push(email.to);
      return { status: "sent" };
    }, REMETENTE);
    assert.deepEqual(destinatarios, [[gestor]]);
    assert.equal(resultado.enviados, 0);
    const cancelado = await fila("institucional").get();
    assert.equal(cancelado.get("status"), "cancelled");
    assert.deepEqual(cancelado.get("to"), []);
  });

  it("cancela quando o login foi desativado, inclusive quando o aviso tem um destinatário identificado", async () => {
    await enfileirar("pessoal", arrival, { stock_id: "institucional", notification_user_id: "gestora" });
    await db.collection("users").doc("gestora").update({ access_disabled: true });
    const enviados: string[] = [];
    await enviarFila(db, async email => { enviados.push(email.id); return { status: "sent" }; }, REMETENTE);
    assert.deepEqual(enviados, []);
    assert.equal((await fila("pessoal").get()).get("status"), "cancelled");
  });

  it("resolve recibos antigos pela origem e cancela agregados ambíguos, fontes alheias ou ausentes", async () => {
    const casos = [
      { id: "store-antigo", modelo: arrival, colecao: "inbound_receipts", dados: { customer_code: cliente } },
      { id: "institucional", modelo: arrival, colecao: "inbound_receipts", dados: { customer_code: cliente, stock_id: "institucional" } },
      { id: "outro-cliente", modelo: arrival, colecao: "inbound_receipts", dados: { customer_code: "SAFRA" } },
      { id: "agregado", modelo: stale, colecao: "ai_stock_alerts", dados: { customer_code: cliente } },
    ];
    await stock("institucional").update({ allowed_user_ids: ["gestora"] });
    for (const caso of casos) {
      await db.collection(caso.colecao).doc(caso.id).set(caso.dados);
      await db.collection(CLIENT_NOTIFICATIONS_COLLECTION).doc(caso.id).set({ customer_code: cliente, modelo: caso.modelo, entidade: caso.id });
      await enfileirar(caso.id, caso.modelo, { aviso_id: caso.id });
    }
    await enfileirar("fonte-ausente", arrival, { aviso_id: "inexistente" });
    const enviados = new Map<string, string[]>();
    await enviarFila(db, async email => { enviados.set(email.id, email.to); return { status: "sent" }; }, REMETENTE);
    assert.deepEqual([...enviados.keys()].sort(), ["institucional", "store-antigo"]);
    assert.deepEqual(enviados.get("store-antigo"), [obra]);
    assert.deepEqual(enviados.get("institucional"), [gestor]);
    assert.equal((await fila("store-antigo").get()).get("stock_id"), "store");
    for (const id of ["agregado", "outro-cliente", "fonte-ausente"]) {
      assert.equal((await fila(id).get()).get("status"), "cancelled");
    }
  });
});
