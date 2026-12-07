import {
  equipeComLogin,
  STATUS_QUE_VAO_A_CAMPO,
} from "../../functions/operacao/lib/domain/os.js";
import { operacaoRh } from "./operacao-rh.mjs";

export const DEMO_SEED = "DEMO-seed-homolog";
const codigoIris = "DEMO-IRIS";
const liraId = "col_de00000000000001";
export const CAMINHO_LIRA = `collaborators/${liraId}`;
const ordens = operacaoRh.filter(({ path }) =>
  path.startsWith("service_orders/"),
);

/** Só esta classe leva mensagens de perfil à CLI, sem dados dos documentos. */
export class ErroDePerfis extends Error {}

function garantirVinculoLivre(valor, esperado) {
  if (valor != null && valor !== "" && valor !== esperado) {
    throw new ErroDePerfis(
      "O vínculo de Campo já pertence a outro login ou colaborador.",
    );
  }
}

function edicaoSeguinte(snapshot) {
  const atual = snapshot.get("edicao");
  if (!Number.isSafeInteger(atual) || atual < 1) {
    throw new ErroDePerfis("O cadastro DEMO tem uma edição inválida.");
  }
  return atual + 1;
}

async function conferirUnicidade(tx, db, contas, campo) {
  // O portal isola os dados pelo código do cliente. Outra ficha com o
  // mesmo código tornaria o escopo da conta de demonstração ambíguo.
  for (const chave of ["code", "customer_code"]) {
    const clientes = await tx.get(
      db.collection("customers").where(chave, "==", codigoIris).select(),
    );
    if (clientes.docs.some((doc) => doc.id !== codigoIris)) {
      throw new ErroDePerfis(
        "Outro cadastro utiliza o código do cliente DEMO-IRIS.",
      );
    }
  }
  const emails = new Map(contas.map(({ email, uid }) => [email, uid]));
  const usuarios = await tx.get(
    db
      .collection("users")
      .where("email", "in", [...emails.keys()])
      .select("email"),
  );
  if (usuarios.docs.some((doc) => doc.id !== emails.get(doc.get("email")))) {
    throw new ErroDePerfis("Um e-mail DEMO já pertence a outro perfil do app.");
  }
  for (const [campoDoCadastro, valor] of [
    ["usuario_uid", campo.uid],
    ["usuario_email", campo.email],
  ]) {
    const vinculados = await tx.get(
      db
        .collection("collaborators")
        .where(campoDoCadastro, "==", valor)
        .select(),
    );
    if (vinculados.docs.some((doc) => doc.id !== liraId)) {
      throw new ErroDePerfis(
        "Outra pessoa do cadastro já usa este login de Campo.",
      );
    }
  }
}

function acessoDoCliente(cliente, acesso) {
  if (
    !cliente.exists ||
    cliente.get("demoSeed") !== DEMO_SEED ||
    cliente.get("code") !== codigoIris ||
    cliente.get("customer_code") !== codigoIris
  ) {
    throw new ErroDePerfis(
      "O cadastro DEMO-IRIS precisa existir com o marcador e o código do seed.",
    );
  }
  if (
    acesso.exists &&
    (acesso.get("demoSeed") !== DEMO_SEED ||
      ["customer_id", "customer_code"].some(
        (campo) =>
          acesso.get(campo) != null && acesso.get(campo) !== codigoIris,
      ))
  ) {
    throw new ErroDePerfis(
      "A projeção de acesso existente não pertence ao cliente DEMO-IRIS do seed.",
    );
  }
  const atuais = acesso.get("modules");
  const doCadastro = cliente.get("modules");
  const requeridos = [
    ...new Set([
      ...(Array.isArray(doCadastro) ? doCadastro : []),
      "operacao",
      "financeiro",
    ]),
  ];
  if (
    acesso.exists &&
    acesso.get("customer_id") === codigoIris &&
    acesso.get("customer_code") === codigoIris &&
    acesso.get("portal_ativo") === true &&
    Array.isArray(atuais) &&
    requeridos.every((modulo) => atuais.includes(modulo))
  ) {
    return null;
  }
  return {
    ref: acesso.ref,
    criar: !acesso.exists,
    dados: {
      customer_id: codigoIris,
      customer_code: codigoIris,
      demoSeed: DEMO_SEED,
      portal_ativo: true,
      modules: [
        ...new Set([...(Array.isArray(atuais) ? atuais : []), ...requeridos]),
      ],
    },
  };
}

