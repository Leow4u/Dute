"use strict";

const assert = require("node:assert/strict");
const { spec } = require("../homolog-estoque-local/fixture.cjs");

const read = async (ctx, path) => {
  const snap = await ctx.db.doc(path).get();
  assert.ok(snap.exists);
  const row = snap.data();
  assert.equal(row.customer_code, ctx.customerCode);
  return row;
};
const key = (ctx, action) => "audit-co-" + ctx.runId + "-" + action;
const denied = (task) =>
  assert.rejects(task, (error) => error?.code === "permission-denied");

function prepareCleanup(ctx) {
  for (const collection of [
    "demands",
    "quotes",
    "service_orders",
    "events",
    "client_notifications",
    "order_freight_finance",
    "order_freight_operations",
  ])
    ctx.trackQuery(collection, "customer_code", ctx.customerCode);
  for (const role of ["owner", "comercial", "staff", "wms"]) {
    for (const collection of ["comercial_operations", "operacao_operations"])
      ctx.trackQuery(collection, "actor.uid", ctx.users[role].uid);
  }
  // Uma resposta perdida ainda pode ter criado uma demanda e seu contador local.
  ctx.cleanup(async () => {
    const created = await ctx.db
      .collection("demands")
      .where("customer_code", "==", ctx.customerCode)
      .get();
    for (const d of created.docs) {
      const ours =
        d.get("ref_cliente") === ctx.runId ||
        [key(ctx, "pedido-store"), key(ctx, "pedido-institucional")].includes(
          d.get("pedido_wms.order_id"),
        );
      if (!ours) continue;
      // O rastreador confere o pai antes de remover o contador individual desta OS.
      ctx.track(d.ref.path);
      ctx.trackQuery("service_order_counters", "demanda", d.id);
      ctx.trackQuery(
        "quotes/" + d.id + "/revisoes",
        "customer_code",
        ctx.customerCode,
      );
    }
  });
}

async function documentStage(stage, work) {
  try {
    return await work();
  } catch (error) {
    error.auditStage ??= stage;
    throw error;
  }
}

async function captureItem(ctx, role, route, label, slug) {
  const page = await ctx.page(role);
  const url = new URL(route, ctx.baseURL);
  const quote = url.pathname === "/comercial/orcamento/documento";
  const paper = page.locator("article.print-area");
  const printer = page.getByRole("button", {
    name: quote ? "Imprimir / Salvar PDF" : "Imprimir",
    exact: true,
  });
  const view = printer.locator("../..");
  const retry = view
    .getByRole("button", { name: "Tentar de novo", exact: true })
    .first();
  const current = () => {
    const location = new URL(page.url());
    return (
      location.origin === url.origin &&
      location.pathname === url.pathname &&
      location.searchParams.get("numero") === url.searchParams.get("numero") &&
      (!quote || location.searchParams.get("rv") === url.searchParams.get("rv"))
    );
  };
  await documentStage("documento-rota", async () => {
    const response = await page.goto(url.href, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    assert.ok(response && response.ok());
  });
  const absent = view.getByText(
    quote ? "Orçamento não encontrado" : /OS não encontrada/,
    { exact: true },
  );
  const readError = view.getByText(
    quote
      ? "Não foi possível carregar o orçamento."
      : "Não foi possível carregar a OS.",
    { exact: true },
  );
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await paper.waitFor({ state: "visible", timeout: 30000 });
      break;
    } catch (error) {
      if (!current()) {
        error.auditStage = "documento-redirecionado";
        throw error;
      }
      if (await absent.isVisible()) {
        error.auditStage = "documento-nao-encontrado";
        throw error;
      }
      if (!attempt && (await retry.isVisible()) && (await retry.isEnabled())) {
        await documentStage("documento-leitura", () => retry.click());
        continue;
      }
      error.auditStage =
        (await readError.isVisible()) || (await printer.isVisible())
          ? "documento-leitura"
          : "documento-renderizacao";
      throw error;
    }
  }
  await documentStage("documento-redirecionado", async () =>
    assert.ok(current()),
  );
  const item = paper
    .locator("tbody tr")
    .filter({ has: page.getByRole("cell", { name: label, exact: true }) });
  await documentStage("documento-item", async () => {
    await item.waitFor({ state: "visible", timeout: 10000 });
    assert.equal(await item.count(), 1);
  });
  await documentStage("documento-preco", async () => {
    if (quote) assert.match(await item.innerText(), /17,25/);
    else assert.doesNotMatch(await paper.innerText(), /R\$\s*\d/);
  });
  await documentStage("documento-captura", () => ctx.capture(page, slug, item));
}

