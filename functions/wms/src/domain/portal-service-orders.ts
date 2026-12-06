import type {
  DocumentData,
  DocumentSnapshot,
  Firestore,
  Transaction,
} from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import {
  listAuthorizedStocks,
  stockIdOf,
  type StockActor,
} from "./customer-stocks.js";

const numberPattern = /^[0-9]{5,8}-[0-9]{2}$/;
const safeId = (value: unknown): value is string =>
  typeof value === "string" &&
  !!value &&
  !value.includes("/") &&
  value !== "." &&
  value !== "..";
const denied = () =>
  new HttpsError("permission-denied", "Serviço indisponível para esta conta.");

function pick(row: DocumentData | undefined, keys: string[]) {
  return Object.fromEntries(
    keys
      .filter((key) => row?.[key] !== undefined)
      .map((key) => [key, row![key]]),
  );
}
function rows(data: unknown, keys: string[]) {
  return Array.isArray(data) ? data.map((row) => pick(row, keys)) : [];
}

// Os arquivos divulgados são os selecionados na conclusão do serviço. A chave
// completa é reconstruída e conferida no servidor antes de ler o conteúdo.
function proofFiles(row: DocumentData, numero: string): string[] {
  if (
    row.tipo === "vistoria" ||
    !["em_revisao", "revisada"].includes(row.status)
  )
    return [];
  const proof = row.conclusao;
  if (!proof) return [];
  const files = Array.isArray(proof.arquivos_do_final)
    ? proof.arquivos_do_final
    : [];
  const paths = files
    .filter(
      (name: unknown) =>
        typeof name === "string" &&
        /^ft_[a-f0-9]{16}\.(?:jpg|png|webp)$/.test(name),
    )
    .map((name: string) => `os/${numero}/fotos/${name}`);
  const signature = proof.assinatura;
  if (
    proof.aceite === "assinatura" &&
    typeof signature === "string" &&
    signature.startsWith(`os/${numero}/assinatura/`) &&
    /^as_[a-f0-9]{16}\.(?:jpg|png|webp)$/.test(signature.split("/").at(-1)!)
  ) {
    if (signature.split("/").length === 4) paths.push(signature);
  }
  return paths;
}

function portalService(row: DocumentData, numero: string) {
  const proof = row.conclusao;
  const files = proofFiles(row, numero);
  const itemFields = [
    "id",
    "item",
    "descricao",
    "unidade",
    "planejado",
    "quantidade",
    "executado",
  ];
  return {
    ...pick(row, [
      "demanda",
      "customer_code",
      "cliente_nome",
      "tipo",
      "status",
      "edicao",
      "servicos",
    ]),
    id: numero,
    numero,
    janela: pick(row.janela, ["data", "inicio", "fim"]),
    locais: {
      origem: pick(row.locais?.origem, ["nome", "endereco", "complemento"]),
      destino: pick(row.locais?.destino, ["nome", "endereco", "complemento"]),
    },
    equipe: rows(
      Array.isArray(row.equipe)
        ? row.equipe.filter((p) => p?.papel === "motorista")
        : [],
      ["colaborador_id", "nome", "papel"],
    ),
    veiculos: rows(row.veiculos, ["veiculo_id", "placa"]),
    etapas: rows(row.etapas, ["etapa", "instante"]),
    itens: rows(row.itens, itemFields),
    conclusao:
      proof && ["em_revisao", "revisada"].includes(row.status)
        ? {
            ...pick(proof, ["instante", "aceite"]),
            responsavel: pick(proof.responsavel, ["nome", "cargo"]),
            assinatura: files.includes(proof.assinatura)
              ? proof.assinatura
              : null,
            arquivos_do_final: files
              .filter((path) => path.includes("/fotos/"))
              .map((path) => path.split("/").at(-1)),
          }
        : null,
  };
}

async function related(
  tx: Transaction,
  db: Firestore,
  collection: string,
  ids: Iterable<unknown>,
) {
  const keys = [...new Set([...ids].filter(safeId))];
  const result = new Map<string, DocumentData>();
  for (let i = 0; i < keys.length; i += 100) {
    const docs = await tx.getAll(
      ...keys.slice(i, i + 100).map((k) => db.collection(collection).doc(k)),
    );
    for (const doc of docs) if (doc.exists) result.set(doc.id, doc.data()!);
  }
  return result;
}

