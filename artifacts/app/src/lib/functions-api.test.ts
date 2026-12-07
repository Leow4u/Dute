import { afterEach, describe, expect, it, vi } from "vitest";

import { CABECALHO_DO_CLIENTE } from "./active-customer";
import { functionRoute } from "./functions-api";

describe("saldo na fila de aprovação", () => {
  it("apenas a janela de Pedidos é atendida pela callable", async () => {
    const path = "/api/customer-requests";
    const route = functionRoute(path, "GET", new URLSearchParams({ view: "orders" }));
    expect(route?.name).toBe("getOrderApprovalQueue");
    expect(await route?.payload(path)).toEqual({});
    expect(functionRoute(path, "GET", new URLSearchParams({ limit: "200" }))).toBeNull();
    expect(functionRoute(path, "POST", new URLSearchParams({ view: "orders" }))).toBeNull();
  });
});

describe("reenvio de convite", () => {
  it("agenda pelo acesso administrado com recibo e sem campos de acesso alteráveis", async () => {
    const path = "/api/invites/token-do-convite/resend";
    const route = functionRoute(path, "POST");
    expect(route?.name).toBe("mutateManagedEntity");
    expect(await route?.payload(path, { body: JSON.stringify({}) })).toMatchObject({ resource: "invites", action: "update", id: "token-do-convite", data: {}, idempotency_key: expect.any(String) });
    expect(functionRoute(path, "GET")).toBeNull();
  });
});

describe("fotos profissionais do produto", () => {
  it("gerencia remoção e principal em callable autenticada com recibo idempotente", async () => {
    const route = functionRoute("/api/catalog/photos/manage", "POST");
    expect(route?.name).toBe("manageCatalogPhotos");
    const body = { customer_code: "Cliente A", sku_code: "SKU", remove_photo_urls: ["https://example.test/removed.jpg"], idempotency_key: "remove-photo" };
    expect(await route?.payload("/api/catalog/photos/manage", { body: JSON.stringify(body) })).toEqual(body);
    expect(functionRoute("/api/catalog/photos/manage", "GET")).toBeNull();
  });
  it("envia a geração autenticada sem transformá-la em alteração de cadastro", async () => {
    const route = functionRoute("/api/products/generate-photo", "POST");
    expect(route?.name).toBe("generateCatalogPhoto");
    const body = { customer_code: "CLIENTE", source_url: "https://example.test/source.png", mode: "mannequin", request_id: "photo-request" };
    expect(await route?.payload("/api/products/generate-photo", { body: JSON.stringify(body) })).toEqual(body);
    expect(functionRoute("/api/products/generate-photo", "GET")).toBeNull();
  });
  it("mantém a aprovação separada com a foto principal e o cliente ativo", async () => {
    const body = { customer_code: "CLIENTE", sku_code: "SKU", photo_urls: ["https://example.test/generated.png"], primary_photo_url: "https://example.test/generated.png", idempotency_key: "approve-photo" };
    const route = functionRoute("/api/catalog/photos", "POST");
    expect(route?.name).toBe("addCatalogPhotos");
    expect(await route?.payload("/api/catalog/photos", { body: JSON.stringify(body) })).toEqual(body);
  });
});

