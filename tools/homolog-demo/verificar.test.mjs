import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const ferramenta = fileURLToPath(new URL("./verificar.mjs", import.meta.url));
const requireWms = createRequire(
  new URL("../../functions/wms/package.json", import.meta.url),
);
const projeto = "dute-homolog";
const papeis = [
  "owner",
  "comercial",
  "interno",
  "financeiro",
  "campo",
  "cliente",
];
const portal = "Cliente com Operação e Financeiro no portal";
const omie = "OMIE_MODO no ambiente local";
const resend = "Segredo do Resend declarado na Operação";
const itens = [
  ...papeis.map((papel) => `Usuário ${papel}`),
  portal,
  "Colaborador com usuário vinculado",
  "Veículo cadastrado",
  "Itens da LPU",
  "Tabelas de preços",
  omie,
  resend,
];

function executar(args, ambiente = {}) {
  return spawnSync(process.execPath, [ferramenta, ...args], {
    encoding: "utf8",
    timeout: 15_000,
    env: {
      FIRESTORE_EMULATOR_HOST: process.env.FIRESTORE_EMULATOR_HOST,
      METADATA_SERVER_DETECTION: "none",
      ...ambiente,
    },
  });
}

describe("trava do verificador", () => {
  it.each([
    [[], {}],
    [["--projeto", "projeto-sintetico"], {}],
    [["--projeto", projeto], { GCLOUD_PROJECT: "projeto-sintetico" }],
    [["--projeto", projeto], { GOOGLE_CLOUD_PROJECT: "projeto-sintetico" }],
    [["--projeto", projeto], { CLOUDSDK_CORE_PROJECT: "projeto-sintetico" }],
  ])(
    "recusa projeto ausente ou divergente antes da consulta",
    (args, ambiente) => {
      const resultado = executar(args, {
        FIRESTORE_EMULATOR_HOST: "127.0.0.1:1",
        ...ambiente,
      });
      expect(resultado.status).toBe(2);
      expect(resultado.stdout).toBe("");
      expect(resultado.stderr).toContain("--projeto dute-homolog");
      expect(resultado.stderr).not.toContain("projeto-sintetico");
    },
  );

  it.each(["", "emulador.example.invalid:8188", "127.0.0.1:65536"])(
    "recusa endereço de emulador vazio, externo ou com porta inválida",
    (host) => {
      const resultado = executar(["--projeto", projeto], {
        FIRESTORE_EMULATOR_HOST: host,
      });
      expect(resultado.status).toBe(2);
      expect(resultado.stdout).toBe("");
      expect(resultado.stderr).toContain("endereço local");
    },
  );
});

describe("conferência no Firestore emulado", () => {
  let db;
  let criados = [];

  beforeAll(() => {
    const host = process.env.FIRESTORE_EMULATOR_HOST;
    if (!/^(127\.0\.0\.1|localhost):\d+$/.test(host ?? ""))
      throw new Error("Use um emulador local exclusivo para este teste.");
    vi.stubEnv("METADATA_SERVER_DETECTION", "none");
    const { Firestore } = requireWms("firebase-admin/firestore");
    db = new Firestore({ projectId: projeto, host, ssl: false });
  });

  afterEach(async () => {
    if (!criados.length) return;
    const lote = db.batch();
    for (const ref of criados) lote.delete(ref);
    await lote.commit();
    criados = [];
  });
  afterAll(async () => {
    await db?.terminate();
    vi.unstubAllEnvs();
  });

  async function preparar(documentos) {
    const lote = db.batch();
    const referencias = Object.entries(documentos).map(([caminho, dados]) => {
      const ref = db.doc(caminho);
      lote.create(ref, dados);
      return ref;
    });
    await lote.commit();
    criados = referencias;
  }

  function conferir(ok, ambiente = {}) {
    const resultado = executar(["--projeto", projeto], ambiente);
    expect(resultado.status).toBe(ok.length === itens.length ? 0 : 1);
    expect(resultado.stderr).toBe("");
    expect(resultado.stdout.trimEnd().split(/\r?\n/)).toEqual(
      itens.map((item) => `${ok.includes(item) ? "OK" : "FALTA"} ${item}`),
    );
  }

  it("enumera todas as pendências no banco vazio", () => {
    conferir([resend], { OMIE_MODO: "   " });
  });

  it("ignora perfis desativados, acessos de outros clientes e vínculos em branco", async () => {
    await preparar({
      "users/teste-sem-acesso": { role: "campo", access_disabled: true },
      "users/teste-um": { role: "cliente", customer_code: "teste-um" },
      "users/teste-dois": { role: "cliente", customer_code: "teste-dois" },
      "users/teste-tres": { role: "cliente", customer_code: "teste-tres" },
      "client_access/teste-um": { modules: ["operacao"] },
      "client_access/teste-dois": { modules: ["financeiro"] },
      "client_access/teste-tres": {
        modules: ["operacao", "financeiro"],
        portal_ativo: false,
      },
      "client_access/teste-sem-usuario": {
        modules: ["operacao", "financeiro"],
      },
      "collaborators/teste": { usuario_uid: " " },
      "price_tables/teste": { nome: "Tabela Sintética" },
    });
    conferir(["Usuário cliente", "Tabelas de preços", resend]);
  });

  it("confere os treze itens sem expor os dados nem alterar os registros", async () => {
    const cliente = {
      customer_code: "teste-aurora",
      nome: "Empresa Sintética Aurora",
      cnpj: "00.000.000/0000-00",
    };
    await preparar({
      ...Object.fromEntries(
        papeis.map((role) => [
          `users/teste-${role}`,
          {
            role,
            email: `${role}@example.invalid`,
            ...(role === "cliente" ? cliente : {}),
          },
        ]),
      ),
      "client_access/teste-aurora": { modules: ["financeiro", "operacao"] },
      "collaborators/teste": { usuario_uid: "teste-campo" },
      "vehicles/teste": { nome: "Veículo Sintético" },
      "lpu_items/teste": { nome: "Serviço Sintético" },
      "price_tables/teste": { nome: "Tabela Sintética" },
    });
    const antes = await db.getAll(...criados);
    conferir(itens, { OMIE_MODO: "modo-sintetico" });
    const depois = await db.getAll(...criados);
    expect(depois.map((doc) => doc.updateTime)).toEqual(
      antes.map((doc) => doc.updateTime),
    );
  });
});
