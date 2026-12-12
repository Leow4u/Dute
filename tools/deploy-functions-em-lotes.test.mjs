// Particionamento e retry do deploy em lotes, sem Firebase e sem projeto.
//
//   node --test tools/deploy-functions-em-lotes.test.mjs

import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  carregarModulo,
  comandoDeDeploy,
  deveCompilarDeNovo,
  ehErroDeCota,
  extrairFunctions,
  idsComFalha,
  idsConcluidos,
  lerArgumentos,
  lerConfiguracao,
  partirEmLotes,
  pendentesDoLote,
  publicarEmLotes,
  rodarPredeploy,
  segundosDeBackoff,
  seletorDoLote,
} from "./deploy-functions-em-lotes.mjs";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function falsa(nome) {
  const fn = () => nome;
  fn.__endpoint = { platform: "gcfv2", entryPoint: nome };
  return fn;
}

function loteDe(nomes) {
  return nomes.map((nome) => ({ id: nome.replaceAll(".", "-"), filtro: nome }));
}

const COTA = [
  "Error: Quota exceeded for quota metric 'Per project mutation requests per minute per region'",
  "and limit 'Per project mutation requests per minute per region' of service 'cloudfunctions.googleapis.com'.",
  "HTTP 429",
].join(" ");

describe("exports do build", () => {
  it("lista funções e grupos aninhados, em ordem estável, e ignora o resto", () => {
    const grupo = {
      beta: falsa("beta"),
      aninhado: { gama: falsa("gama") },
    };
    grupo.ciclo = grupo;
    const modulo = {
      zeta: falsa("zeta"),
      alfa: falsa("alfa"),
      grupo,
      constante: { valor: 1 },
      helper() {},
      extensao: {
        FIREBASE_EXTENSION_REFERENCE: "x/y",
        instanceId: "ext",
        params: {},
        escondida: falsa("escondida"),
      },
    };

    const extraidas = extrairFunctions(modulo);
    assert.deepEqual(
      extraidas.map((item) => item.filtro),
      ["alfa", "grupo.aninhado.gama", "grupo.beta", "zeta"],
    );
    assert.deepEqual(
      extraidas.map((item) => item.id),
      ["alfa", "grupo-aninhado-gama", "grupo-beta", "zeta"],
    );
    assert.deepEqual(extrairFunctions(modulo), extraidas);
  });

  it("lê um módulo ESM compilado, inclusive o grupo aninhado", async () => {
    const pasta = await mkdtemp(path.join(tmpdir(), "lotes-"));
    try {
      await writeFile(
        path.join(pasta, "mod.mjs"),
        [
          "function alfa() {}",
          "alfa.__endpoint = { platform: 'gcfv2' };",
          "function gama() {}",
          "gama.__endpoint = { platform: 'gcfv2' };",
          "export { alfa };",
          "export const grupo = { aninhado: { gama } };",
          "export const ignorada = 1;",
          "export function helper() {}",
        ].join("\n"),
      );
      const modulo = await carregarModulo(path.join(pasta, "mod.mjs"));
      assert.deepEqual(extrairFunctions(modulo), [
        { id: "alfa", filtro: "alfa" },
        { id: "grupo-aninhado-gama", filtro: "grupo.aninhado.gama" },
      ]);
    } finally {
      await rm(pasta, { recursive: true, force: true });
    }
  });

  it("recusa nome que não é identificador", () => {
    assert.throws(() => extrairFunctions({ "foo-bar": falsa("foo-bar") }), /inválido/);
  });
});

describe("lotes e comando", () => {
  it("parte em lotes do tamanho pedido e deixa a sobra no último", () => {
    const functions = loteDe(["a", "b", "c", "d", "e", "f", "g"]);
    const lotes = partirEmLotes(functions, 3);
    assert.deepEqual(
      lotes.map((lote) => lote.map((item) => item.filtro)),
      [
        ["a", "b", "c"],
        ["d", "e", "f"],
        ["g"],
      ],
    );
    assert.equal(partirEmLotes(loteDe(Array.from({ length: 50 }, (_, i) => `f${i}`)), 25).length, 2);
  });

  it("monta o --only da codebase sem --force", () => {
    const seletor = seletorDoLote("default", loteDe(["alfa", "grupo.beta"]));
    assert.equal(seletor, "functions:default:alfa,functions:default:grupo.beta");
    assert.deepEqual(comandoDeDeploy({ projeto: "dute-homolog", seletor }), [
      "firebase",
      "deploy",
      "--only",
      seletor,
      "--project",
      "dute-homolog",
      "--non-interactive",
    ]);
    assert.throws(() => comandoDeDeploy({ projeto: "--force", seletor }), /inválido/);
  });

  it("lê o tamanho e as pausas das variáveis, com piso", () => {
    assert.deepEqual(lerConfiguracao({}), { tamanho: 25, pausa: 80, backoff: 90, tentativas: 3 });
    assert.equal(lerConfiguracao({ TAMANHO_DO_LOTE: "20" }).tamanho, 20);
    assert.throws(() => lerConfiguracao({ PAUSA_ENTRE_LOTES: "69" }), /70/);
    assert.throws(() => lerConfiguracao({ PAUSA_RETRY_COTA: "89" }), /90/);
    assert.equal(segundosDeBackoff(1, 90), 90);
    assert.equal(segundosDeBackoff(2, 90), 180);
    assert.equal(segundosDeBackoff(3, 90), 270);
  });

  it("exige entrada e, fora da listagem, o projeto", () => {
    assert.equal(lerArgumentos(["--entrada", "lib/index.js", "--listar"]).listar, true);
    assert.throws(() => lerArgumentos(["--listar"]), /entrada/);
    assert.throws(() => lerArgumentos(["--entrada", "lib/index.js"]), /projeto/);
  });
});

