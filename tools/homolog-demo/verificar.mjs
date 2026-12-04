#!/usr/bin/env node
// Davi ou Bruno, na raiz do repositório (Node 22.18+):
// node tools/homolog-demo/verificar.mjs --projeto dute-homolog
// Usa a credencial padrão de leitura ou FIRESTORE_EMULATOR_HOST em loopback.

import { createRequire } from "node:module";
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

async function main() {
  const [opcao, projeto, ...extras] = process.argv.slice(2);
  const projetosDoAmbiente = [
    process.env.GCLOUD_PROJECT,
    process.env.GOOGLE_CLOUD_PROJECT,
    process.env.CLOUDSDK_CORE_PROJECT,
  ];
  if (
    opcao !== "--projeto" ||
    projeto !== PROJETO ||
    extras.length ||
    projetosDoAmbiente.some((id) => id && id !== PROJETO)
  ) {
    console.error(
      "Verificação cancelada. Use --projeto dute-homolog com o ambiente apontado para a homologação.",
    );
    return 2;
  }

  const host = process.env.FIRESTORE_EMULATOR_HOST;
  if (host !== undefined) {
    const local = /^(?:127\.0\.0\.1|localhost|\[::1\]):([1-9]\d{0,4})$/.exec(
      host,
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
    const linhas = await verificar(db);
    for (const [rotulo, ok] of linhas)
      console.log(`${ok ? "OK" : "FALTA"} ${rotulo}`);
    return linhas.every(([, ok]) => ok) ? 0 : 1;
  } finally {
    await db.terminate();
  }
}

try {
  process.exitCode = await main();
} catch {
  // Erros do SDK podem conter caminhos de documentos ou detalhes da credencial.
  console.error(
    "Não foi possível concluir a leitura. Confira as dependências do WMS e o acesso ao Firestore.",
  );
  process.exitCode = 2;
}
