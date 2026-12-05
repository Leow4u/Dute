"use strict";

const { randomUUID } = require("node:crypto");
const { createRequire } = require("node:module");
const path = require("node:path");
const {
  ambienteDoEnsaio,
  contasTemporarias,
} = require("../homolog-estoque-local/contas.cjs");
const wms = createRequire(
  path.resolve(__dirname, "../../functions/wms/package.json"),
);
const { initializeApp, applicationDefault, deleteApp } =
  wms("firebase-admin/app");
const { getFirestore } = wms("firebase-admin/firestore");

const projeto = "dute-homolog";
const cliente = "DEMO-IRIS";
const previaURL =
  "https://southamerica-east1-dute-homolog.cloudfunctions.net/getBillingPreview";
class FalhaDoSmoke extends Error {}

// A própria leitura de uma competência encerrada pode congelar o uso. Escolher
// o mês seguinte garante que as duas leituras seguem abertas até na virada do mês.
function competenciaAberta(agora = new Date()) {
  const mes = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
  }).format(agora);
  const [ano, numero] = mes.split("-").map(Number);
  return new Date(Date.UTC(ano, numero, 1)).toISOString().slice(0, 7);
}

function conferirCadastro(doc) {
  if (
    !doc.exists ||
    doc.get("demoSeed") !== "DEMO-seed-homolog" ||
    doc.get("code") !== cliente ||
    doc.get("customer_code") !== cliente
  ) {
    throw new FalhaDoSmoke(
      "O cliente sintético da carga de homologação precisa estar disponível.",
    );
  }
}

async function conferirPrevia(
  { staff, viewer },
  { transporte = fetch, agora = new Date() } = {},
) {
  const competencia = competenciaAberta(agora);
  async function consultar(token) {
    return transporte(previaURL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ data: { customer_code: cliente, competencia } }),
      signal: AbortSignal.timeout(75_000),
    });
  }
  const resposta = await consultar(staff.token);
  if (!resposta.ok)
    throw new FalhaDoSmoke(
      `A consulta de suporte falhou (HTTP ${resposta.status}).`,
    );
  const { result: previa } = await resposta.json();
  if (
    previa?.competencia !== competencia ||
    previa.status !== "aberto" ||
    typeof previa.review_version !== "string" ||
    !previa.review_version.trim() ||
    !Array.isArray(previa.review_items) ||
    !previa.evidence ||
    typeof previa.evidence !== "object" ||
    Array.isArray(previa.evidence) ||
    previa.emission?.can_emit !== false
  ) {
    throw new FalhaDoSmoke(
      "A prévia publicada não confirmou a revisão e a permissão de consulta esperadas.",
    );
  }
  const recusada = await consultar(viewer.token);
  if (
    recusada.status !== 403 ||
    (await recusada.json()).error?.status !== "PERMISSION_DENIED"
  ) {
    throw new FalhaDoSmoke(
      "O perfil sem acesso administrativo ao faturamento precisa ter a leitura recusada.",
    );
  }
}

async function main() {
  const runId = ambienteDoEnsaio();
  const marcador = `${runId}-${randomUUID()}`;
  const app = initializeApp(
    { projectId: projeto, credential: applicationDefault() },
    "smoke-previa-demo",
  );
  const db = getFirestore(app);
  try {
    conferirCadastro(await db.doc(`customers/${cliente}`).get());
    const papeis = { staff: "suporte", viewer: "interno" };
    const logins = Object.keys(papeis);
    const perfis = logins.map((login) => ({
      login,
      ref: db.doc(`users/DEMO-E2E-${runId}-${login}`),
      email: `demo-local-${runId}-${login}@example.invalid`,
    }));
    const emails = Object.fromEntries(
      perfis.map(({ login, email }) => [login, email]),
    );
    const contas = contasTemporarias({ runId, emails }, logins);
    try {
      const sessoes = await contas.criar();
      const lote = db.batch();
      for (const { login, ref, email } of perfis) {
        lote.create(ref, {
          uid: sessoes[login].uid,
          role: papeis[login],
          email,
          ensaio_faturamento: marcador,
        });
      }
      await lote.commit();
      await conferirPrevia(sessoes);
    } finally {
      try {
        await db.runTransaction(async (tx) => {
          const docs = await tx.getAll(...perfis.map(({ ref }) => ref));
          for (const [i, doc] of docs.entries()) {
            if (
              doc.get("ensaio_faturamento") === marcador &&
              doc.get("uid") === doc.id &&
              doc.get("email") === perfis[i].email
            ) {
              tx.delete(doc.ref);
            }
          }
        });
      } finally {
        await contas.remover();
      }
    }
  } finally {
    await deleteApp(app);
  }
}

if (require.main === module)
  main()
    .then(() => {
      console.log(
        "A prévia do cliente de demonstração confirmou revisão e permissões na homologação.",
      );
    })
    .catch((erro) => {
      // Respostas, credenciais e documentos nunca vão para o log do workflow público.
      console.error(
        erro instanceof FalhaDoSmoke
          ? erro.message
          : "Falha na autenticação, consulta ou limpeza do ensaio de homologação.",
      );
      process.exitCode = 1;
    });
module.exports = { competenciaAberta, conferirCadastro, conferirPrevia };
