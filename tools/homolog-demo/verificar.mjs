#!/usr/bin/env node
// Davi ou Bruno, na raiz do repositório (Node 22.18+):
// node tools/homolog-demo/verificar.mjs --projeto dute-homolog
// Usa a credencial padrão de leitura ou FIRESTORE_EMULATOR_HOST em loopback.

import { createRequire } from "node:module";
import { isDeepStrictEqual } from "node:util";
import { segredosDoResend } from "../../functions/operacao/src/domain/avisos.ts";

const PROJETO = "dute-homolog";
const PAPEIS = [
  "owner",
  "comercial",
  "interno",
  "financeiro",
  "campo",
  "cliente",
];

async function verificar(db) {
  const existe = async (colecao) =>
    !(await db.collection(colecao).select().limit(1).get()).empty;
  const [usuarios, acessos, colaboradores, veiculo, itens, tabelas] =
    await Promise.all([
      db
        .collection("users")
        .where("role", "in", PAPEIS)
        .select("role", "access_disabled", "customer_code")
        .get(),
      db
        .collection("client_access")
        .where("modules", "array-contains", "operacao")
        .select("modules", "portal_ativo")
        .get(),
      db
        .collection("collaborators")
        .where("usuario_uid", ">", "")
        .select("usuario_uid")
        .get(),
      existe("vehicles"),
      existe("lpu_items"),
      existe("price_tables"),
    ]);

  const papeis = new Set();
  const clientes = new Set();
  for (const doc of usuarios.docs) {
    const { role, access_disabled, customer_code } = doc.data();
    if (access_disabled === true) continue;
    papeis.add(role);
    if (role === "cliente" && typeof customer_code === "string")
      clientes.add(customer_code.trim());
  }
  const portal = acessos.docs.some(
    (doc) =>
      clientes.has(doc.id) &&
      doc.get("portal_ativo") !== false &&
      doc.get("modules").includes("financeiro"),
  );
  const vinculo = colaboradores.docs.some((doc) => {
    const uid = doc.get("usuario_uid");
    return typeof uid === "string" && uid.trim().length > 0;
  });

  return [
    ...PAPEIS.map((papel) => [`Usuário ${papel}`, papeis.has(papel)]),
    ["Cliente com Operação e Financeiro no portal", portal],
    ["Colaborador com usuário vinculado", vinculo],
    ["Veículo cadastrado", veiculo],
    ["Itens da LPU", itens],
    ["Tabelas de preços", tabelas],
    ["OMIE_MODO no ambiente local", Boolean(process.env.OMIE_MODO?.trim())],
    [
      "Segredo do Resend declarado na Operação",
      segredosDoResend(PROJETO).includes("RESEND_API_KEY"),
    ],
  ];
}

// As conferências por etapa leem os caminhos do próprio manifesto para que
// cadastros de outras equipes não façam uma demonstração incompleta passar.
async function verificarPopular(db) {
  const { tabelaIris, itensIris } = await import("./catalogo.mjs");
  const { iris, contratoIris } = await import("./comercial-financeiro.mjs");
  const { DEMO_SEED } = await import("./perfis.mjs");
  const [cliente, contrato, tabela, ...itens] = await db.getAll(
    db.doc(iris.path),
    db.doc(contratoIris.path),
    db.doc(`price_tables/${tabelaIris.id}`),
    ...itensIris.map(({ id }) => db.doc(`lpu_items/${id}`)),
  );
  const cnpj = (valor) =>
    typeof valor === "string" ? valor.replace(/\D/g, "") : "";
  return [
    [
      "CNPJ do cliente DEMO-IRIS",
      cliente.get("demoSeed") === DEMO_SEED &&
        cnpj(cliente.get("document")) === cnpj(iris.data.document),
    ],
    [
      "Contrato DEMO-IRIS",
      contrato.get("demoSeed") === DEMO_SEED &&
        contrato.get("customer_code") === "DEMO-IRIS" &&
        contrato.get("id") === contratoIris.data.id,
    ],
    [
      "Tabela de preços ativa do cliente DEMO-IRIS",
      tabela.get("demoSeed") === DEMO_SEED &&
        tabela.get("contract_id") === contratoIris.data.id &&
        [
          "customer_code",
          "status",
          "vigente_de",
          "vigente_ate",
          "moeda",
          "validade_dias",
        ].every((campo) => tabela.get(campo) === tabelaIris[campo]) &&
        isDeepStrictEqual(tabela.get("precos"), tabelaIris.precos),
    ],
    [
      "Itens da LPU da tabela DEMO",
      itens.every(
        (item) =>
          item.get("demoSeed") === DEMO_SEED &&
          item.get("ativo") === true &&
          item.get("orcavel") === true &&
          item.get("origem_tabela_id") === tabelaIris.id,
      ),
    ],
  ];
}