export async function prepararPerfis(db, contas, { aplicar }) {
  const contaCliente = contas.find(({ role }) => role === "cliente");
  if (contaCliente?.customer_code !== codigoIris)
    throw new ErroDePerfis("O perfil de cliente deve pertencer a DEMO-IRIS.");
  const campo = contas.find(({ role }) => role === "campo");
  const refs = contas.map(({ uid }) => db.doc(`users/${uid}`));
  const clienteRef = db.doc(`customers/${codigoIris}`);
  const acessoRef = db.doc(`client_access/${codigoIris}`);
  const refLira = db.doc(CAMINHO_LIRA);
  const refsDasOs = ordens.map(({ path }) => db.doc(path));

  return db.runTransaction(async (tx) => {
    const snapshots = await tx.getAll(
      ...refs,
      clienteRef,
      acessoRef,
      refLira,
      ...refsDasOs,
    );
    const [cliente, acesso, lira, ...osDoSeed] = snapshots.slice(refs.length);
    const ajusteDeAcesso = acessoDoCliente(cliente, acesso);
    if (!lira.exists || lira.get("demoSeed") !== DEMO_SEED) {
      throw new ErroDePerfis(
        "O colaborador DEMO-Lira de Papel não foi encontrado com o marcador do seed.",
      );
    }
    garantirVinculoLivre(lira.get("usuario_uid"), campo.uid);
    garantirVinculoLivre(lira.get("usuario_email"), campo.email);
    await conferirUnicidade(tx, db, contas, campo);

    const gravacoes = ajusteDeAcesso ? [ajusteDeAcesso] : [];
    for (const [indice, conta] of contas.entries()) {
      const snapshot = snapshots[indice];
      if (snapshot.exists && snapshot.get("demoSeed") !== DEMO_SEED) {
        throw new ErroDePerfis(
          "Um dos UIDs previstos já possui perfil fora do seed.",
        );
      }
      const perfil = {
        nome: conta.nome,
        email: conta.email,
        role: conta.role,
        access_disabled: false,
        demoSeed: DEMO_SEED,
      };
      if (conta.role === "cliente") perfil.customer_code = conta.customer_code;
      if (
        !snapshot.exists ||
        Object.entries(perfil).some(([key, val]) => snapshot.get(key) !== val)
      ) {
        gravacoes.push({
          ref: snapshot.ref,
          criar: !snapshot.exists,
          dados: perfil,
        });
      }
    }

    if (
      lira.get("usuario_uid") !== campo.uid ||
      lira.get("usuario_email") !== campo.email
    ) {
      gravacoes.push({
        ref: lira.ref,
        dados: {
          usuario_uid: campo.uid,
          usuario_email: campo.email,
          edicao: edicaoSeguinte(lira),
        },
      });
    }
    for (const os of osDoSeed) {
      if (!os.exists || !STATUS_QUE_VAO_A_CAMPO.includes(os.get("status")))
        continue;
      const dados = os.data();
      const pessoa =
        Array.isArray(dados.equipe) &&
        dados.equipe.find((p) => p?.colaborador_id === liraId);
      if (!pessoa) continue;
      if (dados.demoSeed !== DEMO_SEED)
        throw new ErroDePerfis(
          "Uma OS prevista para Campo não pertence ao seed.",
        );
      garantirVinculoLivre(pessoa.usuario_uid, campo.uid);
      if (
        dados.equipe.some(
          (p) => p?.colaborador_id !== liraId && p?.usuario_uid === campo.uid,
        )
      ) {
        throw new ErroDePerfis(
          "Outro colaborador da OS já está vinculado ao login de Campo.",
        );
      }
      const equipe = equipeComLogin(
        dados,
        liraId,
        lira.get("usuario_uid"),
        campo.uid,
      );
      if (equipe)
        gravacoes.push({
          ref: os.ref,
          dados: { ...equipe, edicao: edicaoSeguinte(os) },
        });
    }

    if (aplicar) {
      const agora = new Date();
      for (const { ref, criar, dados } of gravacoes) {
        if (criar)
          tx.create(ref, { ...dados, created_at: agora, updated_at: agora });
        else tx.update(ref, { ...dados, updated_at: agora });
      }
    }
    return gravacoes.length;
  });
}
