import { pathToFileURL } from "node:url";

const manifesto = "https://dute-app-368642218894.southamerica-east1.run.app/telas-no-aparelho.json";

export async function verificarVersaoDoPortal(sha, consultar = fetch) {
  if (typeof sha !== "string" || !/^[0-9a-f]{40}$/.test(sha)) {
    throw new Error("A revisão esperada da main é inválida.");
  }
  const resposta = await consultar(manifesto, {
    method: "GET",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(25_000),
  });
  if (!resposta.ok) throw new Error("Não foi possível consultar a versão publicada em homologação.");
  const versao = (await resposta.json())?.versao;
  if (typeof versao !== "string" || !/^[0-9a-f]{7,40}$/.test(versao) || !sha.startsWith(versao)) {
    throw new Error("O portal de homologação ainda não confirmou a revisão desta execução.");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await verificarVersaoDoPortal(process.env.GITHUB_SHA);
}
