import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { AMBIENTE_DA_OMIE, segredosDaOmie } from "./emissao-omie.js";
import { ErroDaOmie, OMIE_API, conexaoDaOmie, chamarOmie, classificarResposta, corpoDaChamada, semChaves, transporteSimulado, type TransporteDaOmie } from "./omie.js";

/**
 * O cliente da API da Omie (parte 7.4a): o corpo da chamada, a falha de cada
 * resposta e as chaves que nunca saem na mensagem. As mensagens de erro são
 * as das páginas de ajuda da Omie e a da chave inválida, vista numa chamada
 * de teste em 24/10/2026.
 */

const CHAVES = { app_key: "1234567890", app_secret: "segredo-abc" };

describe("o transporte simulado", () => {
  it("só simula com o modo explícito no projeto de homologação", () => {
    for (const modo of [undefined, "Simulado", "simulado "]) {
      assert.equal(conexaoDaOmie("dute-homolog", { OMIE_MODO: modo }), null);
    }
    const conexao = conexaoDaOmie("dute-homolog", { OMIE_MODO: "simulado" });
    assert.ok(conexao);
    assert.equal(conexao.chaves, null);
    assert.deepEqual(segredosDaOmie("dute-homolog", "simulado"), []);
    assert.deepEqual(JSON.parse(corpoDaChamada(conexao.chaves, "StatusOS", {})), { call: "StatusOS", param: [{}] });
  });

  it("mantém o fetch em produção mesmo com o modo ligado e em homologação com ele desligado", async (t) => {
    const producao = Object.keys(AMBIENTE_DA_OMIE).find((id) => AMBIENTE_DA_OMIE[id] === "P");
    assert.ok(producao);
    const buscar = t.mock.method(globalThis, "fetch", async () => new Response('{"origem":"fetch"}'));
    for (const [projeto, modo] of [[producao, "simulado"], ["dute-homolog", undefined]] as const) {
      const conexao = conexaoDaOmie(projeto, { OMIE_MODO: modo, OMIE_APP_KEY: CHAVES.app_key, OMIE_APP_SECRET: CHAVES.app_secret });
      assert.ok(conexao);
      assert.deepEqual(conexao.chaves, CHAVES);
      assert.deepEqual(await chamarOmie(conexao.transporte, conexao.chaves, "servicos/os", "StatusOS", {}), { origem: "fetch" });
    }
    assert.equal(buscar.mock.callCount(), 2);
  });

  it("repete os códigos entre passadas e distingue emissões e pagamentos diferentes", async () => {
    const incluir = (id: string) => chamarOmie(transporteSimulado(), null, "servicos/os", "IncluirOS", { Cabecalho: { cCodIntOS: id } });
    const receber = (id: string) => chamarOmie(transporteSimulado(), null, "financas/contareceber", "LancarRecebimento", { codigo_baixa_integracao: id, codigo_lancamento: 42, valor: 10 });
    const id = "nfe_00000000000000000001";
    const primeira = await incluir(id);
    assert.deepEqual(await incluir(id), primeira);
    assert.notEqual((await incluir("nfe_00000000000000000002")).nCodOS, primeira.nCodOS);
    const status = await chamarOmie(transporteSimulado(), null, "servicos/os", "StatusOS", { cCodIntOS: id, nCodOS: primeira.nCodOS, lMsg: true });
    assert.equal(status.nCodOS, primeira.nCodOS);
    const baixa = await receber("DUTE0000000000000001");
    assert.ok(Number.isSafeInteger(baixa.codigo_baixa));
    assert.deepEqual(await receber("DUTE0000000000000001"), baixa);
    assert.notEqual((await receber("DUTE0000000000000002")).codigo_baixa, baixa.codigo_baixa);
  });
});

describe("a resposta da Omie", () => {
  it("o 200 sem faultstring é sucesso", () => {
    assert.equal(classificarResposta(200, { nCodOS: 10 }), null);
  });

  it("cada falha cai no tipo certo, com a espera", () => {
    const casos: Array<[number, unknown, string, number]> = [
      [403, { faultstring: "A chave de acesso não está preenchida ou não é válida.", faultcode: "SOAP-ENV:Server" }, "chave", 0],
      [429, { faultstring: "Too Many Requests" }, "limite", 60_000],
      [425, { faultstring: "Consumo indevido: método bloqueado por 30 minutos." }, "limite", 30 * 60_000],
      [500, { faultstring: "ERROR: Consumo redundante detectado, aguarde 60 segundos." }, "limite", 60_000],
      [500, { faultstring: "ERROR: Ordem de Serviço já cadastrada para o código de integração [nfe_x]!" }, "duplicado", 0],
      [500, { faultstring: "PROTO_BYEBYE" }, "instavel", 2 * 60_000],
      [502, null, "instavel", 2 * 60_000],
      [500, { faultstring: "ERROR: Tag [nCodCli] não informada." }, "recusa", 2 * 60_000],
      [200, { faultstring: "ERROR: Cliente não cadastrado." }, "recusa", 2 * 60_000],
      [500, { faultstring: "ERROR: Cliente bloqueado para faturamento." }, "recusa", 2 * 60_000],
    ];
    for (const [status, corpo, tipo, espera] of casos) {
      const falha = classificarResposta(status, corpo);
      assert.ok(falha, JSON.stringify(corpo));
      assert.deepEqual([falha.tipo, falha.esperar_ms], [tipo, espera], JSON.stringify(corpo));
    }
  });
});

describe("a chamada", () => {
  it("o corpo leva o call, as chaves e o param numa lista", () => {
    assert.deepEqual(JSON.parse(corpoDaChamada(CHAVES, "StatusOS", { cCodIntOS: "nfe_1" })), {
      call: "StatusOS",
      app_key: CHAVES.app_key,
      app_secret: CHAVES.app_secret,
      param: [{ cCodIntOS: "nfe_1" }],
    });
  });

  it("chama o endereço do serviço e devolve o corpo", async () => {
    const chamadas: string[] = [];
    const transporte: TransporteDaOmie = async (url) => {
      chamadas.push(url);
      return { status: 200, corpo: { nCodOS: 77 } };
    };
    assert.deepEqual(await chamarOmie(transporte, CHAVES, "servicos/os", "StatusOS", {}), { nCodOS: 77 });
    assert.deepEqual(chamadas, [`${OMIE_API}/servicos/os/`]);
  });

  it("a falha e a rede caída viram ErroDaOmie, sem as chaves na mensagem", async () => {
    const recusa: TransporteDaOmie = async () => ({ status: 500, corpo: { faultstring: `ERROR: app_secret segredo-abc inválido para a app_key 1234567890` } });
    await assert.rejects(chamarOmie(recusa, CHAVES, "servicos/os", "StatusOS", {}), (error: unknown) => {
      assert.ok(error instanceof ErroDaOmie);
      assert.equal(error.falha.tipo, "chave");
      assert.doesNotMatch(error.message, /segredo-abc|1234567890/);
      return true;
    });
    const caida: TransporteDaOmie = async () => {
      throw new Error("connect ECONNREFUSED com app_key=1234567890");
    };
    await assert.rejects(chamarOmie(caida, CHAVES, "servicos/os", "StatusOS", {}), (error: unknown) => {
      assert.ok(error instanceof ErroDaOmie);
      assert.equal(error.falha.tipo, "instavel");
      assert.doesNotMatch(error.message, /1234567890/);
      return true;
    });
  });

  it("semChaves troca cada chave por asteriscos", () => {
    assert.equal(semChaves("a 1234567890 b segredo-abc", CHAVES), "a *** b ***");
  });
});
