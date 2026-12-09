import assert from "node:assert/strict";
import test from "node:test";

import {
  armazenagemNaFatura,
  periodoLido,
  problemaDoPeriodoNaFatura,
} from "../../functions/financeiro/lib/domain/armazenagem.js";
import {
  demandaLida,
  problemaParaFaturar,
  valorDaRv,
} from "../../functions/financeiro/lib/domain/fatura.js";
import { entries as fixtures } from "./manifesto.mjs";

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
    "contracts",
    "lpu_items",
    "price_tables",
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
    "billing_periods",
    "client_faturas",
    "client_invoices",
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
      assert.match(nome, /^DEMO-/);
      assert.equal(document(`collaborators/${colaborador_id}`).nome, nome);
    }
    for (const { veiculo_id, placa } of os.veiculos) {
      assert.equal(document(`vehicles/${veiculo_id}`).placa, placa);
    }
  }
});

test("DEMO-IRIS tem um contrato e a tabela aponta para ele", () => {
  const contrato = document("contracts/ct_demo_iris");
  assert.equal(contrato.customer_code, "DEMO-IRIS");
  assert.match(contrato.nome, /^DEMO-/);
  const tabelas = collection("price_tables");
  assert.equal(tabelas.length, 1);
  assert.equal(tabelas[0].contract_id, contrato.id);
  assert.equal(tabelas[0].customer_code, "DEMO-IRIS");
  assert.deepEqual(contrato.renovacao, {
    tipo: "automatica",
    aviso_dias: 60,
    oposicao_ate_dias: 30,
  });
  assert.deepEqual(contrato.reajuste, {
    tipo: "indice",
    indice: "IPCA",
    data_base: "12-01",
  });
  assert.deepEqual(contrato.pagamento, {
    tipo: "dias_apos_nf",
    faixas: [],
    dias: 30,
    texto: null,
  });
});

test("cadastros, módulos e demandas do cliente atendem aos cenários da homologação", () => {
  const cliente = "DEMO-IRIS";
  const access = document(`client_access/${cliente}`);
  for (const module of ["operacao", "financeiro"]) {
    assert.ok(access.modules.includes(module));
  }
  const people = collection("collaborators");
  assert.equal(people.length, 3);
  for (const papel of ["motorista", "ajudante", "montador"]) {
    assert.ok(
      people.some(({ papeis }) => papeis.includes(papel)),
      papel,
    );
  }
  assert.ok(people.every(({ nome }) => nome.startsWith("DEMO-")));
  const vehicles = collection("vehicles");
  assert.equal(vehicles.length, 2);
  assert.ok(vehicles.every(({ modelo }) => modelo.startsWith("DEMO-")));
  const demands = collection("demands");
  assert.equal(demands.length, 3);
  assert.ok(demands.every(({ customer_code }) => customer_code === cliente));
  assert.equal(new Set(demands.map(({ etapa }) => etapa)).size, 3);
  assert.ok(demands.some(({ etapa }) => etapa === "para_planejar"));
  const billable = demands.find(({ etapa }) => etapa === "a_faturar");
  assert.ok(billable);
  const model = demandaLida(billable.numero, billable);
  assert.equal(problemaParaFaturar(model), null);
  const revision = document(`quotes/${model.numero}/revisoes/${model.rv}`);
  assert.ok(valorDaRv(model, revision) > 0);
  assert.ok(
    demands.some(({ os_numeros }) =>
      os_numeros.some(
        (numero) => document(`service_orders/${numero}`).status === "agendada",
      ),
    ),
  );
});

test("os prospects e as oportunidades comerciais têm propostas e clientes fictícios", () => {
  assert.ok(collection("customers").some(({ stage }) => stage === "prospect"));
  const proposals = collection("revisoes").filter(
    ({ tipo_rv }) => tipo_rv === "proposta",
  );
  assert.equal(proposals.length, 2);
  for (const proposal of proposals) {
    assert.equal(proposal.resposta_cliente.tipo, "fechado");
    const demand = document(`demands/${proposal.numero}`);
    assert.equal(proposal.customer_code, demand.customer_code);
    assert.match(document(`customers/${demand.customer_code}`).name, /^DEMO-/);
    assert.match(demand.titulo, /^DEMO-/);
    assert.ok(proposal.total_cents > 0);
  }
});

test("os títulos DEMO faturam apenas as competências emitidas do cliente", () => {
  const titles = collection("faturas");
  assert.equal(titles.length, 2);
  for (const title of titles) {
    assert.equal(title.nf.serie, "DEMO");
    assert.match(title.observacao, /^DEMO-/);
    assert.deepEqual(title.demandas, []);
    assert.ok(title.armazenagem.length > 0);
    let total = 0;
    for (const line of title.armazenagem) {
      const period = document(`billing_periods/${line.periodo_id}`);
      const model = periodoLido(line.periodo_id, period);
      assert.equal(model.customer_code, title.customer_code);
      assert.deepEqual(armazenagemNaFatura(model), line);
      assert.equal(
        problemaDoPeriodoNaFatura(line.periodo_id, period, title.id, "emitido"),
        null,
      );
      total += line.valor_cents;
    }
    assert.equal(title.valor_cents, total);
  }
});

test("os itens das edições em rascunho existem no estoque disponível do próprio cliente", () => {
  const balances = collection("client_inventory");
  for (const edition of collection("client_event_editions")) {
    const event = document(`client_events/${edition.event_id}`);
    assert.equal(edition.status, "rascunho");
    assert.equal(event.customer_code, edition.customer_code);
    assert.match(event.name, /^DEMO-/);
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