describe("rotas de faturamento", () => {
  const daTela = (cliente: string, body?: unknown): RequestInit => ({
    headers: new Headers({ [CABECALHO_DO_CLIENTE]: cliente }),
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  afterEach(() => vi.unstubAllGlobals());

  it("envia a revisão que o administrador conferiu ao emitir no cliente ativo", async () => {
    const path = "/api/billing/periods/2026-11/emit";
    const route = functionRoute(path, "POST");
    expect(await route?.payload(path, daTela("Empresa da tela", {
      expected_review_version: "rev-conferida", customer_code: "Outra empresa", competencia: "2026-10",
    }))).toEqual({
      competencia: "2026-11", customer_code: "Empresa da tela", expected_review_version: "rev-conferida",
    });
  });

  it("prévia da competência vem do servidor, com o cálculo da emissão", async () => {
    const route = functionRoute("/api/billing/periods/2026-09", "GET");
    expect(route?.name).toBe("getBillingPreview");
    expect(await route?.payload("/api/billing/periods/2026-09", daTela("Cliente Alfa"))).toEqual({
      competencia: "2026-09",
      customer_code: "Cliente Alfa",
    });
  });

  it("lê e grava no cliente que a tela disse, não no que outra aba guardou no aparelho", async () => {
    // Outra aba trocou o cliente ativo guardado; esta aba continua no Cliente Beta.
    vi.stubGlobal("localStorage", { getItem: () => "Cliente Alfa", setItem: () => undefined });
    const chamadas: Array<[string, string, unknown?]> = [
      ["/api/billing/periods/2026-09", "GET"],
      ["/api/billing/periods/2026-09/emit", "POST"],
      ["/api/billing/periods/2026-09/pay", "POST"],
      ["/api/billing/periods/2026-09/manual", "PUT", { items: [], customer_code: "Cliente Alfa" }],
    ];
    for (const [pathname, method, body] of chamadas) {
      const payload = await functionRoute(pathname, method)?.payload(pathname, daTela("Cliente Beta", body));
      expect(payload, `${method} ${pathname}`).toMatchObject({ competencia: "2026-09", customer_code: "Cliente Beta" });
    }
  });

  it("a tarifa de viagem segue a área de faturamento do cliente escolhido na tela", async () => {
    const path = "/api/billing/price-list";
    const body = { item: "Viagem", auto_source: "mobiliario_viagem", lpu_item_id: "transporte", customer_code: "Outra conta" };
    const payload = await functionRoute(path, "POST")?.payload(path, daTela("Itaú", body));
    expect(payload).toMatchObject({ resource: "billing_price_list", action: "create", data: { ...body, customer_code: "Itaú" } });
  });

  it("sem o cliente da tela, nada sai", async () => {
    for (const [pathname, method] of [
      ["/api/billing/periods/2026-09", "GET"],
      ["/api/billing/periods/2026-09/emit", "POST"],
      ["/api/billing/periods/2026-09/pay", "POST"],
      ["/api/billing/periods/2026-09/manual", "PUT"],
    ]) {
      await expect(functionRoute(pathname, method)?.payload(pathname, {})).rejects.toThrow(
        "A tela não disse o cliente do faturamento.",
      );
    }
  });

  it("lista e evidências continuam fora da prévia", () => {
    expect(functionRoute("/api/billing/periods", "GET")).toBeNull();
    expect(functionRoute("/api/billing/periods/2026-09/evidence", "GET")).toBeNull();
    expect(functionRoute("/api/billing/periods/2026-09/emit", "POST")?.name).toBe(
      "emitBillingInvoice",
    );
  });
});

describe("rotas de pessoas e acessos", () => {
  it("remover/devolver acesso vai para setUserAccess com o id da pessoa", async () => {
    const route = functionRoute("/api/billing/users/uid-123/access", "POST");
    expect(route?.name).toBe("setUserAccess");
    const payload = await route?.payload("/api/billing/users/uid-123/access", {
      method: "POST",
      body: JSON.stringify({ active: false, reason: "Saiu" }),
    });
    expect(payload).toEqual({ active: false, reason: "Saiu", user_id: "uid-123" });
  });

  it("cancelar convite arquiva o convite pelo token", async () => {
    const route = functionRoute("/api/invites/tok-1", "DELETE");
    expect(route?.name).toBe("mutateManagedEntity");
    expect(await route?.payload("/api/invites/tok-1")).toMatchObject({
      resource: "invites",
      action: "archive",
      id: "tok-1",
    });
  });
});

describe("rota do Sistema", () => {
  it("a verificação do servidor chama getSystemHealth (não um ok fixo do navegador)", async () => {
    const route = functionRoute("/api/system/health", "GET");
    expect(route?.name).toBe("getSystemHealth");
    expect(await route?.payload("/api/system/health")).toEqual({});
    expect(functionRoute("/api/system/health", "POST")).toBeNull();
  });
});

describe("rota de arquivar item do portal", () => {
  it("vai para setClientItemArchived com o id da projeção", async () => {
    const route = functionRoute("/api/client/inventory/cinv_BTG_Pactual__SKU1/archive", "POST");
    expect(route?.name).toBe("setClientItemArchived");
    expect(
      await route?.payload("/api/client/inventory/cinv_BTG_Pactual__SKU1/archive", {
        method: "POST",
        body: JSON.stringify({ archived: true }),
      }),
    ).toEqual({ inventory_id: "cinv_BTG_Pactual__SKU1", archived: true });
  });
});

describe("faturas", () => {
  it("baixar planilha do relatório vai para exportBillingReport com o período", async () => {
    const route = functionRoute("/api/client/billing/report", "POST");
    expect(route?.name).toBe("exportBillingReport");
    expect(await route?.payload("/api/client/billing/report", { method: "POST", body: JSON.stringify({ from: "2026-07", to: "2026-09" }) })).toEqual({
      from: "2026-07",
      to: "2026-09",
    });
  });
});

describe("pedidos", () => {
  it("cancelar pedido vai para cancelCustomerOrder com o id e o motivo", async () => {
    const route = functionRoute("/api/client/orders/creq_9/cancel", "POST");
    expect(route?.name).toBe("cancelCustomerOrder");
    expect(await route?.payload("/api/client/orders/creq_9/cancel", { method: "POST", body: JSON.stringify({ reason: " adiado " }) })).toEqual({
      request_id: "creq_9",
      reason: "adiado",
    });
  });

  it("numerar solicitações antigas só grava com apply true", async () => {
    const route = functionRoute("/api/system/request-numbers", "POST");
    expect(route?.name).toBe("assignRequestNumbers");
    expect(await route?.payload("/api/system/request-numbers", { method: "POST", body: JSON.stringify({}) })).toEqual({ apply: false });
    expect(await route?.payload("/api/system/request-numbers", { method: "POST", body: JSON.stringify({ apply: true }) })).toEqual({ apply: true });
  });
});

describe("documentos da operação", () => {
  it("o arquivo sobe por uploadOperationalDocument com o conteúdo em base64", async () => {
    const route = functionRoute("/api/documents/upload", "POST");
    expect(route?.name).toBe("uploadOperationalDocument");
    const body = { customer_code: "BTG Pactual", file_name: "contrato.pdf", content_type: "application/pdf", data_base64: "JVBERi0=", document_type: "contrato" };
    expect(await route?.payload("/api/documents/upload", { method: "POST", body: JSON.stringify(body) })).toEqual(body);
  });
});

describe("envios para a Dutelog", () => {
  it("anexo do aviso sobe por uploadShipmentAttachment, não por URL assinada", async () => {
    const route = functionRoute("/api/client/shipments/attachments", "POST");
    expect(route?.name).toBe("uploadShipmentAttachment");
    expect(
      await route?.payload("/api/client/shipments/attachments", {
        method: "POST",
        body: JSON.stringify({ file_name: "nf.pdf", content_type: "application/pdf", data_base64: "JVBERi0=", entity_id: "draft_1" }),
      }),
    ).toEqual({ file_name: "nf.pdf", content_type: "application/pdf", data_base64: "JVBERi0=", entity_id: "draft_1" });
  });

  it("ler itens da nota vai para readShipmentInvoice com o arquivo enviado", async () => {
    const route = functionRoute("/api/client/shipments/read-invoice", "POST");
    expect(route?.name).toBe("readShipmentInvoice");
    expect(
      await route?.payload("/api/client/shipments/read-invoice", {
        method: "POST",
        body: JSON.stringify({ storage_path: "operational-documents/BTG_Pactual/2026-10/1-nf.pdf", content_type: "application/pdf" }),
      }),
    ).toEqual({ storage_path: "operational-documents/BTG_Pactual/2026-10/1-nf.pdf", content_type: "application/pdf" });
  });

  it("cancelar aviso vai para cancelShipmentNotice com o id e o motivo", async () => {
    const route = functionRoute("/api/client/shipments/creq_1/cancel", "POST");
    expect(route?.name).toBe("cancelShipmentNotice");
    expect(
      await route?.payload("/api/client/shipments/creq_1/cancel", {
        method: "POST",
        body: JSON.stringify({ reason: " fornecedor atrasou " }),
      }),
    ).toEqual({ request_id: "creq_1", reason: "fornecedor atrasou" });
  });
});

describe("anotações do Agent Dute", () => {
  it("lista e decide pela callable, com o id e a ação da rota", async () => {
    expect(functionRoute("/api/agent-dute/notes", "GET")?.name).toBe("listAgentNotes");
    const route = functionRoute("/api/agent-dute/notes/note_abc/approve", "POST");
    expect(route?.name).toBe("decideAgentNote");
    expect(
      await route?.payload("/api/agent-dute/notes/note_abc/approve", {
        method: "POST",
        body: JSON.stringify({ text: "Entregas só de manhã", visibility: "equipe", id: "outro", action: "x" }),
      }),
    ).toEqual({ text: "Entregas só de manhã", visibility: "equipe", id: "note_abc", action: "approve" });
    expect(
      await route?.payload("/api/agent-dute/notes/note_abc/approve", { method: "POST", body: JSON.stringify({ visibility: "todos" }) }),
    ).toEqual({ visibility: "todos", id: "note_abc", action: "approve" });
    expect(functionRoute("/api/agent-dute/notes/note_abc/apagar", "POST")).toBeNull();
  });
});

describe("correção de caixa no inventário de abertura", () => {
  it("envia escopo, destino e chave estável à callable usando o id da rota", async () => {
    const url = "/api/warehouse/opening-inventory/lines/linha%20original/move";
    const route = functionRoute(url, "POST");
    expect(route?.name).toBe("moveOpeningInventoryLine");
    const body = { customer_code: "Cliente A", session_id: "sessao-1", target_box_code: "CX-000009",
      reason: "Caixa anterior selecionada", idempotency_key: "tentativa-1", opening_line_id: "incorreto" };
    expect(await route?.payload(url, { method: "POST", body: JSON.stringify(body) })).toEqual({
      ...body, opening_line_id: "linha original",
    });
    expect(functionRoute(url, "GET")).toBeNull();
  });
});

describe("conferência persistente antes da guarda", () => {
  const scope = { customer_code: "Cliente A", session_id: "sessao-1", expected_revision: 4, idempotency_key: "tentativa-1" };
  it("cria caixa sem exigir medidas ou posição", async () => {
    const route = functionRoute("/api/warehouse/opening-inventory/boxes", "POST");
    expect(route?.name).toBe("createOpeningConferenceBox");
    expect(await route?.payload("", { body: JSON.stringify(scope) })).toEqual(scope);
  });
  it.each([
    ["read", "getOpeningConferenceBox"], ["lines", "saveOpeningConferenceLine"],
    ["state", "setOpeningConferenceBoxState"], ["store", "storeOpeningConferenceBox"],
    ["resume", "resumeOpeningConferenceBox"],
  ])("encaminha %s com código da rota e escopo preservado", async (action, name) => {
    const path = `/api/warehouse/opening-inventory/boxes/CX-000123/${action}`;
    const route = functionRoute(path, "POST");
    expect(route?.name).toBe(name);
    expect(await route?.payload(path, { body: JSON.stringify({ ...scope, box_code: "OUTRA", allow_tilt: true, orientation: "width_height_length" }) })).toEqual({
      ...scope, box_code: "CX-000123", allow_tilt: true, orientation: "width_height_length",
    });
    expect(functionRoute(path, "GET")).toBeNull();
  });
  it("remove somente o rascunho identificado na rota", async () => {
    const path = "/api/warehouse/opening-inventory/boxes/CX-000123/lines/linha%20dois/remove";
    const route = functionRoute(path, "POST");
    expect(route?.name).toBe("removeOpeningConferenceLine");
    expect(await route?.payload(path, { body: JSON.stringify({ ...scope, line_id: "outra" }) })).toEqual({
      ...scope, box_code: "CX-000123", line_id: "linha dois",
    });
  });
});

describe("a entrega do pedido de saída (parte 4.5a)", () => {
  it("o pedido vem do caminho e a escolha do corpo, para setOrderDelivery", async () => {
    const route = functionRoute("/api/orders/ord_118/delivery", "POST");
    expect(route?.name).toBe("setOrderDelivery");
    const entrega = { modo: "retirada", data: "2026-10-24", hora: "09:00", quem_retira: "Carlos Lima" };
    expect(await route?.payload("/api/orders/ord_118/delivery", { body: JSON.stringify({ entrega, idempotency_key: "k1", order_id: "outro" }) })).toEqual({
      order_id: "ord_118",
      entrega,
      idempotency_key: "k1",
    });
    expect(functionRoute("/api/orders/ord_118/delivery", "GET")).toBeNull();
  });
});

describe("cancelar o pedido de saída (pergunta 59)", () => {
  it("o pedido vem do caminho, o motivo e a chave do corpo, para cancelWarehouseOrder", async () => {
    const route = functionRoute("/api/orders/ord_118/cancel", "POST");
    expect(route?.name).toBe("cancelWarehouseOrder");
    expect(
      await route?.payload("/api/orders/ord_118/cancel", {
        body: JSON.stringify({ reason: "O cliente desistiu.", idempotency_key: "cancelar-1234", order_id: "outro", customer_code: "Outro" }),
      }),
    ).toEqual({ order_id: "ord_118", reason: "O cliente desistiu.", idempotency_key: "cancelar-1234" });
    expect(functionRoute("/api/orders/ord_118/cancel", "GET")).toBeNull();
    // O cancelamento do portal, antes da aprovação, segue com a callable do cliente.
    expect(functionRoute("/api/client/orders/req_1/cancel", "POST")?.name).toBe("cancelCustomerOrder");
  });
});

describe("o retorno do pedido de saída (parte 4.5d)", () => {
  it("o pedido vem do caminho e o que voltou do corpo, para receiveOrderReturn", async () => {
    const route = functionRoute("/api/orders/ord_118/return", "POST");
    expect(route?.name).toBe("receiveOrderReturn");
    const items = [{ sku_code: "BTG-EST-1", client_item_code: "EST-1", quantity: 12 }];
    expect(await route?.payload("/api/orders/ord_118/return", { body: JSON.stringify({ items, notes: " riscado ", idempotency_key: "k1" }) })).toEqual({
      order_id: "ord_118",
      items,
      notes: "riscado",
      idempotency_key: "k1",
    });
  });
});



describe("remoção de pessoa da lista", () => {
  it("arquiva pelo servidor com recibo sem excluir o perfil nem alterar o acesso", async () => {
    const path = "/api/billing/users/uid-123/archive";
    const route = functionRoute(path, "POST");
    expect(route?.name).toBe("mutateManagedEntity");
    expect(await route?.payload(path, { body: JSON.stringify({ role: "owner" }) })).toMatchObject({ resource: "users", action: "archive", id: "uid-123", data: {}, idempotency_key: expect.any(String) });
    expect(functionRoute(path, "DELETE")).toBeNull();
  });
});

describe("identidade da tentativa de convite", () => {
  it("preserva a chave de repetição sem passá-la como campo alterável do convite", async () => {
    for (const path of ["/api/invites", "/api/invites/token-do-convite/resend"]) {
      const data = path === "/api/invites" ? { email: "pessoa@example.test" } : {};
      const result = await functionRoute(path, "POST")!.payload(path, { body: JSON.stringify({ ...data, idempotency_key: "mesma-tentativa" }) });
      expect(result.idempotency_key).toBe("mesma-tentativa");
      expect(result.data).toEqual(data);
    }
  });
});