export async function verificarUsuarios(db, auth) {
  const { contasDemo } = await import("./usuarios.mjs");
  const { CAMINHO_LIRA, DEMO_SEED } = await import("./perfis.mjs");
  const campo = contasDemo.find((conta) => conta.role === "campo");
  const cliente = contasDemo.find((conta) => conta.role === "cliente");
  const [identidades, documentos] = await Promise.all([
    auth.getUsers(contasDemo.map(({ uid }) => ({ uid }))),
    db.getAll(
      db.doc(CAMINHO_LIRA),
      db.doc(`client_access/${cliente.customer_code}`),
      ...contasDemo.map(({ uid }) => db.doc(`users/${uid}`)),
    ),
  ]);
  const [lira, acesso, ...perfis] = documentos;
  const modulos = acesso.get("modules");
  return [
    ...contasDemo.map((conta, index) => {
      const usuario = identidades.users.find(({ uid }) => uid === conta.uid);
      const perfil = perfis[index];
      return [
        `Conta e perfil DEMO de ${conta.role}`,
        usuario?.email === conta.email &&
          usuario.emailVerified === true &&
          usuario.disabled === false &&
          perfil.get("demoSeed") === DEMO_SEED &&
          perfil.get("role") === conta.role &&
          perfil.get("email") === conta.email &&
          perfil.get("access_disabled") === false &&
          (perfil.get("customer_code") ?? null) ===
            (conta.customer_code ?? null),
      ];
    }),
    [
      "Portal DEMO-IRIS ativo com Operação e Financeiro",
      acesso.get("demoSeed") === DEMO_SEED &&
        acesso.get("portal_ativo") === true &&
        Array.isArray(modulos) &&
        modulos.includes("operacao") &&
        modulos.includes("financeiro"),
    ],
    [
      "Colaborador DEMO vinculado à conta de campo",
      lira.get("demoSeed") === DEMO_SEED &&
        lira.get("usuario_uid") === campo.uid &&
        lira.get("usuario_email") === campo.email,
    ],
  ];
}

async function conferirEtapa(db, etapa, requireWms) {
  if (etapa === "popular") return verificarPopular(db);
  if (etapa !== "usuarios") return verificar(db);
  const { initializeApp, deleteApp } = requireWms("firebase-admin/app");
  const { getAuth } = requireWms("firebase-admin/auth");
  const app = initializeApp({ projectId: PROJETO });
  try {
    return await verificarUsuarios(db, getAuth(app));
  } finally {
    await deleteApp(app);
  }
}

async function main() {
  const [opcao, projeto, ...extras] = process.argv.slice(2);
  const etapa = extras[1];
  const projetosDoAmbiente = [
    process.env.PROJECT_ID,
    process.env.FIREBASE_PROJECT_ID,
    process.env.GCP_PROJECT,
    process.env.CLOUDSDK_PROJECT,
    process.env.GCLOUD_PROJECT,
    process.env.GOOGLE_CLOUD_PROJECT,
    process.env.CLOUDSDK_CORE_PROJECT,
  ];
  if (
    opcao !== "--projeto" ||
    projeto !== PROJETO ||
    (extras.length > 0 &&
      (extras.length !== 2 ||
        extras[0] !== "--etapa" ||
        !["popular", "usuarios"].includes(etapa))) ||
    projetosDoAmbiente.some((id) => id && id !== PROJETO)
  ) {
    console.error(
      "Verificação cancelada. Use --projeto dute-homolog com o ambiente apontado para a homologação.",
    );
    return 2;
  }

  const host = process.env.FIRESTORE_EMULATOR_HOST;
  const hostAuth = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  if (
    etapa === "usuarios" &&
    (host === undefined) !== (hostAuth === undefined)
  ) {
    console.error(
      "Verificação cancelada. Use os dois emuladores locais para a etapa usuarios.",
    );
    return 2;
  }
  const hosts = etapa === "usuarios" ? [host, hostAuth] : [host];
  for (const endereco of hosts.filter((valor) => valor !== undefined)) {
    const local = /^(?:127\.0\.0\.1|localhost|\[::1\]):([1-9]\d{0,4})$/.exec(
      endereco,
    );
    if (!local || Number(local[1]) > 65535) {
      console.error(
        "Verificação cancelada. O emulador precisa de um endereço local com porta válida.",
      );
      return 2;
    }
    process.env.METADATA_SERVER_DETECTION = "none";
  }

  const requireWms = createRequire(
    new URL("../../functions/wms/package.json", import.meta.url),
  );
  const { Firestore } = requireWms("firebase-admin/firestore");
  const db = new Firestore({ projectId: PROJETO });
  try {
    const linhas = await conferirEtapa(db, etapa, requireWms);
    for (const [rotulo, ok] of linhas)
      console.log(`${ok ? "OK" : "FALTA"} ${rotulo}`);
    return linhas.every(([, ok]) => ok) ? 0 : 1;
  } finally {
    await db.terminate();
  }
}

if (import.meta.main) {
  try {
    process.exitCode = await main();
  } catch {
    // Erros do SDK podem conter caminhos de documentos ou detalhes da credencial.
    console.error(
      "Não foi possível concluir a leitura. Confira as dependências e o acesso de leitura no projeto de homologação.",
    );
    process.exitCode = 2;
  }
}
