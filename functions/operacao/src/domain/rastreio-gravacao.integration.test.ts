import assert from "node:assert/strict";
import { after, beforeEach, it } from "node:test";
import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

import { limparRastreioObsoleto, mudouVinculoDoRastreio, sincronizarRastreio } from "./rastreio-gravacao.js";
import { rastreioSimulado, type FonteDeRastreio, type LeituraDeRastreio } from "./rastreio.js";

const projeto = "demo-dute-agendamento-rastreio";
const app = initializeApp({ projectId: projeto }, projeto);
const db = getFirestore(app);
const numero = "11111-01";
const veiculo = "vei_0000000000000001";
const os = { status: "em_execucao", veiculos: [veiculo], demanda: "11111", customer_code: "TESTE", edicao: 1 };
const agora = new Date("2027-01-01T12:00:00Z");
const real: LeituraDeRastreio = { fonte: "infleet", estado: "parado", posicao: { latitude: 0, longitude: 0, instante: agora.toISOString() }, previsaoMinutos: null };
const ordem = db.doc("service_orders/" + numero);
const interna = db.doc("os_rastreio/" + numero);
const publica = db.doc("client_os_previsao/" + numero);
const cadastro = db.doc("vehicles/" + veiculo);

beforeEach(async () => {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  assert.ok(host);
  const res = await fetch("http://" + host + "/emulator/v1/projects/" + projeto + "/databases/(default)/documents", { method: "DELETE" });
  assert.ok(res.ok);
  await ordem.set(os);
  await cadastro.set({ placa: "TST0A01" });
});
after(() => deleteApp(app));

it("só consulta veículos em andamento e deduplica por placa entre OS e execuções concorrentes", async () => {
  let chamadas = 0;
  const fonte: FonteDeRastreio = { fonte: "infleet", async consultar(alvo) {
    assert.equal(alvo.placa, "TST0A01");
    chamadas++;
    return real;
  } };
  await db.doc("service_orders/11111-02").set(os);
  await db.doc("service_orders/11111-03").set({ ...os, veiculos: ["vei_0000000000000002"], status: "agendada" });
  await db.doc("vehicles/vei_0000000000000002").set({ placa: "TST0A02" });
  await Promise.all([sincronizarRastreio(db, fonte, agora), sincronizarRastreio(db, fonte, agora)]);
  await sincronizarRastreio(db, fonte, new Date(agora.getTime() + 1000));
  assert.equal(chamadas, 1);
  assert.equal((await db.collection("os_rastreio").get()).size, 2);
  assert.deepEqual((await publica.get()).data(), { customer_code: "TESTE", previsao_chegada: null });
  assert.deepEqual((await interna.get()).get("veiculos")[0].posicao, real.posicao);
  const locks = await db.collection("os_rastreio_consultas").get();
  assert.equal(locks.size, 1);
  assert.deepEqual(Object.keys(locks.docs[0].data()), ["consultada_em"]);
  assert.deepEqual((await ordem.get()).data(), os);
});

it("grava simulado e a previsão, invalida na mudança de vínculo e limpa as duas projeções na conclusão", async () => {
  await sincronizarRastreio(db, rastreioSimulado, agora);
  const simulado = await rastreioSimulado.consultar({ numero }, agora);
  assert.deepEqual((await interna.get()).get("veiculos"), [{
    veiculo_id: veiculo, estado: simulado.estado, posicao: simulado.posicao, fonte: "simulado", previsao_minutos: simulado.previsaoMinutos,
  }]);
  assert.deepEqual((await publica.get()).data(), {
    customer_code: "TESTE", previsao_chegada: new Date(agora.getTime() + simulado.previsaoMinutos! * 60_000).toISOString(),
  });
  assert.equal(mudouVinculoDoRastreio(numero, os, { ...os, instrucoes: "Mudou" }), false);
  const nova = { ...os, customer_code: "OUTRO" };
  assert.equal(mudouVinculoDoRastreio(numero, os, nova), true);
  await ordem.set(nova);
  await limparRastreioObsoleto(db, numero);
  assert.equal((await publica.get()).exists, false);
  await sincronizarRastreio(db, rastreioSimulado, agora);
  await limparRastreioObsoleto(db, numero);
  assert.equal((await publica.get()).get("customer_code"), "OUTRO");
  await ordem.update({ status: "em_revisao" });
  await limparRastreioObsoleto(db, numero);
  assert.equal((await interna.get()).exists, false);
  assert.equal((await publica.get()).exists, false);
});

it("não publica coordenadas que chegaram depois da troca de placa ou do encerramento", async () => {
  const troca: FonteDeRastreio = { fonte: "infleet", async consultar() {
    await cadastro.update({ placa: "TST0A02" });
    return real;
  } };
  await sincronizarRastreio(db, troca, agora);
  assert.deepEqual((await interna.get()).get("veiculos"), []);
  await interna.delete();
  const fecha: FonteDeRastreio = { fonte: "infleet", async consultar() {
    await ordem.update({ status: "revisada" });
    return real;
  } };
  await sincronizarRastreio(db, fecha, agora);
  assert.equal((await interna.get()).exists, false);
});