function checkOrderScope(order, numero, rv) {
  assert.equal(order.demanda, numero);
  assert.equal(order.escopo_rv, rv);
  assert.equal(order.itens.length, 1);
  assert.equal(order.itens[0].planejado, "1");
  for (const field of [
    "preco",
    "preco_unitario",
    "preco_unitario_cents",
    "total_cents",
    "valor_unitario",
  ])
    assert.ok(!(field in order.itens[0]));
}

async function quoteJourney(ctx, contactId) {
  const label = "Transporte de ensaio " + ctx.runId;
  const input = {
    action: "create",
    request_id: key(ctx, "orcamento"),
    customer_code: ctx.customerCode,
    contato_id: contactId,
    titulo: label,
    ref_cliente: ctx.runId,
    canal: "telefone",
    tipo: "planejada",
    linhas: [
      {
        origem: "avulso",
        item: label,
        descricao: label,
        servico: "transporte",
        unidade: "viagem",
        quantidade: "1",
        preco: "17.25",
        motivo: "Percurso sintético da auditoria",
      },
    ],
  };
  await ctx.step(
    "cliente-sem-acesso-a-criar-orcamento",
    () => denied(ctx.call("store", "saveQuote", input)),
    "store",
  );
  let numero, osNumero;
  if (
    !(await ctx.step(
      "orcamento-avulso-criado-comercial",
      async () => {
        const created = await ctx.call("comercial", "saveQuote", input);
        numero = created.numero;
        assert.match(numero, /^\d{5,8}$/);
        const row = await read(ctx, "quotes/" + numero);
        assert.equal(row.status, "rascunho");
        assert.equal(row.total_cents, 1725);
        assert.equal(
          (await ctx.call("comercial", "saveQuote", input)).numero,
          numero,
        );
      },
      "comercial",
    ))
  )
    return;

  async function change(role, action, status) {
    const quote = await read(ctx, "quotes/" + numero);
    const changed = await ctx.call(role, "advanceQuote", {
      numero,
      action,
      request_id: key(ctx, action),
      expected_status: quote.status,
      expected_edicao: quote.edicao,
    });
    assert.equal(changed.status, status);
  }
  if (
    !(await ctx.step(
      "comercial-encaminha-para-aprovacao",
      () => change("comercial", "submit", "para_aprovar"),
      "comercial",
    ))
  )
    return;
  await ctx.step(
    "comercial-nao-aprova-o-proprio-orcamento",
    async () => {
      const quote = await read(ctx, "quotes/" + numero);
      await denied(
        ctx.call("comercial", "advanceQuote", {
          numero,
          action: "approve",
          request_id: key(ctx, "aprovar-negado"),
          expected_status: quote.status,
          expected_edicao: quote.edicao,
        }),
      );
      assert.equal(
        (await read(ctx, "quotes/" + numero)).status,
        "para_aprovar",
      );
    },
    "comercial",
  );
  if (
    !(await ctx.step(
      "responsavel-aprova-orcamento",
      () => change("owner", "approve", "aprovado"),
      "owner",
    ))
  )
    return;
  if (
    !(await ctx.step(
      "registrar-envio-e-congelar-revisao-sintetica",
      async () => {
        // A ação registra o envio documental. Sem endereço, telefone ou canal externo associado ao contato.
        await change("comercial", "send", "enviado");
        const frozen = await read(ctx, "quotes/" + numero + "/revisoes/0");
        assert.equal(frozen.total_cents, 1725);
      },
      "comercial",
    ))
  )
    return;
  await ctx.step(
    "documento-da-proposta-contem-servico-sintetico",
    () =>
      captureItem(
        ctx,
        "comercial",
        "/comercial/orcamento/documento?numero=" + numero + "&rv=0",
        label,
        "orcamento-revisao-sintetica",
      ),
    "comercial",
  );
  if (
    !(await ctx.step(
      "aceite-registrado-libera-planejamento",
      async () => {
        const demanda = await read(ctx, "demands/" + numero);
        await ctx.call("comercial", "advanceDemand", {
          action: "close",
          numero,
          request_id: key(ctx, "aceite"),
          expected_etapa: demanda.etapa,
          expected_rv: 0,
          contato_id: contactId,
        });
        assert.equal(
          (await read(ctx, "demands/" + numero)).etapa,
          "para_planejar",
        );
      },
      "comercial",
    ))
  )
    return;
  const plan = {
    action: "create",
    demanda: numero,
    idempotency_key: key(ctx, "os-comercial"),
  };
  await ctx.step(
    "colaborador-de-campo-nao-abre-os",
    () => denied(ctx.call("operacao", "saveServiceOrder", plan)),
    "operacao",
  );
  if (
    !(await ctx.step(
      "os-planejada-da-revisao-comercial-sem-precos",
      async () => {
        const created = await ctx.call("staff", "saveServiceOrder", plan);
        osNumero = created.numero;
        const order = await read(ctx, "service_orders/" + osNumero);
        checkOrderScope(order, numero, 0);
        assert.equal(order.itens[0].item, label);
        assert.equal(
          (await ctx.call("staff", "saveServiceOrder", plan)).numero,
          osNumero,
        );
        ctx.auditQuote = { numero, osNumero, customerCode: ctx.customerCode };
      },
      "staff",
    ))
  )
    return;
  await ctx.step(
    "folha-de-os-exibe-servico-aceito",
    () =>
      captureItem(
        ctx,
        "staff",
        "/operacao/os/impressao?numero=" + osNumero,
        label,
        "os-comercial-sintetica",
      ),
    "staff",
  );
}

