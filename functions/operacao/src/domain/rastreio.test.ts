import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it, mock } from "node:test";
import type { Firestore } from "firebase-admin/firestore";

import { minutosAteChegada, provedorDaHomologacao, rastreioSimulado } from "./rastreio.js";
import { lerPlacaVinculada } from "./rastreamento-leitura.js";
import type { VeiculoDaOs } from "./os.js";

const agora = new Date("2026-01-01T06:00:00Z");
const os = { numero: "99999-01", placa: "TST0A00", previsaoChegada: "2026-01-01T06:18:03Z" };
const veiculo = { id: "id-sintetico", plate: "TST-0A00" };
const fix = { vehicleId: veiculo.id, valid: true, latitude: 0.01, longitude: 0.02, speed: 10, fixTime: "2026-01-01T02:55:00-03:00" };
const lista = { data: { compacta: [], formatada: [veiculo] } };
const ambiente = { INFLEET_API_TOKEN: randomUUID() };
const semPosicao = { fonte: "infleet", estado: "indisponivel", posicao: null, previsaoMinutos: 19 };

function transporte(...corpos: unknown[]) {
  return mock.fn<typeof fetch>(async () => {
    assert.ok(corpos.length, "chamada inesperada");
    const proximo = corpos.shift();
    if (proximo instanceof Error) throw proximo;
    return proximo instanceof Response ? proximo : Response.json(proximo);
  });
}

