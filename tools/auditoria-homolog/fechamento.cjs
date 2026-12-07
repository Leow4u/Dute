"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { spec } = require("../homolog-estoque-local/fixture.cjs");

// Fechamento mensal de armazenagem, anterior aos outros ensaios. As quantias e
// os destinos são da amostra. O módulo Financeiro fiscal não participa.
const PERIOD = "2025-09";
const PRICE_SOURCES = ["abastecimento_sp", "abastecimento_rj"];
const RATES = [
  {
    id: 1,
    item: "Posição pallet – armazenamento mensal",
    unidade: "Pallet/mês",
    grupo: "Armazenagem",
    valor_unit: 11.2,
    auto_source: null,
    furniture_pallet_detail: true,
  },
  {
    id: 2,
    item: "Reposição da loja SP",
    unidade: "Pedido",
    grupo: "Reposição",
    valor_unit: 19.25,
    auto_source: PRICE_SOURCES[0],
  },
  {
    id: 3,
    item: "Reposição da loja RJ",
    unidade: "Pedido",
    grupo: "Reposição",
    valor_unit: 31.75,
    auto_source: PRICE_SOURCES[1],
  },
  {
    id: 4,
    item: "Quantidade de móveis armazenados",
    unidade: "Peça(s)",
    grupo: "Armazenagem",
    valor_unit: 42,
    auto_source: null,
  },
];

function lines(preview) {
  return preview.grupos.flatMap((group) => group.itens);
}

function checkPreview(preview, destinations, pallets) {
  const rows = lines(preview);
  assert.deepEqual(rows.map((row) => row.price_list_id).sort(), [1, 2, 3]);
  const position = rows.find((row) => row.price_list_id === 1);
  assert.equal(position.qtde, pallets);
  assert.equal(position.furniture_pallet_qty, pallets ? 12 : null);
  assert.equal(position.total_cents, pallets * 1120);
  for (const [i, destination] of destinations.entries()) {
    const charge = rows.find((row) => row.price_list_id === i + 2);
    assert.equal(charge.qtde, 1);
    assert.equal(charge.total_cents, i === 0 ? 1925 : 3175);
    const evidence = preview.evidence[PRICE_SOURCES[i]];
    assert.equal(evidence.status, "verified");
    assert.deepEqual(
      evidence.references.map(({ id, stock_id, quantity }) => ({
        id,
        stock_id,
        quantity,
      })),
      [{ id: destination.id, stock_id: destination.stock, quantity: 1 }],
    );
  }
  assert.equal(preview.total_cents, pallets * 1120 + 5100);
}

// A subconta fechada tem um vínculo documental com o cliente desta execução,
// nenhum usuário e nenhum destinatário. Relê essas condições antes de publicar.
async function privateBillingAccount(ctx, customer) {
  const access = await ctx.db.doc("client_access/" + customer).get();
  assert.equal(access.get("audit_run"), ctx.marker);
  assert.equal(access.get("customer_code"), customer);
  assert.equal(access.get("portal_ativo"), false);
  assert.deepEqual(access.get("modules"), []);
  const master = await ctx.db.doc("customers/" + customer).get();
  assert.equal(master.exists, false);
  for (const name of ["customer_contacts", "customer_accounts", "users"]) {
    const recipients = await ctx.db
      .collection(name)
      .where("customer_code", "==", customer)
      .limit(1)
      .get();
    assert.ok(recipients.empty);
  }
}