it("preserva o ponto e o instante anteriores do veículo que falhou sem impedir a atualização de outro", async () => {
  const segundo = "vei_0000000000000002";
  await db.doc("vehicles/" + segundo).set({ placa: "TST0A02" });
  await ordem.update({ veiculos: [veiculo, segundo], janela: { data: "2027-01-01", inicio: "10:00" },
    etapas: [{ etapa: "saida_patio", instante: agora.toISOString() }],
  });
  const estavel: FonteDeRastreio = { fonte: "infleet", async consultar() { return real; } };
  await sincronizarRastreio(db, estavel, agora);
  assert.equal((await publica.get()).get("previsao_chegada"), "2027-01-01T13:00:00.000Z");

  // Avança a reserva no emulador; os testes não dependem de 60 segundos de espera.
  for (const lock of (await db.collection("os_rastreio_consultas").get()).docs) {
    await lock.ref.update({ consultada_em: new Date(0) });
  }
  const depois = new Date(agora.getTime() + 300_000);
  const parcial: FonteDeRastreio = { fonte: "infleet", async consultar(alvo) {
    if (alvo.placa === "TST0A01") throw new Error("sem conexão");
    return { ...real, posicao: { latitude: 0.05, longitude: 0.05, instante: depois.toISOString() } };
  } };
  await assert.rejects(sincronizarRastreio(db, parcial, depois), /falha/);
  const registros = (await interna.get()).get("veiculos");
  assert.equal(registros[0].posicao.instante, agora.toISOString());
  assert.equal(registros[1].posicao.instante, depois.toISOString());
  assert.equal((await publica.get()).get("previsao_chegada"), "2027-01-01T13:00:00.000Z");
});

it("mudar de trecho apaga somente a ETA anterior e um evento atrasado preserva a leitura nova", async () => {
  await sincronizarRastreio(db, rastreioSimulado, agora);
  const anterior = (await interna.get()).get("veiculos")[0];
  const viagem = { ...os, etapas: [{ etapa: "saida_origem", instante: agora.toISOString() }] };
  assert.equal(mudouVinculoDoRastreio(numero, os, viagem), true);
  await ordem.set(viagem);
  await limparRastreioObsoleto(db, numero);
  const depois = (await interna.get()).get("veiculos")[0];
  assert.deepEqual(depois.posicao, anterior.posicao);
  assert.equal(depois.previsao_minutos, null);
  assert.equal((await publica.get()).exists, false);

  const minutoSeguinte = new Date(agora.getTime() + 60_000);
  await sincronizarRastreio(db, rastreioSimulado, minutoSeguinte);
  const projetada = (await publica.get()).data();
  await limparRastreioObsoleto(db, numero);
  assert.ok(projetada?.previsao_chegada);
  assert.deepEqual((await publica.get()).data(), projetada);

  const chegada: FonteDeRastreio = { fonte: "simulado", async consultar() {
    await ordem.update({ etapas: [{ etapa: "chegada_destino", instante: minutoSeguinte.toISOString() }] });
    return { ...real, fonte: "simulado", previsaoMinutos: 10 };
  } };
  await sincronizarRastreio(db, chegada, new Date(minutoSeguinte.getTime() + 60_000));
  assert.equal((await publica.get()).get("previsao_chegada"), null);
  assert.deepEqual((await interna.get()).get("veiculos")[0].posicao, real.posicao);
});

it("a agenda reconcilia eventos de limpeza perdidos mesmo com falha do provedor e preserva o ponto da OS ativa", async () => {
  await sincronizarRastreio(db, { fonte: "infleet", async consultar() { return real; } }, agora);
  const [ativa, previsao] = await db.getAll(interna, publica);
  const lote = db.batch();
  // Mais de uma página com o mesmo horário, incluindo OS encerrada, sem veículo e excluídas.
  for (let i = 0; i < 42; i++) {
    const id = (22222 + i) + "-01";
    lote.set(db.doc("os_rastreio/" + id), ativa.data()!);
    lote.set(db.doc("client_os_previsao/" + id), previsao.data()!);
    if (i === 0) lote.set(db.doc("service_orders/" + id), { ...os, status: "em_revisao" });
    if (i === 1) lote.set(db.doc("service_orders/" + id), { ...os, veiculos: [] });
  }
  for (const lock of (await db.collection("os_rastreio_consultas").get()).docs) {
    lote.update(lock.ref, { consultada_em: new Date(0) });
  }
  await lote.commit();

  let consultas = 0;
  const indisponivel: FonteDeRastreio = { fonte: "infleet", async consultar(alvo) {
    consultas++;
    assert.equal(alvo.numero, numero);
    throw new Error("sem conexão");
  } };
  await assert.rejects(sincronizarRastreio(db, indisponivel, new Date(agora.getTime() + 300_000)), /falha/);
  assert.equal(consultas, 1);
  assert.deepEqual((await db.collection("os_rastreio").get()).docs.map((doc) => [doc.id, doc.data()]), [[numero, ativa.data()]]);
  assert.deepEqual((await db.collection("client_os_previsao").get()).docs.map((doc) => [doc.id, doc.data()]), [[numero, previsao.data()]]);
});
