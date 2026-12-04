import { randomBytes } from "node:crypto";

import { applicationDefault } from "firebase-admin/app";

import { PROJECT } from "./runner.mjs";

export class ErroDoCofre extends Error {}

const projeto = `https://secretmanager.googleapis.com/v1/projects/${PROJECT}`;
const segredo = `${projeto}/secrets/DEMO_SENHAS`;

export function clienteSecretManager(
  credencial = applicationDefault(),
  requisitar = fetch,
) {
  async function api(
    url,
    permissao,
    { metodo = "GET", body, esperados = [] } = {},
  ) {
    let token;
    try {
      token = (await credencial.getAccessToken()).access_token;
    } catch {
      throw new ErroDoCofre(
        "Não foi possível autenticar a identidade de homologação para acessar DEMO_SENHAS.",
      );
    }
    let resposta;
    try {
      resposta = await requisitar(url, {
        method: metodo,
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new ErroDoCofre(
        "Falha na comunicação com Secret Manager em dute-homolog. Confira o estado antes de repetir.",
      );
    }
    if (esperados.includes(resposta.status)) return null;
    if (resposta.status === 403) {
      const alvo =
        permissao === "secretmanager.secrets.create"
          ? PROJECT
          : `DEMO_SENHAS de ${PROJECT}`;
      throw new ErroDoCofre(
        `Acesso negado ao Secret Manager. Verifique a permissão ${permissao} em ${alvo}.`,
      );
    }
    if (!resposta.ok)
      throw new ErroDoCofre(
        `Secret Manager recusou a operação em DEMO_SENHAS (HTTP ${resposta.status}).`,
      );
    try {
      const json = await resposta.json();
      if (!json || typeof json !== "object" || Array.isArray(json))
        throw new Error();
      return json;
    } catch {
      throw new ErroDoCofre(
        "Resposta inválida de Secret Manager para DEMO_SENHAS.",
      );
    }
  }

  return {
    async lerUltima() {
      const resposta = await api(
        `${segredo}/versions/latest:access`,
        "secretmanager.versions.access",
        { esperados: [404] },
      );
      if (resposta === null) return null;
      try {
        const base64 = resposta.payload.data;
        const bytes = Buffer.from(base64, "base64");
        if (bytes.toString("base64") !== base64) throw new Error();
        return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        throw new ErroDoCofre(
          "A versão mais recente de DEMO_SENHAS está ilegível.",
        );
      }
    },
    async historicoDeVersoes() {
      const pagina = await api(
        `${segredo}/versions?pageSize=1`,
        "secretmanager.versions.list",
        { esperados: [404] },
      );
      if (pagina === null) return "ausente";
      // O REST pode omitir o array repetido quando está vazio.
      if (pagina.versions !== undefined && !Array.isArray(pagina.versions)) {
        throw new ErroDoCofre(
          "Não foi possível conferir o histórico de DEMO_SENHAS.",
        );
      }
      return pagina.versions?.length ||
        pagina.nextPageToken ||
        Number(pagina.totalSize) > 0
        ? "existente"
        : "vazio";
    },
    async criarSegredo() {
      return (
        (await api(
          `${projeto}/secrets?secretId=DEMO_SENHAS`,
          "secretmanager.secrets.create",
          {
            metodo: "POST",
            body: { replication: { automatic: {} } },
            esperados: [409],
          },
        )) !== null
      );
    },
    async adicionarVersao(texto) {
      await api(`${segredo}:addVersion`, "secretmanager.versions.add", {
        metodo: "POST",
        body: { payload: { data: Buffer.from(texto).toString("base64") } },
      });
    },
  };
}

function lerMapa(texto, contas) {
  const erro = new ErroDoCofre(
    "A versão mais recente de DEMO_SENHAS deve conter o mapa completo de emails DEMO e senhas válidas.",
  );
  let mapa;
  try {
    mapa = JSON.parse(texto);
  } catch {
    throw erro;
  }
  if (
    !mapa ||
    typeof mapa !== "object" ||
    Array.isArray(mapa) ||
    Object.keys(mapa).length !== contas.length
  )
    throw erro;
  for (const { email } of contas) {
    if (
      !Object.hasOwn(mapa, email) ||
      typeof mapa[email] !== "string" ||
      mapa[email].length < 6 ||
      mapa[email].length > 4096
    )
      throw erro;
  }
  return mapa;
}

export async function obterCredenciais(
  client,
  contas,
  { permitirCriacao = false } = {},
) {
  const lerExistentes = async () => {
    const texto = await client.lerUltima();
    return texto === null ? null : lerMapa(texto, contas);
  };
  const existentes = await lerExistentes();
  if (existentes) return existentes;
  if (!permitirCriacao)
    throw new ErroDoCofre(
      "Há contas DEMO existentes sem credenciais recuperáveis em DEMO_SENHAS.",
    );

  const historico = await client.historicoDeVersoes();
  if (historico === "existente") {
    const mapa = await lerExistentes();
    if (mapa) return mapa;
    throw new ErroDoCofre(
      "DEMO_SENHAS tem histórico de versões e a versão mais recente está inacessível.",
    );
  }
  if (historico === "ausente") {
    if (!(await client.criarSegredo())) {
      const mapa = await lerExistentes();
      if (mapa) return mapa;
      throw new ErroDoCofre(
        "Outra execução criou DEMO_SENHAS. Repita após a conclusão.",
      );
    }
  } else if (historico === "vazio") {
    // Inclui a retomada após criar o segredo e falhar antes de publicar a versão.
    const mapa = await lerExistentes();
    if (mapa) return mapa;
  } else {
    throw new ErroDoCofre(
      "Não foi possível conferir o histórico de DEMO_SENHAS.",
    );
  }
  const novas = Object.fromEntries(
    contas.map(({ email }) => [email, randomBytes(32).toString("base64url")]),
  );
  await client.adicionarVersao(JSON.stringify(novas));
  return novas;
}
