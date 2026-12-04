import assert from "node:assert/strict";
import test from "node:test";

import { armazenagemEventos } from "./armazenagem-eventos.mjs";
import { comercialFinanceiro } from "./comercial-financeiro.mjs";
import { operacaoRh } from "./operacao-rh.mjs";

const fixtures = [...operacaoRh, ...comercialFinanceiro, ...armazenagemEventos];
const documents = new Map(fixtures.map(({ path, data }) => [path, data]));

function collection(name) {
  const rows = fixtures.filter(({ path }) => path.split("/").at(-2) === name);
  assert.ok(rows.length, `Faltam dados de demonstração em ${name}`);
  return rows.map(({ data }) => data);
}

function document(path) {
  assert.ok(documents.has(path), `Referência fora do manifesto: ${path}`);
  return documents.get(path);
}

test("o manifesto tem caminhos únicos e só inclui coleções de dados da demonstração", () => {
  const collections = new Set([
    "customers",
    "client_profiles",
    "client_access",
    "warehouse_positions",
    "products",
    "skus",
    "stock_balances",
    "client_inventory",
    "client_events",
    "client_event_editions",
    "client_event_prices",
    "demands",
    "quotes",
    "faturas",
    "service_orders",
    "vehicles",
    "collaborators",
  ]);
  assert.equal(documents.size, fixtures.length);
  // A primeira demanda do contador é 10001; a demo não eleva o seu piso.
  for (const { numero } of collection("demands")) {
    assert.match(numero, /^0\d{4}$/);
  }
  for (const { database, path } of fixtures) {
    assert.equal(database, "(default)");
    const parts = path.split("/");
    assert.ok(collections.has(parts[0]), path);
    if (parts.length !== 2) {
      assert.match(path, /^quotes\/\d{5,8}\/revisoes\/\d+$/);
      document(`quotes/${parts[1]}`);
    }
  }
});

test("as OS em etapas distintas usam a demanda, os veículos e a equipe de demonstração", () => {
  const orders = collection("service_orders");
  assert.ok(new Set(orders.map(({ status }) => status)).size > 1);
  assert.ok(
    orders.some(({ equipe, veiculos }) => equipe.length && veiculos.length),
  );
  for (const os of orders) {
    const demand = document(`demands/${os.demanda}`);
    assert.ok(demand.os_numeros.includes(os.numero));
    assert.equal(os.customer_code, demand.customer_code);
    for (const { colaborador_id, nome } of os.equipe) {
      assert.match(nome, /^DEMO/);
      assert.equal(document(`collaborators/${colaborador_id}`).nome, nome);
    }
    for (const { veiculo_id, placa } of os.veiculos) {
      assert.equal(document(`vehicles/${veiculo_id}`).placa, placa);
    }
  }
});

test("os prospects e as oportunidades comerciais têm propostas e clientes fictícios", () => {
  assert.ok(collection("customers").some(({ stage }) => stage === "prospect"));
  const proposals = collection("quotes").filter(
    ({ tipo_rv }) => tipo_rv === "proposta",
  );
  assert.ok(proposals.length);
  for (const proposal of proposals) {
    const demand = document(`demands/${proposal.numero}`);
    assert.equal(proposal.customer_code, demand.customer_code);
    assert.match(document(`customers/${demand.customer_code}`).name, /^DEMO/);
    assert.match(demand.titulo, /^DEMO/);
    assert.ok(proposal.total_cents > 0);
  }
});

test("os títulos DEMO correspondem às revisões faturadas das demandas", () => {
  for (const title of collection("faturas")) {
    assert.equal(title.nf.serie, "DEMO");
    assert.match(title.observacao, /^DEMO/);
    assert.ok(title.demandas.length);
    for (const line of title.demandas) {
      const demand = document(`demands/${line.numero}`);
      assert.equal(demand.faturamento.fatura_id, title.id);
      assert.equal(title.customer_code, demand.customer_code);
      const revision = document(`quotes/${line.numero}/revisoes/${line.rv}`);
      assert.equal(revision.total_cents, line.valor_cents);
    }
  }
});

test("os itens das edições em rascunho existem no estoque disponível do próprio cliente", () => {
  const balances = collection("client_inventory");
  for (const edition of collection("client_event_editions")) {
    const event = document(`client_events/${edition.event_id}`);
    assert.equal(edition.status, "rascunho");
    assert.equal(event.customer_code, edition.customer_code);
    assert.match(event.name, /^DEMO/);
    assert.ok(edition.itens.length);
    for (const item of edition.itens) {
      const balance = balances.find(
        (row) =>
          row.customer_code === edition.customer_code &&
          row.sku_code === item.sku_code,
      );
      assert.ok(balance && balance.qty_available >= item.quantity);
      assert.equal(balance.qty_reserved, 0);
      assert.equal(
        document(`skus/${item.sku_code}`).produto,
        item.product_name,
      );
    }
  }
});
