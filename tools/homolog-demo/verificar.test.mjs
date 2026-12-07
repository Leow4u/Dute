import { verificarUsuarios } from "./verificar.mjs";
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
    [["--projeto", projeto, "--etapa", "ignorada"], {}],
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

  it.each([undefined, "auth.example.invalid:9099"])(
    "impede misturar um Firestore local com Auth ausente ou externo",
    (host) => {
      const resultado = executar(
        ["--projeto", projeto, "--etapa", "usuarios"],
        {
          FIRESTORE_EMULATOR_HOST: "127.0.0.1:1",
          FIREBASE_AUTH_EMULATOR_HOST: host,
        },
      );
      expect(resultado.status).toBe(2);
      expect(resultado.stdout).toBe("");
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

  it("confere a carga comercial DEMO sem exigir usuários e detecta preços divergentes", async () => {
    const { iris, contratoIris } = await import("./comercial-financeiro.mjs");
    const { catalogoComercial, tabelaIris } = await import("./catalogo.mjs");
    const { DEMO_SEED } = await import("./perfis.mjs");
    await preparar(
      Object.fromEntries(
        [iris, contratoIris, ...catalogoComercial].map(({ path, data }) => [
          path,
          { ...data, demoSeed: DEMO_SEED },
        ]),
      ),
    );
    const args = ["--projeto", projeto, "--etapa", "popular"];
    const ok = executar(args);
    expect(ok.status).toBe(0);
    expect(ok.stdout).not.toContain(iris.data.document);
    await db.doc(`price_tables/${tabelaIris.id}`).update({ precos: {} });
    const divergente = executar(args);
    expect(divergente.status).toBe(1);
    expect(divergente.stdout).toContain("FALTA Tabela de preços");
  });

  it("confere as seis contas DEMO, seus perfis, o portal de Íris e o vínculo de Campo", async () => {
    const { contasDemo } = await import("./usuarios.mjs");
    const { CAMINHO_LIRA, DEMO_SEED } = await import("./perfis.mjs");
    const campo = contasDemo.find(({ role }) => role === "campo");
    const cliente = contasDemo.find(({ role }) => role === "cliente");
    const comercial = contasDemo.find(({ role }) => role === "comercial");
    expect(contasDemo.map(({ role, email }) => [role, email]).sort()).toEqual(
      papeis
        .map((role) => [role, `leonardo+demo.${role}@dutelog.com.br`])
        .sort(),
    );
    const caminhoAcesso = "client_access/DEMO-IRIS";
    const rotuloPortal = "Portal DEMO-IRIS ativo com Operação e Financeiro";
    await preparar({
      ...Object.fromEntries(
        contasDemo.map((conta) => [
          `users/${conta.uid}`,
          { ...conta, demoSeed: DEMO_SEED, access_disabled: false },
        ]),
      ),
      [caminhoAcesso]: {
        demoSeed: DEMO_SEED,
        portal_ativo: true,
        modules: ["operacao", "financeiro"],
      },
      [CAMINHO_LIRA]: {
        demoSeed: DEMO_SEED,
        usuario_uid: campo.uid,
        usuario_email: campo.email,
      },
    });
    const users = contasDemo.map(({ uid, email }) => ({
      uid,
      email,
      disabled: false,
      emailVerified: true,
    }));
    const auth = { getUsers: vi.fn(async () => ({ users })) };
    const conferidos = await verificarUsuarios(db, auth);
    expect(conferidos.every(([, ok]) => ok)).toBe(true);
    expect(auth.getUsers).toHaveBeenCalledWith(
      contasDemo.map(({ uid }) => ({ uid })),
    );
    const acesso = db.doc(caminhoAcesso);
    for (const modules of [["operacao"], ["financeiro"]]) {
      await acesso.update({ modules });
      expect(await verificarUsuarios(db, auth)).toContainEqual([
        rotuloPortal,
        false,
      ]);
    }
    await acesso.update({
      modules: ["operacao", "financeiro"],
      portal_ativo: false,
    });
    await db.doc(`users/${comercial.uid}`).update({ role: "interno" });
    users.find(({ uid }) => uid === campo.uid).emailVerified = false;
    await db
      .doc(`users/${cliente.uid}`)
      .update({ customer_code: "DEMO-OUTRO" });
    await db.doc(CAMINHO_LIRA).update({ usuario_uid: cliente.uid });
    const falhas = (await verificarUsuarios(db, auth)).filter(([, ok]) => !ok);
    expect(falhas.map(([rotulo]) => rotulo)).toEqual(
      expect.arrayContaining([
        rotuloPortal,
        "Conta e perfil DEMO de comercial",
        "Conta e perfil DEMO de campo",
        "Conta e perfil DEMO de cliente",
        "Colaborador DEMO vinculado à conta de campo",
      ]),
    );
  });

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