async function run(ctx) {
  const fixture = spec(ctx.runId);
  assert.equal(
    new URL(ctx.baseURL).origin,
    "https://dute-app-368642218894.southamerica-east1.run.app",
  );
  assert.equal(ctx.marker, fixture.marker);
  assert.equal(ctx.customerCode, fixture.customerCode);
  assert.equal(ctx.storeId, fixture.stockId);
  assert.equal(ctx.institutionalId, fixture.institutionalId);
  assert.notEqual(ctx.users.financeiro.uid, ctx.users.admin.uid);

  const customer = ctx.customerCode + "-FECH";
  const { billingDocumentId } =
    await import("../../functions/wms/lib/domain/billing-scope.js");
  const { customerBillingConfigId } =
    await import("../../functions/wms/lib/domain/billing-customer-policy.js");
  const periodId = billingDocumentId(customer, PERIOD);
  const nonce = ctx.marker + "-fechamento-salvar";
  const destinations = [
    { id: ctx.marker + "-fech-ped-sp", state: "SP", stock: ctx.storeId },
    {
      id: ctx.marker + "-fech-ped-rj",
      state: "RJ",
      stock: ctx.institutionalId,
    },
  ];
  const call = (role, name, data = {}) =>
    ctx.call(role, name, {
      customer_code: customer,
      competencia: PERIOD,
      ...data,
    });
  const prepare = await ctx.step(
    "preparar-subconta-e-pedidos-ficticios",
    async () => {
      // A referência do cliente pai precisa ser da fixture desta execução.
      assert.equal(
        (await ctx.db.doc("customers/" + ctx.customerCode).get()).get(
          "demoSeed",
        ),
        ctx.marker,
      );
      await ctx.create("client_access/" + customer, {
        customer_code: customer,
        portal_ativo: false,
        modules: [],
      });
      await privateBillingAccount(ctx, customer);
      for (const name of [
        "billing_periods",
        "billing_manual",
        "billing_operational_snapshots",
        "client_invoices",
      ]) {
        const path = name + "/" + periodId;
        assert.equal((await ctx.db.doc(path).get()).exists, false);
        ctx.track(path, undefined, { field: "customer_code", value: customer });
      }
      ctx.trackQuery("events", "customer_code", customer);
      // O recibo de saveBillingManual identifica o ator e a chave, mas não o cliente.
      const signature = JSON.stringify({
        actor: ctx.users.financeiro.uid,
        customer,
        nonce,
      });
      const opId =
        "billing_manual_" +
        createHash("sha256").update(signature).digest("hex").slice(0, 40);
      ctx.track("operational_operations/" + opId, undefined, {
        field: "actor.uid",
        value: ctx.users.financeiro.uid,
      });

      await ctx.create("billing_config/" + customerBillingConfigId(customer), {
        customer_code: customer,
        operational_policy: {
          sources: PRICE_SOURCES,
          max_supply_weight_kg: 80,
        },
      });
      for (const rate of RATES) {
        await ctx.create(
          "billing_price_list/" + ctx.marker + "-fech-preco-" + rate.id,
          {
            ...rate,
            customer_code: customer,
            ordem: rate.id,
            ativo: true,
          },
        );
      }
      for (const destination of destinations) {
        const requestId =
          ctx.marker + "-fech-sol-" + destination.state.toLowerCase();
        const source = {
          customer_code: customer,
          stock_id: destination.stock,
          created_at: PERIOD + "-14T15:00:00Z",
          destination_state: destination.state,
          order_purpose: "store_replenishment",
        };
        await ctx.create("customer_requests/" + requestId, {
          ...source,
          type: "retirada",
          status: "approved",
        });
        await ctx.create("orders/" + destination.id, {
          ...source,
          customer_request_id: requestId,
          order_number: destination.id,
          status: "EXPEDIDO",
        });
        await ctx.create("packages/" + destination.id, {
          customer_code: customer,
          stock_id: destination.stock,
          order_id: destination.id,
          weight_kg: 6,
        });
      }
    },
    "admin",
  );

  const beforeSlug = "previa-por-pedido-e-estoque";
  const saveSlug = "salvar-65-pallets-dos-quais-12-de-moveis";
  const publishSlug = "publicar-fechamento-wms-sem-notificacao";
  if (!prepare) {
    for (const label of [beforeSlug, saveSlug, publishSlug])
      ctx.skip(label, "subconta-indisponivel", "admin");
    return;
  }
  let original;
  const previewOk = await ctx.step(
    beforeSlug,
    async () => {
      original = await call("financeiro", "getBillingPreview");
      assert.equal(original.status, "aberto");
      checkPreview(original, destinations, 0);
    },
    "financeiro",
  );

  let reviewed;
  const internalNote = "Contagem sintética de pallets da auditoria";
  let saved = false;
  if (previewOk) {
    saved = await ctx.step(
      saveSlug,
      async () => {
        const result = await call("financeiro", "saveBillingManual", {
          expected_review_version: original.review_version,
          idempotency_key: nonce,
          review_items: [
            {
              price_list_id: 1,
              override_qty: 65,
              furniture_pallet_qty: 12,
              internal_note: internalNote,
            },
          ],
        });
        reviewed = await call("admin", "getBillingPreview");
        assert.equal(reviewed.review_version, result.review_version);
        assert.notEqual(reviewed.review_version, original.review_version);
        checkPreview(reviewed, destinations, 65);
      },
      "financeiro",
    );
  } else ctx.skip(saveSlug, "previa-indisponivel", "financeiro");

  if (!saved) {
    ctx.skip(publishSlug, "revisao-indisponivel", "admin");
    return;
  }
  await ctx.step(
    publishSlug,
    async () => {
      await privateBillingAccount(ctx, customer);
      assert.equal(reviewed.emission.can_emit, true);
      // A callable de armazenagem apenas congela a prévia e publica a projeção
      // client_invoices do subcliente; ela declara explicitamente email.sent=false.
      const emitted = await call("admin", "emitBillingInvoice", {
        expected_review_version: reviewed.review_version,
      });
      assert.equal(emitted.email.sent, false);
      assert.equal(emitted.invoice.total_cents, 77900);
      const document = await ctx.db.doc("client_invoices/" + periodId).get();
      assert.equal(document.get("customer_code"), customer);
      assert.equal(document.get("status"), "emitido");
      assert.equal(document.get("total_cents"), 77900);
      assert.deepEqual(document.get("groups"), reviewed.grupos);
      assert.deepEqual(document.get("lines"), lines(reviewed));
      const published = JSON.stringify(document.data());
      assert.ok(!published.includes(internalNote));
      for (const order of destinations)
        assert.ok(!published.includes(order.id));
      const frozen = await call("admin", "getBillingPreview");
      assert.equal(frozen.status, "emitido");
      assert.deepEqual(frozen.grupos, reviewed.grupos);
      for (const name of ["faturas", "client_faturas"]) {
        const fiscal = await ctx.db
          .collection(name)
          .where("customer_code", "==", customer)
          .limit(1)
          .get();
        assert.ok(fiscal.empty);
      }
    },
    "admin",
  );
}

module.exports = { run };