describe("log do deploy", () => {
  const colorido = [
    "\u001b[1m\u001b[32mfunctions[lookupInvite(southamerica-east1)]\u001b[39m\u001b[22m Successful update operation.",
    "functions[getStockDates(southamerica-east1)] Skipped (No changes detected)",
    "Failed to update function advanceWarehouseTask in region southamerica-east1",
    "Functions deploy had errors with the following functions:",
    "\tadvanceWarehouseTask(southamerica-east1)",
    "\tgrupo-fn(southamerica-east1)",
    "",
    "Exceeded maximum retries while deploying functions.",
  ].join("\n");

  it("reconhece conclusão, falha e cota mesmo com cor", () => {
    assert.deepEqual([...idsConcluidos(colorido)].sort(), ["getStockDates", "lookupInvite"]);
    assert.deepEqual([...idsComFalha(colorido)].sort(), ["advanceWarehouseTask", "grupo-fn"]);
    assert.equal(ehErroDeCota(colorido), true);
    assert.equal(ehErroDeCota("Error: HTTP Error: 400, pedido inválido"), false);
  });

  it("deixa de fora só quem o log concluiu", () => {
    const lote = [
      { id: "lookupInvite", filtro: "lookupInvite" },
      { id: "getStockDates", filtro: "getStockDates" },
      { id: "advanceWarehouseTask", filtro: "advanceWarehouseTask" },
      { id: "grupo-fn", filtro: "grupo.fn" },
      { id: "semMarca", filtro: "semMarca" },
    ];
    assert.deepEqual(
      pendentesDoLote(lote, colorido).map((item) => item.filtro),
      ["advanceWarehouseTask", "grupo.fn", "semMarca"],
    );
  });
});

