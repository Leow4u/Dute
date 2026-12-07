const PENDENCIA = "dute.portal.bling.autorizacao";

export const CALLBACK_BLING =
  "https://dute-app-368642218894.southamerica-east1.run.app/portal/estoque";
export type SessaoBling = { uid: string; customer: string; stockId: string };
type Tentativa = SessaoBling & { state: string; expiresAt: number };
type Retorno = { state: string; code: string | null; canceled: boolean };

export function autorizacaoBling(value: string): URL {
  const url = new URL(value);
  if (
    url.origin !== "https://bling.com.br" ||
    url.pathname !== "/Api/v3/oauth/authorize" ||
    url.username ||
    url.password ||
    url.hash ||
    url.searchParams.getAll("response_type").length !== 1 ||
    url.searchParams.get("response_type") !== "code" ||
    url.searchParams.getAll("state").length !== 1 ||
    !url.searchParams.get("state") ||
    url.searchParams.getAll("client_id").length !== 1 ||
    !url.searchParams.get("client_id") ||
    url.searchParams.getAll("redirect_uri").length !== 1 ||
    url.searchParams.get("redirect_uri") !== CALLBACK_BLING
  ) {
    throw new Error("Endereço de autorização inválido.");
  }
  return url;
}

export function iniciarAutorizacao(
  sessao: SessaoBling,
  value: string,
  expiresAt: string,
) {
  const url = autorizacaoBling(value);
  const expires = Date.parse(expiresAt);
  if (!Number.isFinite(expires) || expires <= Date.now())
    throw new Error("Autorização expirada.");
  const tentativa: Tentativa = {
    ...sessao,
    state: url.searchParams.get("state")!,
    expiresAt: expires,
  };
  // Só o identificador da tentativa acompanha a saída da guia. O código da volta fica em memória.
  window.sessionStorage.setItem(PENDENCIA, JSON.stringify(tentativa));
  window.location.assign(url.href);
}

let recebido: Retorno | null = null;
export const temRetornoBling = () => recebido !== null;
export function capturarRetornoBling() {
  const url = new URL(window.location.href);
  if (
    url.pathname !== "/portal/estoque" ||
    !(url.searchParams.has("code") || url.searchParams.has("error"))
  )
    return;
  const params = url.searchParams;
  const unique = (name: string) =>
    params.getAll(name).length === 1 ? params.get(name) : null;
  recebido = {
    state: unique("state") || "",
    code: params.has("error") ? null : unique("code"),
    canceled: unique("error") === "access_denied",
  };
  for (const key of [
    "code",
    "state",
    "error",
    "error_description",
    "error_uri",
    "scope",
  ])
    params.delete(key);
  window.history.replaceState(
    window.history.state,
    "",
    url.pathname + url.search + url.hash,
  );
}

export function consumirRetornoBling(sessao: SessaoBling, temAcesso: boolean) {
  const retorno = recebido;
  if (!retorno) return null;
  recebido = null;
  let tentativa: Tentativa | null = null;
  try {
    tentativa = JSON.parse(window.sessionStorage.getItem(PENDENCIA) ?? "null");
    if (tentativa?.state === retorno.state)
      window.sessionStorage.removeItem(PENDENCIA);
  } catch {
    /* Uma guia sem a tentativa original precisa reiniciar a autorização. */
  }
  if (
    !tentativa ||
    !temAcesso ||
    !retorno.state ||
    tentativa.state !== retorno.state ||
    tentativa.uid !== sessao.uid ||
    tentativa.customer !== sessao.customer ||
    tentativa.stockId !== sessao.stockId ||
    !Number.isFinite(tentativa.expiresAt) ||
    tentativa.expiresAt < Date.now()
  )
    return { kind: "invalid" } as const;
  if (retorno.canceled) return { kind: "canceled" } as const;
  if (!retorno.code) return { kind: "invalid" } as const;
  return {
    kind: "authorized",
    code: retorno.code,
    state: retorno.state,
  } as const;
}