export async function portalServiceModules(
  tx: Transaction,
  db: Firestore,
  actor: StockActor,
  customer: string,
): Promise<string[]> {
  const [user, access] = await tx.getAll(
    db.collection("users").doc(actor.uid),
    db.collection("client_access").doc(customer),
  );
  const profile = user.data();
  const modules = access.get("modules") ?? ["wms", "financeiro"];
  if (
    profile?.role !== "cliente" ||
    profile.customer_code !== customer ||
    profile.access_disabled === true ||
    profile.directory_hidden === true ||
    access.get("portal_ativo") === false ||
    !Array.isArray(modules)
  )
    throw denied();
  return modules;
}

export async function authorizedPortalServices(
  tx: Transaction,
  db: Firestore,
  actor: StockActor,
  customer: string,
  modules: string[],
  docs: DocumentSnapshot[],
) {
  const own = docs.filter(
    (doc) => doc.exists && doc.get("customer_code") === customer,
  );
  // A ida de um frete legado só tinha referência ao pedido na demanda.
  const parents = await related(
    tx,
    db,
    "demands",
    own
      .filter((doc) => !doc.get("portal_origin"))
      .map((doc) => doc.get("demanda") ?? doc.id.split("-")[0]),
  );
  const classified = own.map((doc) => {
    const row = doc.data()!;
    const parent = parents.get(row.demanda ?? doc.id.split("-")[0]);
    const wms =
      row.portal_origin === "wms" ||
      row.pedido_wms ||
      row.retorno_ao_armazem ||
      parent?.canal === "wms" ||
      parent?.pedido_wms;
    const orderId =
      row.pedido_wms?.order_id ??
      row.retorno_ao_armazem?.order_id ??
      parent?.pedido_wms?.order_id;
    const generic =
      !wms &&
      (row.portal_origin === "operacao" ||
        (!row.portal_origin && parent?.customer_code === customer));
    return { doc, row, wms, orderId, generic };
  });
  const freight = classified.filter((item) => item.wms);
  const stocks =
    freight.length && modules.includes("wms")
      ? new Set(
          (await listAuthorizedStocks(tx, db, actor, customer)).map(
            (s) => s.stock_id,
          ),
        )
      : new Set<string>();
  const orders = stocks.size
    ? await related(
        tx,
        db,
        "orders",
        freight.map((item) => item.orderId),
      )
    : new Map<string, DocumentData>();
  return classified.filter(({ row, wms, orderId, generic }) => {
    if (!wms) return generic;
    const order = orders.get(orderId);
    return (
      !!order &&
      order.customer_code === customer &&
      stocks.has(stockIdOf(order)) &&
      (row.stock_id == null || row.stock_id === stockIdOf(order))
    );
  });
}

export function readPortalServices(
  db: Firestore,
  actor: StockActor,
  customer: string,
  numero?: string,
  path?: string,
) {
  if (
    actor.role !== "cliente" ||
    actor.customer_code !== customer ||
    (numero !== undefined && !numberPattern.test(numero))
  )
    throw denied();
  return db.runTransaction(
    async (tx) => {
      const modules = await portalServiceModules(tx, db, actor, customer);
      if (!modules.includes("operacao")) throw denied();
      const docs = numero
        ? [await tx.get(db.collection("service_orders").doc(numero))]
        : (
            await tx.get(
              db
                .collection("service_orders")
                .where("customer_code", "==", customer),
            )
          ).docs;
      const visible = await authorizedPortalServices(
        tx,
        db,
        actor,
        customer,
        modules,
        docs,
      );
      if (numero && !visible.length) throw denied();
      if (
        path !== undefined &&
        (!numero || !proofFiles(visible[0].row, numero).includes(path))
      )
        throw denied();
      let previsao: string | null = null;
      if (
        numero &&
        !path &&
        process.env.GCLOUD_PROJECT === "dute-homolog" &&
        visible[0].row.status === "em_execucao"
      ) {
        const projection = await tx.get(
          db.collection("client_os_previsao").doc(numero),
        );
        const arrival = projection.get("previsao_chegada");
        if (
          projection.get("customer_code") === customer &&
          typeof arrival === "string" &&
          /^\d{4}-\d{2}-\d{2}T/.test(arrival)
        )
          previsao = arrival;
      }
      return {
        services: visible.map(({ doc, row }) => portalService(row, doc.id)),
        previsao,
      };
    },
    { readOnly: true },
  );
}