async function freightJourney(ctx, stock, item, uf, branch) {
  const id = key(ctx, "pedido-" + branch);
  const num = "DEMO-" + ctx.runId + "-" + uf;
  const data = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const delivery = {
    order_id: id,
    idempotency_key: key(ctx, "entrega-" + branch),
    entrega: {
      modo: "dutelog",
      destino: "Destino de ensaio " + ctx.runId + " " + uf,
      data,
      hora: "15:00",
      contato: null,
      montagem: false,
      retorno: null,
    },
  };
  if (
    !(await ctx.step("pedido-sintetico-de-partida-" + branch, async () => {
      await ctx.create("customer_requests/" + id, {
        id, customer_code: ctx.customerCode, stock_id: stock, order_id: id,
        request_type: "order", order_purpose: "store_replenishment", destination_state: uf,
        created_at: new Date(), status: "approved",
      });
      await ctx.create("orders/" + id, {
        id,
        customer_request_id: id,
        order_number: num,
        customer_code: ctx.customerCode,
        stock_id: stock,
        status: "EM_EXPEDICAO",
        order_purpose: "store_replenishment",
        destination_state: uf,
        item_count: 1,
        items: [{ sku_code: item.sku, quantity: 1, stock_id: stock }],
        created_at: new Date(),
      });
    }))
  )
    return null;
  await ctx.step(
    "cliente-nao-define-entrega-" + branch,
    () => denied(ctx.call(branch, "setOrderDelivery", delivery)),
    branch,
  );
  if (
    !(await ctx.step(
      "wms-define-destino-da-entrega-" + branch,
      async () => {
        await ctx.call("wms", "setOrderDelivery", delivery);
        const pedido = await read(ctx, "orders/" + id);
        assert.equal(pedido.entrega.modo, "dutelog");
        assert.equal(pedido.entrega.destino, delivery.entrega.destino);
      },
      "wms",
    ))
  )
    return null;

  await ctx.step("frete-rastreio-idempotente-" + branch, async () => {
    const original = await ctx.call("wms","getOrderFreight",{order_id:id});
    assert.equal(original.finance,null);
    assert.equal(original.freight.stock_id,stock);
    const edit={order_id:id,expected_version:original.freight.version,idempotency_key:key(ctx,"rastreio-"+branch),
      operation:{mode:"dutelog",carrier:"Transporte de ensaio",tracking_code:key(ctx,"tracking-"+branch)}};
    const first=await ctx.call("wms","saveOrderFreight",edit);
    const replay=await ctx.call("wms","saveOrderFreight",edit);
    assert.equal(first.freight.version,original.freight.version+1);
    assert.deepEqual(first,replay);
    assert.equal(first.freight.tracking_code,edit.operation.tracking_code);
    await denied(ctx.call(branch,"getOrderFreight",{order_id:id}));
  },"wms");
  await ctx.step("frete-revisao-restrita-por-pedido-" + branch,async()=>{
    const original=await ctx.call("financeiro","getOrderFreight",{order_id:id});
    const covered=original.finance.covered_by_wms;
    const edit={order_id:id,expected_version:original.freight.version,idempotency_key:key(ctx,"custo-"+branch),
      finance:{quoted_cost_cents:723,actual_cost_cents:678,customer_charge_cents:covered?0:983,billing_basis:covered?"wms_supply":"separate"}};
    await denied(ctx.call("wms","saveOrderFreight",edit));
    const first=await ctx.call("financeiro","saveOrderFreight",edit);
    const reviewed=await ctx.call("financeiro","saveOrderFreight",{order_id:id,expected_version:first.freight.version,idempotency_key:key(ctx,"revisao-"+branch),review:"approve"});
    assert.equal(reviewed.finance.review_status,"approved");
    assert.equal(reviewed.finance.actual_cost_cents,edit.finance.actual_cost_cents);
    assert.equal((await ctx.call("wms","getOrderFreight",{order_id:id})).finance,null);
    const order=await read(ctx,"orders/"+id);
    assert.ok(!JSON.stringify(order).includes("actual_cost_cents"));
    assert.ok(!JSON.stringify(order).includes("customer_charge_cents"));
  },"financeiro");

  const open = { order_id: id, idempotency_key: key(ctx, "frete-" + branch) };
  await ctx.step(
    "campo-sem-permissao-de-abrir-frete-" + branch,
    () => denied(ctx.call("operacao", "openStorageDemand", open)),
    "operacao",
  );
  let osNumero, demandNumero;
  if (
    !(await ctx.step(
      "frete-do-pedido-rastreado-ate-os-" + branch,
      async () => {
        const result = await ctx.call("wms", "openStorageDemand", open);
        demandNumero = result.numero;
        assert.equal(result.os_numeros.length, 1);
        osNumero = result.os_numeros[0];
        const [original, demand, os] = await Promise.all([
          read(ctx, "orders/" + id),
          read(ctx, "demands/" + demandNumero),
          read(ctx, "service_orders/" + osNumero),
        ]);
        assert.equal(demand.entrada, "direta");
        assert.equal(demand.canal, "wms");
        assert.equal(demand.pedido_wms.order_id, id);
        assert.equal(demand.pedido_wms.order_number, num);
        assert.equal(original.stock_id, stock);
        assert.equal(original.destination_state, uf);
        assert.equal(original.entrega.demanda, demandNumero);
        assert.deepEqual(original.entrega.os_numeros, [osNumero]);
        checkOrderScope(os, demandNumero, null);
        assert.deepEqual(os.servicos, ["transporte"]);
        assert.equal(os.locais.destino.complemento, delivery.entrega.destino);
        if (os.stock_id != null) assert.equal(os.stock_id, stock);
        if (demand.stock_id != null) assert.equal(demand.stock_id, stock);
      },
      "wms",
    ))
  )
    return null;
  await ctx.step(
    "repetir-a-abertura-preserva-a-os-" + branch,
    async () => {
      const replay = await ctx.call("wms", "openStorageDemand", open);
      assert.equal(replay.numero, demandNumero);
      assert.deepEqual(replay.os_numeros, [osNumero]);
      const links = await ctx.db
        .collection("demands")
        .where("pedido_wms.order_id", "==", id)
        .get();
      assert.deepEqual(
        links.docs.map((d) => d.id),
        [demandNumero],
      );
    },
    "wms",
  );
  await ctx.step(
    "folha-de-transporte-identifica-pedido-" + branch,
    () =>
      captureItem(
        ctx,
        "staff",
        "/operacao/os/impressao?numero=" + osNumero,
        "Transporte do pedido " + num,
        "frete-os-" + branch,
      ),
    "staff",
  );
  return { demandNumero, osNumero, requestId: id };
}

