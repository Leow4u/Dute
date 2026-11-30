import assert from "node:assert/strict";
import { before, beforeEach, describe, it } from "node:test";

import { getFirestore, type Firestore } from "firebase-admin/firestore";

/**
 * O pedido do portal pela callable de verdade (`createCustomerRequest`, pelo
 * `.run` do `onCall`), no emulador: o limite de itens e de anexos responde com
 * a mensagem que o cliente lê, e não com a "Falha interna" de um erro de
 * validação solto. O pedido de um evento só nasce pelo envio da edição
 * (eventos, parte 6): o id da edição e a chave `evento:<id>` vindos do
 * navegador recusam logo depois do perfil, antes do schema e da reserva.
 */

const PROJECT_ID = "demo-dute-operations";

type Wms = typeof import("./index.js");
type Callable = { run: (request: never) => unknown };

let wms: Wms;
let db: Firestore;

before(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("FIRESTORE_EMULATOR_HOST não definido.");
  wms = await import("./index.js");
  db = getFirestore();
});

beforeEach(async () => {
  await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: "DELETE" });
  await db.collection("users").doc("cli").set({ role: "cliente", customer_code: "ITAU", nome: "Renata" });
});

async function pedir(data: Record<string, unknown>): Promise<unknown> {
  const callable = wms.createCustomerRequest as unknown as Callable;
  return await callable.run({ auth: { uid: "cli", token: { email: "cli@itau.com.br" } }, data, rawRequest: {} } as never);
}

const item = (indice: number) => ({ sku_code: `ITAU-${String(indice).padStart(6, "0")}`, product_name: `Item ${indice}`, quantity: 1 });

describe("limites do pedido do portal", () => {
  it("acima de 100 itens, recusa com a mensagem do limite", async () => {
    await assert.rejects(
      pedir({ type: "retirada", idempotency_key: "grande", destination: "Agência Faria Lima", items: Array.from({ length: 101 }, (_, indice) => item(indice + 1)) }),
      (error: unknown) => {
        const erro = error as { code?: string; message?: string };
        assert.equal(erro.code, "invalid-argument");
        assert.equal(erro.message, "Um pedido leva até 100 itens de separação. Divida em mais de um pedido.");
        return true;
      },
    );
    assert.equal((await db.collection("customer_requests").get()).size, 0);
  });

  it("acima de 8 anexos, recusa com a mensagem do limite", async () => {
    const anexo = (indice: number) => ({
      file_name: `nota-${indice}.pdf`,
      file_url: `https://example.com/nota-${indice}.pdf`,
      storage_path: `client-requests/ITAU/nota-${indice}.pdf`,
      content_type: "application/pdf",
      size_bytes: 1000,
    });
    await assert.rejects(
      pedir({ type: "recebimento", idempotency_key: "anexos", items: [item(1)], attachments: Array.from({ length: 9 }, (_, indice) => anexo(indice)) }),
      (error: unknown) => {
        const erro = error as { code?: string; message?: string };
        assert.equal(erro.code, "invalid-argument");
        assert.equal(erro.message, "Um pedido leva até 8 anexos.");
        return true;
      },
    );
  });
});

describe("o pedido de um evento só nasce pelo envio da edição", () => {
  const PEDIDO_DE_EVENTO = "O pedido de um evento nasce pelo envio da edição.";

  async function recusaComoEvento(data: Record<string, unknown>) {
    await assert.rejects(pedir(data), (error: unknown) => {
      const erro = error as { code?: string; message?: string };
      assert.deepEqual([erro.code, erro.message], ["invalid-argument", PEDIDO_DE_EVENTO]);
      return true;
    });
  }

  it("o id da edição do evento não entra pelo navegador: recusa com a frase e nada nasce", async () => {
    await recusaComoEvento({ type: "retirada", idempotency_key: "evento-pelo-navegador", destination: "Hotel Unique", event_edition_id: "ced_0123456789abcdef", items: [item(1)] });
    // O campo é lido cru, antes do schema: o null, o texto vazio e o longo também dizem a frase.
    for (const valor of [null, "", "x".repeat(121)]) {
      await recusaComoEvento({ type: "retirada", idempotency_key: "evento-pelo-navegador", destination: "Hotel Unique", event_edition_id: valor, items: [item(1)] });
    }
    assert.equal((await db.collection("customer_requests").get()).size, 0);
  });

  it("a chave evento:<id> da solicitação da edição também recusa, sem o id: o pedido comum não toma o id dela", async () => {
    await recusaComoEvento({ type: "retirada", idempotency_key: "evento:ced_0123456789abcdef", destination: "Hotel Unique", items: [item(1)] });
    // O schema apara a chave antes do digest do id: com espaço na frente, é a mesma chave.
    await recusaComoEvento({ type: "retirada", idempotency_key: "  evento:ced_0123456789abcdef", destination: "Hotel Unique", items: [item(1)] });
    assert.equal((await db.collection("customer_requests").get()).size, 0);
    // A chave que só começa por "evento", sem os dois pontos, segue o caminho de sempre: aqui, a recusa do saldo.
    await assert.rejects(pedir({ type: "retirada", idempotency_key: "evento-comum", destination: "Hotel Unique", items: [item(1)] }), (error: unknown) => {
      assert.equal((error as { code?: string }).code, "failed-precondition");
      return true;
    });
  });
});
