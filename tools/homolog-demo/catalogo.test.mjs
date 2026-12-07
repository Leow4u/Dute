import assert from "node:assert/strict";
import test from "node:test";

import { lpuItemId } from "../../functions/comercial/lib/domain/catalogo.js";
import { SAVE_CONTRACT_PRICE_TABLE_INPUT } from "../../functions/comercial/lib/domain/contract-price-tables.js";
import { cnpjDaEntrada } from "../../functions/comercial/lib/domain/customer-identity.js";
import { precificarLinhas } from "../../functions/comercial/lib/domain/orcamento.js";
import { SaveQuoteInput } from "../../functions/comercial/lib/domain/quotes.js";
import {
  priceTableId,
  tabelaVigente,
} from "../../functions/comercial/lib/domain/tabelas.js";
import { CONTRATO_DEMO_IRIS_ID, entradaDaTabelaIris } from "./catalogo.mjs";
import { entries } from "./manifesto.mjs";

test("o CNPJ fictício de IRIS atende ao cadastro comercial e ao formato lido pelo Financeiro", () => {
  const { data } = entries.find(
    (entry) => entry.path === "customers/DEMO-IRIS",
  );
  assert.equal(data.customer_code, "DEMO-IRIS");
  assert.equal(cnpjDaEntrada(data.document), "11222333000181");
  assert.equal(data.document.replace(/\D/g, ""), "11222333000181");
});

test("um orçamento de IRIS seleciona a tabela ativa e precifica os quatro itens de catálogo", () => {
  const cliente = "DEMO-IRIS";
  const tabelas = entries
    .filter((entry) => entry.path.startsWith("price_tables/"))
    .map((entry) => entry.data);
  const catalogo = new Map(
    entries
      .filter((entry) => entry.path.startsWith("lpu_items/"))
      .map(({ path, data }) => [path.split("/")[1], data]),
  );
  const consulta = {
    customer_code: cliente,
    contract_id: CONTRATO_DEMO_IRIS_ID,
    variante: "Comercial",
    data: "2026-12-04",
  };
  assert.equal(
    tabelaVigente(tabelas, { ...consulta, contract_id: null }),
    null,
  );
  const selecao = tabelaVigente(tabelas, consulta);
  assert.equal(selecao.origem, "cliente");
  const { tabela } = selecao;
  assert.equal(tabela.status, "ativa");
  assert.equal(tabela.id, priceTableId(consulta, tabela.vigente_de));
  assert.equal(
    tabelaVigente(tabelas, { ...consulta, customer_code: "DEMO-NEVOA" }),
    null,
  );
  const ids = Object.keys(tabela.precos);
  assert.equal(ids.length, 4);
  for (const id of ids) {
    const item = catalogo.get(id);
    assert.equal(id, lpuItemId(item));
    assert.ok(item.ativo && item.orcavel);
    assert.equal(item.origem_tabela_id, tabela.id);
    assert.match(item.item, /^DEMO-/);
  }
  const pedido = SaveQuoteInput.parse({
    action: "create",
    request_id: "DEMO-teste-catalogo",
    customer_code: cliente,
    linhas: ids.map((lpu_item_id) => ({
      lpu_item_id,
      origem: "tabela",
      quantidade: "2",
    })),
  });
  const orcamento = precificarLinhas(pedido.linhas, {
    tabela,
    itens: catalogo,
    novoId: (index) => `DEMO-LINHA-${index}`,
  });
  const entrada = SAVE_CONTRACT_PRICE_TABLE_INPUT.parse(entradaDaTabelaIris);
  assert.equal(entrada.contrato_id, CONTRATO_DEMO_IRIS_ID);
  assert.equal(tabela.contract_id, entrada.contrato_id);
  assert.equal(orcamento.total_cents, 95250);
  assert.ok(
    orcamento.linhas.every(
      (linha) => linha.origem === "tabela" && linha.codigo.startsWith("DEMO-"),
    ),
  );
});
