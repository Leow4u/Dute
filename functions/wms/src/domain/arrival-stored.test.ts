import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { cadastroDoAviso, escolherRegistroDoCadastro, itensDaChegadaPorCaixa, lineArrivalStored, type ArrivalLine } from "./arrival-stored.js";

const RECEIPT = { customer_code: "Cliente", status: "received", conference_mode: "per_line", receipt_number: "AVL-0012", invoice_number: "NF-22" };
const LINE: ArrivalLine = { id: "linha-1", customer_code: "Cliente", sku_code: "CLI-1", client_item_code: "POLO", product_name: "Camiseta", size: "M", received_qty: 4, location_id: "RECEBIMENTO", line_number: 1, unit_cost: 90, box_code: "CX-000001" };
const TASK = { customer_code: "Cliente", receipt_id: "chegada", inbound_item_id: "linha-1", sku_code: "CLI-1", source: "wms_receiving", source_location_id: "RECEBIMENTO", destination_location_id: "A-01", quantity: 4, status: "completed" };

describe("a chegada por linha disponível para o cliente", () => {
  it("entrada direta ou guarda integral produzem o mesmo resumo sem valor, caixa ou posição", () => {
    const expected = { notification_model: "estoque_disponivel", id: "chegada", receipt_id: "chegada", receipt_number: "AVL-0012", invoice_number: "NF-22", items: [{ sku_code: "CLI-1", client_item_code: "POLO", product_name: "Camiseta", size: "M", quantity: 4, received_qty: 4 }] };
    assert.deepEqual(lineArrivalStored("chegada", RECEIPT, [LINE], [TASK]), expected);
    assert.deepEqual(lineArrivalStored("chegada", RECEIPT, [{ ...LINE, location_id: "LOC-A" }], []), expected);
  });

  it("não confunde tarefa encerrada parcialmente com quantidade recebida guardada", () => {
    assert.equal(lineArrivalStored("chegada", RECEIPT, [LINE], [{ ...TASK, quantity: 3 }]), null);
    assert.equal(lineArrivalStored("chegada", RECEIPT, [LINE], [{ ...TASK, quantity: 3 }, { ...TASK, quantity: 1, source: "wms_area_putaway", receipt_id: undefined, inbound_item_id: undefined }]), null);
  });

  it("todas as linhas positivas precisam de cobertura própria, sem somar outro cliente, SKU, linha, origem ou tarefa ainda aberta", () => {
    for (const invalid of [{ customer_code: "Outro" }, { sku_code: "OUTRO" }, { receipt_id: "outra" }, { inbound_item_id: "outra" }, { source_location_id: "EXPEDICAO" }, { destination_location_id: "EXPEDICAO" }, { status: "planned" }, { box_code: "CX-000001" }]) {
      assert.equal(lineArrivalStored("chegada", RECEIPT, [LINE], [{ ...TASK, ...invalid }]), null, JSON.stringify(invalid));
    }
    const second = { ...LINE, id: "linha-2", line_number: 2, received_qty: 2 };
    assert.equal(lineArrivalStored("chegada", RECEIPT, [LINE, second], [TASK]), null);
    assert.equal(lineArrivalStored("chegada", RECEIPT, [LINE, second], [TASK, { ...TASK, inbound_item_id: "linha-2", quantity: 2 }])?.items.length, 2);
  });

  it("falta usa quantidade recebida, zero sai; EXPEDICAO e local vazio não são prateleira", () => {
    const short = { ...LINE, received_qty: 3, expected_qty: 4 };
    assert.equal(lineArrivalStored("chegada", RECEIPT, [short, { ...LINE, id: "zerada", received_qty: 0 }], [{ ...TASK, quantity: 3 }])?.items[0]?.quantity, 3);
    assert.equal(lineArrivalStored("chegada", RECEIPT, [{ ...LINE, received_qty: 0 }], []), null);
    for (const location_id of ["EXPEDICAO", "Expedição", ""]) {
      assert.equal(lineArrivalStored("chegada", RECEIPT, [{ ...LINE, location_id }], []), null);
    }
  });

  it("não anuncia antes da entrada, por caixa ou quando há quantidades inválidas", () => {
    for (const receipt of [{ ...RECEIPT, status: "checking" }, { ...RECEIPT, conference_mode: "per_box" }]) {
      assert.equal(lineArrivalStored("chegada", receipt, [{ ...LINE, location_id: "A-01" }], []), null);
    }
    for (const received_qty of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.equal(lineArrivalStored("chegada", RECEIPT, [{ ...LINE, received_qty, location_id: "A-01" }], []), null);
    }
  });

  it("a guarda por linha e a por caixa levam categoria, cor e a primeira foto https", () => {
    const foto = "https://storage.googleapis.com/demo-dute-operations/product-photos/teste-polo.jpg";
    const linha: ArrivalLine = {
      ...LINE,
      sku_code: "TESTE-000001",
      client_item_code: "TESTE.POLO.M",
      product_name: "TESTE Polo",
      size: "M",
      category: "POLO",
      color: "AZUL",
      photo_urls: ["http://insegura.example/teste.jpg", foto],
      primary_photo_url: "https://storage.googleapis.com/demo-dute-operations/product-photos/teste-outra.jpg",
      location_id: "A-01",
    };
    const esperado = {
      sku_code: "TESTE-000001",
      client_item_code: "TESTE.POLO.M",
      product_name: "TESTE Polo",
      size: "M",
      category: "POLO",
      color: "AZUL",
      photo_url: foto,
      quantity: 4,
      received_qty: 4,
    };
    const pelaLinha = lineArrivalStored("chegada", RECEIPT, [linha], []);
    assert.deepEqual(pelaLinha?.items, [esperado]);
    assert.doesNotMatch(JSON.stringify(pelaLinha), /unit_cost|CX-|location_id|box_code/);

    const pelaCaixa = itensDaChegadaPorCaixa([
      { ...linha, received_qty: 0, line_number: 2 },
      { ...linha, received_qty: 4, line_number: 1, photo_urls: ["javascript:alert(1)", "data:image/png;base64,abc"], primary_photo_url: "http://insegura.example/teste.jpg" },
    ]);
    assert.equal(pelaCaixa.length, 1);
    assert.equal(pelaCaixa[0]?.category, "POLO");
    assert.equal(pelaCaixa[0]?.color, "AZUL");
    assert.equal(pelaCaixa[0]?.size, "M");
    assert.equal(pelaCaixa[0]?.quantity, 4);
    assert.equal(pelaCaixa[0]?.photo_url, undefined);

    const comPrimaria = itensDaChegadaPorCaixa([{ ...linha, photo_urls: ["nota.jpg"], primary_photo_url: foto, received_qty: 2 }]);
    assert.deepEqual(comPrimaria, [{ ...esperado, quantity: 2, received_qty: 2 }]);
    assert.equal(itensDaChegadaPorCaixa([{ ...linha, photo_urls: ["HTTPS://storage.googleapis.com/demo-dute-operations/product-photos/teste-polo.jpg"], received_qty: 1 }])[0]?.photo_url,
      "HTTPS://storage.googleapis.com/demo-dute-operations/product-photos/teste-polo.jpg");
  });

  it("a falta, a sobra e o item zerado entram no aviso, e o zerado não exige guarda", () => {
    const nota = "TESTE: 8 unidades não vieram na carga";
    const comum = { customer_code: "Cliente", category: "POLO", color: "AZUL" };
    const ok: ArrivalLine = { ...LINE, ...comum, id: "ok", line_number: 1, sku_code: "TESTE-000001", client_item_code: "TESTE.OK", product_name: "TESTE Ok", received_qty: 4, expected_qty: 4, difference_qty: 0, conference_status: "ok", location_id: "A-01" };
    const falta: ArrivalLine = { ...LINE, ...comum, id: "falta", line_number: 2, sku_code: "TESTE-000002", client_item_code: "TESTE.FALTA", product_name: "TESTE Falta", received_qty: 2, expected_qty: 5, difference_qty: -3, conference_status: "short", conference_notes: nota, location_id: "A-01" };
    const sobra: ArrivalLine = { ...LINE, ...comum, id: "sobra", line_number: 3, sku_code: "TESTE-000003", client_item_code: "TESTE.SOBRA", product_name: "TESTE Sobra", received_qty: 6, expected_qty: 5, difference_qty: 1, conference_status: "over", location_id: "A-01" };
    const zero: ArrivalLine = { ...LINE, ...comum, id: "zero", line_number: 4, sku_code: "TESTE-000004", client_item_code: "TESTE.ZERO", product_name: "TESTE Zero", received_qty: 0, expected_qty: 8, difference_qty: -8, conference_status: "short", location_id: "RECEBIMENTO", shortage: { reason: "avaria", detail: "TESTE peça avariada" } };
    const pelaLinha = lineArrivalStored("chegada", { ...RECEIPT, operation_note: "TESTE nota da chegada", qty_expected: 22, conference_status: "divergent" }, [ok, falta, sobra, zero], []);
    const pelaCaixa = itensDaChegadaPorCaixa([ok, falta, sobra, zero]);
    assert.deepEqual(pelaLinha?.items, pelaCaixa);
    assert.equal(pelaCaixa.find((item) => item.client_item_code === "TESTE.FALTA")?.justification, nota);
    assert.equal(pelaCaixa.find((item) => item.client_item_code === "TESTE.ZERO")?.justification, "TESTE peça avariada");
    assert.equal(pelaCaixa.find((item) => item.client_item_code === "TESTE.ZERO")?.quantity, 0);
    assert.equal(pelaCaixa.find((item) => item.client_item_code === "TESTE.SOBRA")?.conference_status, "over");
    assert.deepEqual(
      { operation_note: pelaLinha?.operation_note, qty_expected: pelaLinha?.qty_expected, divergence_count: pelaLinha?.divergence_count },
      { operation_note: "TESTE nota da chegada", qty_expected: 22, divergence_count: 3 },
    );
    const semDetalhe = itensDaChegadaPorCaixa([{ ...zero, shortage: { reason: "falta" } }]);
    assert.equal(semDetalhe[0]?.justification, "Falta na carga");
    assert.equal(lineArrivalStored("chegada", RECEIPT, [zero], []), null, "só a falta total não anuncia produto disponível");
  });

  it("a foto da linha ganha da do SKU, e o SKU só preenche o que a linha não trouxe", () => {
    const daLinha = "https://storage.googleapis.com/demo-dute-operations/product-photos/demo-linha.jpg";
    const doSku = "https://firebasestorage.googleapis.com/v0/b/demo-dute-operations/o/product-photos%2FDEMO-BTG%2Fpolo.jpg?alt=media&token=demo";
    const linha: ArrivalLine = {
      ...LINE,
      customer_code: "DEMO-BTG",
      sku_code: "DEMO-000001",
      client_item_code: "DEMO.POLO.P",
      product_name: "Polo Masculino Piquet Preto",
      size: "P",
      category: "POLO",
      photo_urls: [daLinha],
      location_id: "A-01",
    };
    const cadastro = cadastroDoAviso({
      customer_code: "DEMO-BTG",
      primary_photo_url: doSku,
      categoria: "CAMISA",
      cor: "Preto",
      tamanho: "M",
    }, "DEMO-BTG");
    const mapa = new Map([["DEMO-000001", cadastro!]]);
    const item = lineArrivalStored("chegada", { ...RECEIPT, customer_code: "DEMO-BTG" }, [linha], [], mapa)?.items[0];
    assert.equal(item?.photo_url, daLinha);
    assert.equal(item?.category, "POLO");
    assert.equal(item?.size, "P");
    assert.equal(item?.color, "Preto");
  });

  it("sem foto na linha, usa a foto principal https do SKU e os atributos em português", () => {
    const principal = "https://firebasestorage.googleapis.com/v0/b/demo-dute-operations/o/product-photos%2FDEMO-BTG%2Fpolo-m.jpg?alt=media&token=demo";
    const outra = "https://storage.googleapis.com/demo-dute-operations/product-photos/demo-outra.jpg";
    const linha: ArrivalLine = {
      ...LINE,
      customer_code: "DEMO-BTG",
      sku_code: "DEMO-000002",
      client_item_code: "DEMO.POLO.M",
      product_name: "Polo Masculino Piquet Preto",
      size: "",
      location_id: "A-01",
      photo_urls: ["gs://demo-dute-operations/product-photos/polo-m.jpg"],
      primary_photo_url: "http://insegura.example/polo.jpg",
    };
    const cadastro = cadastroDoAviso({
      customer_code: "DEMO-BTG",
      primary_photo_url: principal,
      photo_urls: [outra],
      categoria: "POLO",
      cor: "Preto",
      tamanho: "M",
    }, "DEMO-BTG");
    const item = itensDaChegadaPorCaixa([linha], new Map([["DEMO-000002", cadastro!]]))[0];
    assert.equal(item?.photo_url, principal);
    assert.deepEqual(
      { category: item?.category, color: item?.color, size: item?.size },
      { category: "POLO", color: "Preto", size: "M" },
    );
    const daLista = cadastroDoAviso({
      customer_code: "DEMO-BTG",
      primary_photo_url: "gs://demo-dute-operations/product-photos/nao.jpg",
      photo_urls: ["http://insegura.example/sku.jpg", outra],
    }, "DEMO-BTG");
    assert.equal(daLista?.photo_url, outra);
  });

  it("sem foto na linha nem no SKU, o item sai sem photo_url", () => {
    const linha: ArrivalLine = {
      ...LINE,
      customer_code: "DEMO-BTG",
      sku_code: "DEMO-000003",
      client_item_code: "DEMO.POLO.G",
      product_name: "Polo Masculino Piquet Preto",
      size: "",
      location_id: "A-01",
    };
    const semFoto = cadastroDoAviso({
      customer_code: "DEMO-BTG",
      photo_storage_paths: ["product-photos/DEMO-BTG/polo-g.jpg"],
      primary_photo_url: "javascript:alert(1)",
    }, "DEMO-BTG");
    assert.equal(semFoto, undefined);
    const item = itensDaChegadaPorCaixa([linha], new Map())[0];
    assert.equal(item?.photo_url, undefined);
    assert.equal(item?.category, undefined);
    assert.equal(item?.color, undefined);
    assert.equal(item?.size, undefined);
  });

  it("documento direto de outro cliente e o cadastro certo achado pela busca", () => {
    const doOutro = "https://storage.googleapis.com/demo-dute-operations/product-photos/outro.jpg";
    const doDemo = "https://firebasestorage.googleapis.com/v0/b/demo-dute-operations/o/product-photos%2FDEMO-BTG%2Fpolo.jpg?alt=media&token=demo";
    const outro = {
      customer_code: "OUTRO",
      sku_code: "DEMO-000001",
      cod_btg: "DEMO-000001",
      primary_photo_url: doOutro,
      category: "OUTRO",
    };
    const demo = {
      customer_code: "DEMO-BTG",
      sku_code: "DEMO-000001",
      cod_btg: "DEMO-000001",
      primary_photo_url: doDemo,
      categoria: "POLO",
      cor: "Preto",
      tamanho: "P",
    };
    const escolhido = escolherRegistroDoCadastro("DEMO-BTG", outro, [demo], [outro]);
    assert.equal(escolhido, demo);
    assert.equal(cadastroDoAviso(escolhido, "DEMO-BTG")?.photo_url, doDemo);
    assert.equal(escolherRegistroDoCadastro("DEMO-BTG", undefined, [], [demo]), demo);
    assert.equal(escolherRegistroDoCadastro("DEMO-BTG", demo, [outro], []), demo);
  });

  it("o cadastro de outro cliente e o caminho gs:// não viram foto do aviso", () => {
    const foto = "https://storage.googleapis.com/demo-dute-operations/product-photos/demo-polo.jpg";
    assert.equal(cadastroDoAviso({
      customer_code: "OUTRO",
      primary_photo_url: foto,
      category: "POLO",
      color: "Preto",
      size: "M",
    }, "DEMO-BTG"), undefined);
    assert.deepEqual(cadastroDoAviso({
      customer_code: "DEMO-BTG",
      image_url: foto,
      category: "POLO",
    }, "DEMO-BTG"), { photo_url: foto, category: "POLO" });
    assert.equal(cadastroDoAviso({
      customer_code: "DEMO-BTG",
      primary_photo_url: "gs://demo-dute-operations/product-photos/polo.jpg",
    }, "DEMO-BTG"), undefined);
    assert.equal(cadastroDoAviso({
      primary_photo_url: foto,
      category: "POLO",
    }, "DEMO-BTG"), undefined, "cadastro sem cliente não entra");
  });

  it("a soma fracionada da guarda aceita só tolerância de ponto flutuante", () => {
    const line = { ...LINE, received_qty: 0.3 };
    assert.equal(lineArrivalStored("chegada", RECEIPT, [line], [{ ...TASK, quantity: 0.1 }, { ...TASK, quantity: 0.2 }])?.items[0]?.quantity, 0.3);
    assert.equal(lineArrivalStored("chegada", RECEIPT, [line], [{ ...TASK, quantity: 0.299 }]), null);
    assert.equal(lineArrivalStored("chegada", RECEIPT, [{ ...LINE, received_qty: 1e-16 }], []), null);
    assert.equal(lineArrivalStored("chegada", RECEIPT, [{ ...LINE, received_qty: 1e-16 }], [{ ...TASK, quantity: 1e-17 }]), null);
  });
});
