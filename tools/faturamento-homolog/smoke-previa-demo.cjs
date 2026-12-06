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
const clienteLegado = "DEMO-BTG";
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

function consultarPrevia(token, customerCode, competencia, transporte) {
  return transporte(previaURL, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      data: { customer_code: customerCode, competencia },
    }),
    signal: AbortSignal.timeout(75_000),
  });
}

async function lerPreviaAberta(token, customerCode, competencia, transporte) {
  const resposta = await consultarPrevia(
    token,
    customerCode,
    competencia,
    transporte,
  );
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
  return previa;
}

async function conferirPrevia(
  { staff, viewer },
  { transporte = fetch, agora = new Date() } = {},
) {
  const competencia = competenciaAberta(agora);
  await lerPreviaAberta(staff.token, cliente, competencia, transporte);
  const recusada = await consultarPrevia(
    viewer.token,
    cliente,
    competencia,
    transporte,
  );
  if (
    recusada.status !== 403 ||
    (await recusada.json()).error?.status !== "PERMISSION_DENIED"
  ) {
    throw new FalhaDoSmoke(
      "O perfil sem acesso administrativo ao faturamento precisa ter a leitura recusada.",
    );
  }
}

const camposDaLpu = [
  "id",
  "item",
  "grupo",
  "unidade",
  "billing_rule",
  "furniture_pallet_detail",
  "ativo",
  "archived",
];

function identificarCadastro(
  docs,
  { isStoragePalletLine, isLegacyFurniturePieceLine },
) {
  const posicoes = [],
    antigas = new Set();
  let filhoAtivo = false;
  for (const doc of docs) {
    const row = Object.fromEntries(
      camposDaLpu.map((field) => [field, doc.get(field)]),
    );
    const id = String(row.id ?? doc.id),
      ativo = row.ativo !== false && row.archived !== true;
    if (isLegacyFurniturePieceLine(row)) {
      antigas.add(id);
      if (ativo) filhoAtivo = true;
    } else if (ativo && isStoragePalletLine(row)) {
      posicoes.push({ ...row, id });
    }
  }
  const configuradas = posicoes.filter(
    (row) => row.furniture_pallet_detail === true,
  );
  const marcadas = posicoes.filter((row) => row.billing_rule === "pallet");
  const pais = configuradas.length
    ? configuradas
    : marcadas.length
      ? marcadas
      : posicoes;
  if (pais.length > 1 || antigas.has(pais[0]?.id)) {
    throw new FalhaDoSmoke(
      "A posição geral de pallet está ambígua no cadastro de demonstração.",
    );
  }
  return { antigas, posicao: pais[0]?.id, filhoAtivo };
}

async function conferirPreviaLegada(
  staff,
  docs,
  { transporte = fetch, agora = new Date() } = {},
) {
  const classificacao =
    await import("../../lib/dominio/src/billing-pallet-detail.ts");
  const cadastro = identificarCadastro(docs, classificacao);
  // Node 22 da Actions lê esta constante de módulo TypeScript apagável. Assim
  // o smoke sem segredo não depende do build do WMS nem duplica o código legado.
  const conta = cadastro.posicao
    ? clienteLegado
    : (await import("../../functions/wms/src/domain/billing-scope.ts"))
        .LEGACY_BILLING_CUSTOMER;
  const previa = await lerPreviaAberta(
    staff.token,
    conta,
    competenciaAberta(agora),
    transporte,
  );
  const linhas = (previa.grupos ?? []).flatMap((grupo) => grupo.itens ?? []);
  const candidatos = linhas.filter(classificacao.isStoragePalletLine);
  const detalhadas = candidatos.filter((row) =>
    Object.hasOwn(row, "furniture_pallet_qty"),
  );
  const pais = detalhadas.length ? detalhadas : candidatos;
  const posicao =
    cadastro.posicao ??
    (pais.length === 1 && pais[0].price_list_id != null
      ? String(pais[0].price_list_id)
      : null);
  if (!posicao)
    throw new FalhaDoSmoke(
      "Ensaio inconclusivo. Não foi possível identificar uma posição geral de pallet no cadastro de demonstração nem na prévia da conta legada.",
    );
  const antigas = cadastro.posicao ? cadastro.antigas : new Set();
  const idsAntigos = (row) =>
    antigas.has(String(row.price_list_id)) ||
    classificacao.isLegacyFurniturePieceLine(row);
  if (linhas.some(idsAntigos) || previa.review_items.some(idsAntigos)) {
    throw new FalhaDoSmoke(
      "A quantidade legada de móveis ainda aparece como serviço na prévia ou na revisão.",
    );
  }
  const idsDasLinhas = new Set(linhas.map((row) => String(row.price_list_id)));
  if (
    previa.review_items.some(
      (row) => !idsDasLinhas.has(String(row.price_list_id)),
    )
  ) {
    throw new FalhaDoSmoke(
      "A revisão contém um identificador sem serviço na prévia.",
    );
  }
  const daPosicao = (row) => String(row.price_list_id) === posicao;
  const campo = "furniture_pallet_qty";
  const [posicoes, revisoes] = [linhas, previa.review_items].map((rows) =>
    rows.filter(daPosicao),
  );
  if (
    posicoes.length !== 1 ||
    revisoes.length !== 1 ||
    [linhas, previa.review_items].some((rows) =>
      rows.some((row) => !daPosicao(row) && Object.hasOwn(row, campo)),
    )
  ) {
    throw new FalhaDoSmoke(
      "A prévia deve apresentar o detalhamento dos móveis somente no serviço de posição de pallet.",
    );
  }
  const linha = posicoes[0],
    revisao = revisoes[0],
    moveis = linha[campo];
  if (
    !Object.hasOwn(linha, campo) ||
    !Object.hasOwn(revisao, campo) ||
    moveis !== revisao[campo] ||
    !(
      moveis === null ||
      (Number.isSafeInteger(moveis) &&
        moveis >= 0 &&
        Number.isFinite(linha.qtde) &&
        moveis <= linha.qtde)
    )
  ) {
    throw new FalhaDoSmoke(
      "O detalhamento de pallets de móveis está ausente, inválido ou difere entre o fechamento e a revisão.",
    );
  }
  if (!cadastro.posicao)
    return "Prévia da conta legada de homologação conferida.";
  return cadastro.filhoAtivo
    ? "Prévia da demonstração com cadastro legado ativo conferida."
    : "Prévia da demonstração com cadastro já corrigido conferida.";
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
      const lpu = await db
        .collection("billing_price_list")
        .where("customer_code", "==", clienteLegado)
        .select(...camposDaLpu)
        .get();
      console.log(await conferirPreviaLegada(sessoes.staff, lpu.docs));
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
        "As prévias de homologação confirmaram a revisão, as permissões e o detalhamento dos móveis no serviço de pallet.",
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
module.exports = {
  competenciaAberta,
  conferirCadastro,
  conferirPrevia,
  conferirPreviaLegada,
};