async function conferirFretesNoPortal(ctx, store, institucional) {
  for (const [role, stock, own, other] of [
    ["store", ctx.storeId, store, institucional],
    ["institucional", ctx.institutionalId, institucional, store],
  ]) {
    const call = (input) => ctx.call(role, "readPortalStockData", {customer_code: ctx.customerCode, ...input});
    await ctx.step("consulta-do-frete-e-os-do-estoque-" + role, async () => {
      const [list, detail, order] = await Promise.all([
        call({view:"services"}),call({view:"service", numero:own.osNumero}),call({view:"freight", stock_id:stock, request_id:own.requestId}),
      ]);
      assert.ok(list.services.some(s=>s.numero===own.osNumero));
      assert.ok(!list.services.some(s=>s.numero===other.osNumero));
      assert.equal(detail.services[0].numero,own.osNumero);
      assert.ok(order.freight);
      for(const field of Object.keys(order.freight)) assert.ok(["mode","carrier","tracking_code","status","customer_charge_cents"].includes(field));
      await denied(call({view:"service", numero:other.osNumero}));
      await denied(call({view:"freight", stock_id:stock, request_id:other.requestId}));
    }, role);
  }
}

async function customerFreightRates(ctx) {
  const scope = {customer_code:ctx.customerCode};
  const base = "freight_rate_books/" + ctx.customerCode;
  const id = key(ctx,"fracionado");
  const table = {
    id:"fracionado-mg", name:"Entrega fracionada de ensaio", purpose:"online", stock_id:ctx.storeId,
    destination_state:"MG",postal_from:"30000000",postal_to:"34999999",valid_from:"2020-01-01",valid_until:null,
    basis:"weight_kg",bands:[{up_to:5,flat_cents:800,unit_cents:150},{up_to:null,flat_cents:1520,unit_cents:0}],
  };
  ctx.track(base);
  ctx.track(base+"/versions/1");
  await ctx.step("cliente-sem-acesso-a-tabela-comercial",()=>denied(ctx.call("store","listFreightRates",scope)),"store");
  if (!await ctx.step("comercial-cadastra-tabela-de-frete",async()=>{
    const before = await ctx.call("comercial","listFreightRates",scope);
    assert.equal(before.version,0);
    assert.ok(before.stocks.some(s => s.stock_id === ctx.storeId));
    assert.ok(before.stocks.some(s => s.stock_id === ctx.institutionalId));
    const saved=await ctx.call("comercial","saveFreightRates",{...scope,expected_version:0,rates:[table]});
    assert.equal(saved.version,1); assert.deepEqual(saved.rates,[table]);
    const retry=await ctx.call("comercial","saveFreightRates",{...scope,expected_version:0,rates:[table]});
    assert.equal(retry.version,1);
    await assert.rejects(ctx.call("comercial","saveFreightRates",{...scope,expected_version:0,rates:[]}),e => e.code==="aborted");
  },"comercial")) return;
  await ctx.step("financeiro-apura-fracionado-por-peso-do-pedido",async()=>{
    await ctx.create("orders/"+id,{...scope,stock_id:ctx.storeId, order_number:id, channel:"Venda online", status:"EM_EXPEDICAO",
      destination_state:"MG", destination_cep:"30123-456",created_at:new Date(),package_count:2});
    for (const [i,kg] of [2,2.5].entries()) await ctx.create("packages/"+id+"-"+i,{...scope,order_id:id,stock_id:ctx.storeId,weight_kg:kg});
    const result=await ctx.call("financeiro","getOrderFreight",{order_id:id});
    assert.equal(result.finance.quote.status,"calculated");
    assert.equal(result.finance.quote.amount_cents,1475);
    assert.equal(result.finance.quote.quantity,4.5);
    const operational=await ctx.call("wms","getOrderFreight",{order_id:id});
    assert.equal(operational.finance,null);
  },"financeiro");
}