describe("fontes de rastreio da homologação", () => {
  it("recusa os outros projetos com e sem token, sem tráfego", () => {
    const enviar = transporte();
    for (const projeto of ["", "outro-projeto"]) {
      for (const config of [{}, ambiente]) {
        assert.throws(() => provedorDaHomologacao(projeto, config, enviar), { code: "permission-denied" });
      }
    }
    assert.equal(enviar.mock.callCount(), 0);
  });

  it("o simulado gera posição, estado e minutos da OS mesmo sem placa, com relógio injetado", async () => {
    const enviar = transporte();
    const provedor = provedorDaHomologacao("dute-homolog", {}, enviar);
    const primeira = await provedor.consultar(os, agora);
    assert.deepEqual(primeira, await provedor.consultar({ numero: os.numero }, agora));
    assert.notDeepEqual(primeira, await provedor.consultar({ numero: "99999-02" }, agora));
    assert.deepEqual(primeira, await rastreioSimulado.consultar(os, agora));
    assert.equal(primeira.fonte, "simulado");
    assert.equal(primeira.posicao?.instante, agora.toISOString());
    assert.ok(primeira.previsaoMinutos && primeira.previsaoMinutos > 0);
    assert.ok(["em_movimento", "parado"].includes(primeira.estado));
    assert.equal(enviar.mock.callCount(), 0);
  });

  it("resolve a placa antes da consulta individual e devolve a hora e o estado medidos pelo GPS", async () => {
    for (const speed of [15, 0]) {
      const enviar = transporte(lista, { data: { getVehicle: { ...veiculo, location: { ...fix, speed } } } });
      const resultado = await provedorDaHomologacao("dute-homolog", ambiente, enviar).consultar(os, agora);
      assert.deepEqual(resultado, {
        fonte: "infleet", estado: speed ? "em_movimento" : "parado", previsaoMinutos: 19,
        posicao: { latitude: fix.latitude, longitude: fix.longitude, instante: "2026-01-01T05:55:00.000Z" },
      });
      const [busca, posicao] = enviar.mock.calls.map(({ arguments: [url, init] }) => {
        assert.equal(url, "https://api.infleet.com.br/v1/graphql");
        assert.equal(init?.method, "POST");
        assert.equal(init?.redirect, "error");
        assert.equal(new Headers(init?.headers).get("Authorization"), `Bearer ${ambiente.INFLEET_API_TOKEN}`);
        return JSON.parse(String(init.body));
      });
      assert.deepEqual(busca.variables, { placa: os.placa, comHifen: veiculo.plate });
      assert.doesNotMatch(busca.query, /location/);
      assert.deepEqual(posicao.variables, { id: veiculo.id });
      assert.match(posicao.query, /getVehicle\(id: \$id\)/);
      assert.doesNotMatch(posicao.query, /driver|document|license|name/i);
    }
  });

  it("a previsão real usa o horário do planejamento e fica pendente quando vencida ou ausente", () => {
    assert.equal(minutosAteChegada(os.previsaoChegada, agora), 19);
    for (const alvo of [null, "inválido", "2026-01-01T05:59:00Z"]) assert.equal(minutosAteChegada(alvo, agora), null);
  });

  it("sem placa vinculada não consulta a frota; identidade ausente, diferente ou ambígua impede consulta de posição", async () => {
    const semRede = transporte();
    for (const placa of [null, "", "*"]) {
      assert.deepEqual(await provedorDaHomologacao("dute-homolog", ambiente, semRede).consultar({ ...os, placa }, agora), semPosicao);
    }
    assert.equal(semRede.mock.callCount(), 0);
    for (const opcoes of [[], [{ ...veiculo, plate: "TST0B00" }], [veiculo, { ...veiculo, id: "outro" }]]) {
      const enviar = transporte({ data: { compacta: opcoes, formatada: [] } });
      assert.deepEqual(await provedorDaHomologacao("dute-homolog", ambiente, enviar).consultar(os, agora), semPosicao);
      assert.equal(enviar.mock.callCount(), 1);
    }
  });

  it("uma leitura de GPS inválida ou ausente mantém a previsão planejada", async () => {
    for (const location of [null, { ...fix, valid: false }]) {
      const enviar = transporte(lista, { data: { getVehicle: { ...veiculo, location } } });
      assert.deepEqual(await provedorDaHomologacao("dute-homolog", ambiente, enviar).consultar(os, agora), semPosicao);
    }
  });

  it("HTTP 200 com UNAUTHORIZED em qualquer consulta cai no mesmo simulado da OS e identifica a fonte", async () => {
    const recusado = { errors: [{ extensions: { code: "UNAUTHORIZED" } }] };
    const esperado = await rastreioSimulado.consultar(os, agora);
    for (const respostas of [[recusado], [lista, recusado]]) {
      const provedor = provedorDaHomologacao("dute-homolog", ambiente, transporte(...respostas));
      assert.deepEqual(await provedor.consultar(os, agora), esperado);
    }
  });

  it("demais erros HTTP/GraphQL, de transporte, identidade, hora e coordenadas falham sem simular", async () => {
    const privado = "detalhe privado da requisição";
    for (const respostas of [
      [new Response(privado, { status: 401 })], [{ ...lista, errors: [{ extensions: { code: "FORBIDDEN" }, message: privado }] }], [new Error(privado)],
      [lista, { data: { getVehicle: { ...veiculo, id: "outro", location: fix } } }],
      ...[{ longitude: 181 }, { fixTime: "ontem" }, { vehicleId: "outro" }].map((campo) => [
        lista, { data: { getVehicle: { ...veiculo, location: { ...fix, ...campo } } } },
      ]),
    ]) {
      const provedor = provedorDaHomologacao("dute-homolog", ambiente, transporte(...respostas));
      await assert.rejects(provedor.consultar(os, agora), { code: "unavailable", message: "O rastreamento está indisponível. Tente novamente." });
    }
  });
});

describe("placa do veículo vinculado à OS", () => {
  it("lê o cadastro do id da escala, inclusive a legada, e rejeita divergência", async () => {
    const vinculo: VeiculoDaOs = { veiculo_id: "vei_0000000000000001", placa: "TST-0A00", tipo: "", modelo: null, dono: "proprio", empresa: null };
    const db = { collection: (nome: string) => ({ doc: (id: string) => ({ get: async () => {
      assert.equal(nome, "vehicles");
      assert.equal(id, vinculo.veiculo_id);
      return { get: (campo: string) => campo === "placa" ? os.placa : undefined };
    } }) }) } as unknown as Firestore;
    assert.equal(await lerPlacaVinculada(db, vinculo), os.placa);
    assert.equal(await lerPlacaVinculada(db, { ...vinculo, placa: "" }), os.placa);
    assert.equal(await lerPlacaVinculada(db, { ...vinculo, placa: "TST0B00" }), null);
    assert.equal(await lerPlacaVinculada(db, { ...vinculo, veiculo_id: "inválido" }), null);
  });
});