describe("retry", () => {
  const base = {
    codebase: "default",
    projeto: "dute-homolog",
    tamanho: 2,
    tentativas: 3,
    pausaEntreLotesSegundos: 80,
    backoffSegundos: 90,
  };

  it("na cota, espera e tenta de novo só quem falhou", async () => {
    const functions = loteDe(["alfa", "beta", "gama"]);
    const chamadas = [];
    const esperas = [];
    const resultado = await publicarEmLotes({
      ...base,
      functions,
      async executar({ comando, lote }) {
        chamadas.push({ comando, filtros: lote.map((item) => item.filtro) });
        if (chamadas.length === 1) {
          return {
            codigo: 1,
            saida: [
              "functions[alfa(southamerica-east1)] Successful update operation.",
              "Failed to update function beta in region southamerica-east1",
              COTA,
            ].join("\n"),
          };
        }
        return { codigo: 0, saida: "" };
      },
      async dormir(segundos) {
        esperas.push(segundos);
      },
    });

    assert.equal(resultado.ok, true);
    assert.deepEqual(resultado.pendentes, []);
    assert.deepEqual(chamadas[0].filtros, ["alfa", "beta"]);
    assert.deepEqual(chamadas[1].filtros, ["beta"]);
    assert.deepEqual(chamadas[2].filtros, ["gama"]);
    assert.equal(chamadas[0].comando.includes("--force"), false);
    assert.deepEqual(esperas, [90, 80]);
  });

  it("sem o nome de quem falhou, repete o lote inteiro e aumenta a espera", async () => {
    const functions = loteDe(["alfa", "beta"]);
    const chamadas = [];
    const esperas = [];
    const resultado = await publicarEmLotes({
      ...base,
      functions,
      async executar({ lote }) {
        chamadas.push(lote.map((item) => item.filtro));
        if (chamadas.length < 3) return { codigo: 1, saida: COTA };
        return { codigo: 0, saida: "" };
      },
      async dormir(segundos) {
        esperas.push(segundos);
      },
    });

    assert.equal(resultado.ok, true);
    assert.deepEqual(chamadas, [
      ["alfa", "beta"],
      ["alfa", "beta"],
      ["alfa", "beta"],
    ]);
    assert.deepEqual(esperas, [90, 180]);
  });

  it("erro que não é cota não espera e o job fica com o que sobrou", async () => {
    const functions = loteDe(["alfa", "beta", "gama"]);
    let chamadas = 0;
    const esperas = [];
    const resultado = await publicarEmLotes({
      ...base,
      functions,
      async executar() {
        chamadas += 1;
        return { codigo: 1, saida: "Error: HTTP Error: 400, pedido inválido" };
      },
      async dormir(segundos) {
        esperas.push(segundos);
      },
    });

    assert.equal(resultado.ok, false);
    assert.equal(chamadas, 1);
    assert.deepEqual(esperas, []);
    assert.deepEqual(resultado.pendentes, ["alfa", "beta", "gama"]);
  });

  it("não repete o lote quando o log concluiu todas, mesmo com código de saída ruim", async () => {
    const functions = loteDe(["alfa", "beta"]);
    let chamadas = 0;
    const resultado = await publicarEmLotes({
      ...base,
      functions,
      async executar() {
        chamadas += 1;
        return {
          codigo: 1,
          saida: [
            "functions[alfa(southamerica-east1)] Successful update operation.",
            "functions[beta(southamerica-east1)] Successful update operation.",
            "Error: Functions successfully deployed but could not set up cleanup policy",
          ].join("\n"),
        };
      },
      async dormir() {
        throw new Error("não devia esperar");
      },
    });
    assert.equal(resultado.ok, true);
    assert.equal(chamadas, 1);
    assert.deepEqual(resultado.pendentes, []);
  });

  it("esgota a cota e falha com as functions ainda pendentes", async () => {
    const functions = loteDe(["alfa", "beta", "gama"]);
    let chamadas = 0;
    const resultado = await publicarEmLotes({
      ...base,
      tamanho: 2,
      tentativas: 2,
      functions,
      async executar() {
        chamadas += 1;
        return {
          codigo: 1,
          saida: "functions[alfa(southamerica-east1)] Successful update operation.\n" + COTA,
        };
      },
      async dormir() {},
    });

    assert.equal(resultado.ok, false);
    assert.equal(chamadas, 2);
    assert.deepEqual(resultado.pendentes, ["beta", "gama"]);
  });
});

describe("predeploy", () => {
  it("não recompila quando o build desta execução já existe", async () => {
    assert.equal(deveCompilarDeNovo({ jaCompilado: "1", libExiste: true }), false);
    assert.equal(deveCompilarDeNovo({ jaCompilado: "1", libExiste: false }), true);
    assert.equal(deveCompilarDeNovo({ jaCompilado: undefined, libExiste: true }), true);

    let compilou = 0;
    const pulou = await rodarPredeploy({
      diretorio: "/tmp/wms",
      env: { DUTE_WMS_JA_COMPILADO: "1" },
      existe: (caminho) => caminho === path.join("/tmp/wms", "lib", "index.js"),
      executarBuild() {
        compilou += 1;
      },
    });
    assert.equal(pulou.compilou, false);
    assert.equal(compilou, 0);

    const fez = await rodarPredeploy({
      diretorio: "/tmp/wms",
      env: {},
      existe: () => true,
      executarBuild() {
        compilou += 1;
      },
    });
    assert.equal(fez.compilou, true);
    assert.equal(compilou, 1);
  });
});

describe("firebase.json", () => {
  it("só a codebase default pode pular o build; as outras predeploy ficam", async () => {
    const firebase = JSON.parse(await readFile(path.join(RAIZ, "firebase.json"), "utf8"));
    const porNome = Object.fromEntries(firebase.functions.map((item) => [item.codebase, item.predeploy]));
    assert.deepEqual(porNome.default, [
      'node "$RESOURCE_DIR/../../tools/deploy-functions-em-lotes.mjs" --predeploy "$RESOURCE_DIR"',
    ]);
    assert.deepEqual(porNome.comercial, ['npm --prefix "$RESOURCE_DIR" run build']);
    assert.deepEqual(porNome.operacao, [
      'npm --prefix "$RESOURCE_DIR" run build',
      "python3 tools/preparar_infleet.py",
    ]);
    assert.deepEqual(porNome.financeiro, ['npm --prefix "$RESOURCE_DIR" run build']);
    assert.deepEqual(porNome.core, ['npm --prefix "$RESOURCE_DIR" run build']);
    assert.deepEqual(porNome.rh, ['npm --prefix "$RESOURCE_DIR" run build']);
    assert.deepEqual(porNome.zap, ['npm --prefix "$RESOURCE_DIR" run build']);
    for (const predeploy of Object.values(porNome)) {
      assert.equal(predeploy.some((comando) => comando.includes("--force")), false);
    }
  });
});