async function run(ctx) {
  const expected = spec(ctx.runId);
  assert.equal(ctx.marker, expected.marker);
  assert.equal(ctx.customerCode, expected.customerCode);
  assert.notEqual(ctx.customerCode, ctx.otherCustomerCode);
  assert.equal(ctx.storeId, expected.stockId);
  assert.equal(ctx.institutionalId, expected.institutionalId);
  prepareCleanup(ctx);
  const contactId = key(ctx, "contato");
  if (
    !(await ctx.step(
      "cliente-de-ensaio-sem-destinatarios-externos",
      async () => {
        const existing = await ctx.db
          .collection("customer_contacts")
          .where("customer_code", "==", ctx.customerCode)
          .get();
        assert.ok(existing.docs.every((d) => !d.get("email")));
        await ctx.create("customer_contacts/" + contactId, {
          id: contactId,
          customer_code: ctx.customerCode,
          nome: "Contato sintético de ensaio",
          ativo: true,
          email: null,
          telefone: null,
          avisos: [],
        });
      },
    ))
  )
    return;
  await customerFreightRates(ctx);
  await quoteJourney(ctx, contactId);
  const store = await freightJourney(ctx, ctx.storeId, ctx.item, "SP", "store");
  const institutional = await freightJourney(
    ctx,
    ctx.institutionalId,
    ctx.institutionalItem,
    "RJ",
    "institucional",
  );
  if (store && institutional) await conferirFretesNoPortal(ctx, store, institutional);
  if (store && institutional)
    await ctx.step("uma-demanda-e-os-distintas-para-cada-estoque", async () => {
      assert.notEqual(store.demandNumero, institutional.demandNumero);
      assert.notEqual(store.osNumero, institutional.osNumero);
    });
}

module.exports = { run };
