import { pathToFileURL } from "node:url";
import { assertHomolog, parseArgs, PROJECT } from "./runner.mjs";

const nomes = {
  owner: "DEMO-Responsável da operação",
  interno: "DEMO-Coordenação interna",
  comercial: "DEMO-Equipe comercial",
  financeiro: "DEMO-Equipe financeira",
  campo: "DEMO-Lira de Papel",
  cliente: "DEMO-Ateliê Íris de Papel",
};
export const contasDemo = Object.entries(nomes).map(([role, nome]) => ({
  uid: `DEMO-usuario-${role}`,
  email: `leonardo+demo.${role}@dutelog.com.br`,
  nome,
  role,
  ...(role === "cliente" ? { customer_code: "DEMO-IRIS" } : {}),
}));

// Não encaminhar mensagens de serviços externos: erros de transporte podem conter a requisição.
class ErroDeUsuarios extends Error {}

function erroDeAcesso(error) {
  return (
    ["auth/insufficient-permission", "PERMISSION_DENIED", 403, 7].includes(
      error?.code,
    ) ||
    /PERMISSION_DENIED|insufficient permission|permission denied/i.test(
      String(error?.message ?? ""),
    )
  );
}

async function buscar(busca) {
  try {
    return await busca();
  } catch (error) {
    if (error.code === "auth/user-not-found") return null;
    if (erroDeAcesso(error)) {
      throw new ErroDeUsuarios(
        "Leitura recusada pelo Firebase Auth. A permissão necessária em dute-homolog é firebaseauth.users.get.",
      );
    }
    throw new ErroDeUsuarios(
      "Falha ao consultar as contas DEMO no Firebase Auth.",
    );
  }
}

async function contaExistente(auth, conta) {
  // O e-mail pode pertencer a outro UID e o UID pode estar ocupado por outro e-mail.
  const porUid = await buscar(() => auth.getUser(conta.uid));
  const porEmail = await buscar(() => auth.getUserByEmail(conta.email));
  for (const usuario of [porUid, porEmail]) {
    if (
      usuario &&
      (usuario.uid !== conta.uid ||
        usuario.email !== conta.email ||
        usuario.displayName !== conta.nome ||
        !usuario.emailVerified ||
        usuario.disabled)
    ) {
      throw new ErroDeUsuarios(
        `Colisão no Firebase Auth para a conta DEMO de papel ${conta.role}. Confira o UID, o e-mail e o cadastro existente.`,
      );
    }
  }
  return Boolean(porUid || porEmail);
}

async function criar(auth, conta) {
  try {
    await auth.createUser({
      uid: conta.uid,
      email: conta.email,
      displayName: conta.nome,
      emailVerified: true,
      disabled: false,
    });
    return true;
  } catch (error) {
    if (
      ["auth/email-already-exists", "auth/uid-already-exists"].includes(
        error.code,
      )
    ) {
      // A criação concorrente só pode ser reaproveitada após a mesma conferência de identidade.
      if (await contaExistente(auth, conta)) return false;
    }
    if (erroDeAcesso(error)) {
      throw new ErroDeUsuarios(
        "Criação recusada pelo Firebase Auth. A permissão necessária em dute-homolog é firebaseauth.users.create.",
      );
    }
    throw new ErroDeUsuarios(
      `Falha ao criar a conta DEMO de papel ${conta.role} no Firebase Auth. A execução pode ser retomada.`,
    );
  }
}

export async function provisionarUsuarios({ auth, db }) {
  const { prepararPerfis } = await import("./perfis.mjs");
  const existentes = new Set();
  for (const conta of contasDemo) {
    if (await contaExistente(auth, conta)) existentes.add(conta.uid);
  }
  await prepararPerfis(db, contasDemo, { aplicar: false });

  let criadas = 0;
  for (const conta of contasDemo) {
    if (!existentes.has(conta.uid) && (await criar(auth, conta))) criadas++;
  }
  await prepararPerfis(db, contasDemo, { aplicar: true });
  return { criadas, existentes: contasDemo.length - criadas };
}

async function main() {
  let dryRun;
  try {
    assertHomolog(process.env);
    const opcoes = parseArgs(process.argv.slice(2));
    if (opcoes.action !== "seed")
      throw new Error(
        "O provisionamento de usuários DEMO não aceita --apagar.",
      );
    dryRun = opcoes.dryRun;
  } catch (error) {
    throw new ErroDeUsuarios(error.message);
  }
  if (dryRun) {
    console.log(
      `Simulação em ${PROJECT}. Contas previstas: ${contasDemo.map(({ email }) => email).join(", ")}.`,
    );
    return;
  }
  if (
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== undefined ||
    process.env.FIRESTORE_EMULATOR_HOST !== undefined
  ) {
    throw new ErroDeUsuarios(
      "O provisionamento pelo workflow exige o Auth e o Firestore de dute-homolog.",
    );
  }

  if (
    process.env.GITHUB_ACTIONS !== "true" ||
    process.env.GITHUB_EVENT_NAME !== "workflow_dispatch" ||
    process.env.GITHUB_WORKFLOW !== "seed-homolog" ||
    process.env.GITHUB_REF !== "refs/heads/main"
  ) {
    throw new ErroDeUsuarios(
      "Para aplicar, use a ação usuarios do workflow manual seed-homolog na main.",
    );
  }

  const { applicationDefault, deleteApp, initializeApp } =
    await import("firebase-admin/app");
  const { getAuth } = await import("firebase-admin/auth");
  const { getFirestore } = await import("firebase-admin/firestore");
  const { ErroDePerfis } = await import("./perfis.mjs");
  const app = initializeApp({
    credential: applicationDefault(),
    projectId: PROJECT,
  });
  try {
    const resultado = await provisionarUsuarios({
      auth: getAuth(app),
      db: getFirestore(app),
    });
    console.log(
      `${PROJECT}: ${resultado.criadas} contas DEMO criadas, ${resultado.existentes} já existentes. Perfis e vínculo da colaboradora DEMO-Lira de Papel conferidos.`,
    );
  } catch (error) {
    if (error instanceof ErroDePerfis) throw new ErroDeUsuarios(error.message);
    if (erroDeAcesso(error) && !(error instanceof ErroDeUsuarios)) {
      throw new ErroDeUsuarios(
        "Acesso recusado pelo Firestore de dute-homolog ao conferir ou gravar os perfis DEMO. Confira as permissões datastore.entities.get, list, create e update.",
      );
    }
    throw error;
  } finally {
    await deleteApp(app);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error) => {
    console.error(
      error instanceof ErroDeUsuarios
        ? error.message
        : "Falha no provisionamento DEMO. Confira a configuração e o acesso ao projeto de homologação.",
    );
    process.exitCode = 1;
  });
}
