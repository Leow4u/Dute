// Publica uma codebase do Cloud Functions em lotes, para não estourar a cota
// de mutação por minuto e por região (HTTP 429 em cloudfunctions.googleapis.com).
//
// A lista sai dos exports do build compilado, no mesmo critério do SDK
// (firebase-functions, extractStack): função com `__endpoint`, grupo é objeto
// simples, e o grupo aninhado entra. O id publicado usa hífen (`grupo-nome`);
// o filtro do `firebase deploy --only` usa ponto (`grupo.nome`). Não consulta
// `firebase functions:list`: function nova no código entra, e function que
// existe no projeto e saiu do código fica de fora da lista.
//
// Ficar de fora não apaga. O deploy nomeia só o que está no código, sem
// `--force`. No modo não interativo, a CLI aborta em vez de apagar quando o
// plano pede exclusão; como a function que saiu do código não entra no
// `--only`, ela nem vai para esse plano e continua publicada até alguém
// apagá-la à mão com `firebase functions:delete`.
//
// Uso, da raiz do repositório:
//
//   node tools/deploy-functions-em-lotes.mjs \
//     --codebase default --projeto "$PROJECT_ID" \
//     --compilar functions/wms --entrada functions/wms/lib/index.js
//
// O predeploy da codebase default chama este arquivo com `--predeploy`. Sem
// DUTE_WMS_JA_COMPILADO=1, ele compila como o `npm run build` de antes.

import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SEGMENTO = /^[A-Za-z][A-Za-z0-9_]*$/;

/**
 * @param {string} texto
 */
export function semAnsi(texto) {
  return texto.replace(/\u001b\[[0-9;]*m/g, "");
}

/**
 * @param {string} saida
 */
export function ehErroDeCota(saida) {
  const limpo = semAnsi(saida);
  return (
    /\b429\b/.test(limpo) ||
    /quota exceeded/i.test(limpo) ||
    /quota metric/i.test(limpo) ||
    /RESOURCE_EXHAUSTED/.test(limpo) ||
    /Exceeded maximum retries while deploying functions/.test(limpo)
  );
}

/**
 * @param {string} filtro
 */
export function validarFiltro(filtro) {
  const partes = filtro.split(".");
  if (partes.length === 0 || partes.some((parte) => !SEGMENTO.test(parte))) {
    throw new Error(`Nome de function inválido para o deploy: ${filtro}`);
  }
}

function ehExtensao(valor) {
  return (
    typeof valor.FIREBASE_EXTENSION_REFERENCE === "string" ||
    typeof valor.FIREBASE_EXTENSION_LOCAL_PATH === "string"
  );
}

function ehGrupo(valor) {
  if (typeof valor !== "object" || valor === null || Array.isArray(valor)) return false;
  if (ehExtensao(valor)) return false;
  const proto = Object.getPrototypeOf(valor);
  return proto === Object.prototype || proto === null;
}

function caminhar(modulo, prefixoId, prefixoFiltro, achadas, vistos) {
  if (typeof modulo !== "object" || modulo === null) return;
  if (vistos.has(modulo)) return;
  vistos.add(modulo);
  for (const nome of Object.keys(modulo)) {
    if (nome === "__esModule") continue;
    const valor = modulo[nome];
    if (typeof valor === "function" && valor.__endpoint && typeof valor.__endpoint === "object") {
      achadas.push({ id: prefixoId + nome, filtro: prefixoFiltro + nome });
    } else if (ehGrupo(valor)) {
      caminhar(valor, `${prefixoId}${nome}-`, `${prefixoFiltro}${nome}.`, achadas, vistos);
    }
  }
}

/**
 * @param {object} modulo exports do build compilado
 * @returns {{ id: string, filtro: string }[]}
 */
export function extrairFunctions(modulo) {
  const achadas = [];
  caminhar(modulo, "", "", achadas, new WeakSet());
  achadas.sort((a, b) => (a.filtro < b.filtro ? -1 : a.filtro > b.filtro ? 1 : 0));
  const vistos = new Set();
  for (const item of achadas) {
    validarFiltro(item.filtro);
    if (vistos.has(item.filtro)) throw new Error(`Function repetida: ${item.filtro}`);
    vistos.add(item.filtro);
  }
  return achadas;
}

/**
 * @param {{ id: string, filtro: string }[]} functions
 * @param {number} tamanho
 */
export function partirEmLotes(functions, tamanho) {
  if (!Number.isInteger(tamanho) || tamanho < 1) {
    throw new Error("O tamanho do lote precisa ser um inteiro maior que zero.");
  }
  const lotes = [];
  for (let i = 0; i < functions.length; i += tamanho) {
    lotes.push(functions.slice(i, i + tamanho));
  }
  return lotes;
}

/**
 * @param {string} codebase
 * @param {{ filtro: string }[]} lote
 */
export function seletorDoLote(codebase, lote) {
  if (!codebase) throw new Error("Falta a codebase.");
  if (!Array.isArray(lote) || lote.length === 0) throw new Error("Lote vazio.");
  return lote.map((item) => `functions:${codebase}:${item.filtro}`).join(",");
}

/**
 * @param {{ projeto: string, seletor: string, binario?: string }} opcoes
 * @returns {string[]}
 */
export function comandoDeDeploy({ projeto, seletor, binario = "firebase" }) {
  if (!projeto || !seletor) throw new Error("Faltam projeto ou seletor.");
  if (projeto.startsWith("-") || /[\s,]/.test(projeto) || seletor.startsWith("-")) {
    throw new Error("Projeto ou seletor inválido.");
  }
  const comando = [binario, "deploy", "--only", seletor, "--project", projeto, "--non-interactive"];
  if (comando.includes("--force")) throw new Error("O deploy não usa --force.");
  return comando;
}

/**
 * @param {string} saida
 * @returns {Set<string>}
 */
export function idsConcluidos(saida) {
  const limpo = semAnsi(saida);
  const ids = new Set();
  const re =
    /functions\[(?:[A-Za-z0-9_-]+:)?([A-Za-z][A-Za-z0-9_-]*)\([^)]*\)][^\n]*(?:Successful (?:create|update) operation|Skipped \(No changes detected\))/g;
  for (const achado of limpo.matchAll(re)) ids.add(achado[1]);
  return ids;
}

/**
 * @param {string} saida
 * @returns {Set<string>}
 */
export function idsComFalha(saida) {
  const limpo = semAnsi(saida);
  const ids = new Set();
  const reMensagem = /Failed to .+? function ([A-Za-z][A-Za-z0-9_-]*) in region [a-z0-9-]+/g;
  for (const achado of limpo.matchAll(reMensagem)) ids.add(achado[1]);
  const reLinha =
    /functions\[(?:[A-Za-z0-9_-]+:)?([A-Za-z][A-Za-z0-9_-]*)\([^)]*\)][^\n]*\bFailed\b/g;
  for (const achado of limpo.matchAll(reLinha)) ids.add(achado[1]);
  const marca = "Functions deploy had errors with the following functions:";
  const indice = limpo.indexOf(marca);
  if (indice >= 0) {
    for (const linha of limpo.slice(indice + marca.length).split("\n")) {
      const achado = linha.match(/^\s*(?:[A-Za-z0-9_-]+:)?([A-Za-z][A-Za-z0-9_-]*)\([^)]*\)\s*$/);
      if (achado) ids.add(achado[1]);
      else if (linha.trim() !== "") break;
    }
  }
  return ids;
}

/**
 * O que ainda precisa de outra tentativa. Function concluída sai; o que o log
 * não marcou continua, para o retry não deixar function de fora.
 *
 * @param {{ id: string }[]} lote
 * @param {string} saida
 */
export function pendentesDoLote(lote, saida) {
  const concluidas = idsConcluidos(saida);
  const falhas = idsComFalha(saida);
  return lote.filter((item) => falhas.has(item.id) || !concluidas.has(item.id));
}

/**
 * @param {number} tentativa tentativa que falhou, começando em 1
 * @param {number} baseSegundos
 */
export function segundosDeBackoff(tentativa, baseSegundos) {
  if (!Number.isInteger(tentativa) || tentativa < 1) {
    throw new Error("A tentativa do backoff começa em 1.");
  }
  if (baseSegundos < 90) throw new Error("O backoff da cota precisa ser de pelo menos 90 segundos.");
  return baseSegundos * tentativa;
}

function lerInteiro(valor, padrao, nome) {
  if (valor === undefined || valor === "") return padrao;
  if (!/^[0-9]+$/.test(String(valor))) throw new Error(`${nome} precisa ser um inteiro.`);
  return Number(valor);
}

/**
 * @param {NodeJS.ProcessEnv} env
 */
export function lerConfiguracao(env) {
  const tamanho = lerInteiro(env.TAMANHO_DO_LOTE, 25, "TAMANHO_DO_LOTE");
  const pausa = lerInteiro(env.PAUSA_ENTRE_LOTES, 80, "PAUSA_ENTRE_LOTES");
  const backoff = lerInteiro(env.PAUSA_RETRY_COTA, 90, "PAUSA_RETRY_COTA");
  const tentativas = lerInteiro(env.TENTATIVAS_DO_LOTE, 3, "TENTATIVAS_DO_LOTE");
  if (tamanho < 1 || tamanho > 100) {
    throw new Error("TAMANHO_DO_LOTE precisa estar entre 1 e 100.");
  }
  if (pausa < 70) throw new Error("PAUSA_ENTRE_LOTES precisa ser de pelo menos 70 segundos.");
  if (backoff < 90) throw new Error("PAUSA_RETRY_COTA precisa ser de pelo menos 90 segundos.");
  if (tentativas < 1 || tentativas > 10) {
    throw new Error("TENTATIVAS_DO_LOTE precisa estar entre 1 e 10.");
  }
  return { tamanho, pausa, backoff, tentativas };
}

/**
 * @param {string[]} argv
 */
export function lerArgumentos(argv) {
  const opcoes = { listar: false, compilar: "", entrada: "", codebase: "default", projeto: "" };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const valor = () => {
      const proximo = argv[i + 1];
      if (!proximo || proximo.startsWith("--")) throw new Error(`Falta o valor de ${arg}.`);
      i += 1;
      return proximo;
    };
    if (arg === "--listar") opcoes.listar = true;
    else if (arg === "--compilar") opcoes.compilar = valor();
    else if (arg === "--entrada") opcoes.entrada = valor();
    else if (arg === "--codebase") opcoes.codebase = valor();
    else if (arg === "--projeto") opcoes.projeto = valor();
    else throw new Error(`Argumento desconhecido: ${arg}`);
  }
  if (!opcoes.entrada) throw new Error("Falta --entrada.");
  if (!opcoes.listar && !opcoes.projeto) throw new Error("Falta --projeto.");
  return opcoes;
}

/**
 * @param {{ jaCompilado: string | undefined, libExiste: boolean }} estado
 */
export function deveCompilarDeNovo({ jaCompilado, libExiste }) {
  return !(jaCompilado === "1" && libExiste);
}

/**
 * @param {{ diretorio: string, env: NodeJS.ProcessEnv, existe: (caminho: string) => boolean, executarBuild: (diretorio: string) => Promise<void> | void }} opcoes
 */
export async function rodarPredeploy({ diretorio, env, existe, executarBuild }) {
  if (!diretorio) throw new Error("O --predeploy precisa do diretório da codebase.");
  const lib = path.join(diretorio, "lib", "index.js");
  if (!deveCompilarDeNovo({ jaCompilado: env.DUTE_WMS_JA_COMPILADO, libExiste: existe(lib) })) {
    return { compilou: false, lib };
  }
  await executarBuild(diretorio);
  return { compilou: true, lib };
}

/**
 * @param {object} opcoes
 */
export async function publicarEmLotes({
  functions,
  codebase,
  projeto,
  tamanho,
  tentativas,
  pausaEntreLotesSegundos,
  backoffSegundos,
  executar,
  dormir,
  registrar = () => {},
}) {
  if (!Array.isArray(functions) || functions.length === 0) {
    throw new Error("Nenhuma function para publicar.");
  }
  if (!Number.isInteger(tentativas) || tentativas < 1) {
    throw new Error("O limite de tentativas precisa ser um inteiro maior que zero.");
  }
  if (backoffSegundos < 90) throw new Error("O backoff da cota precisa ser de pelo menos 90 segundos.");
  if (pausaEntreLotesSegundos < 70) {
    throw new Error("A pausa entre lotes precisa ser de pelo menos 70 segundos.");
  }
  const lotes = partirEmLotes(functions, tamanho);
  for (let indice = 0; indice < lotes.length; indice += 1) {
    let pendentes = lotes[indice];
    let publicou = false;
    for (let tentativa = 1; tentativa <= tentativas; tentativa += 1) {
      const seletor = seletorDoLote(codebase, pendentes);
      const comando = comandoDeDeploy({ projeto, seletor });
      registrar(comando.join(" "));
      registrar(
        `Lote ${indice + 1}/${lotes.length}, tentativa ${tentativa}: ${pendentes.map((item) => item.filtro).join(", ")}`,
      );
      const resultado = await executar({ seletor, lote: pendentes, tentativa, comando });
      if (resultado.codigo === 0) {
        publicou = true;
        break;
      }
      const saida = resultado.saida ?? "";
      const ainda = pendentesDoLote(pendentes, saida);
      if (ainda.length === 0) {
        registrar("O comando saiu com erro, mas todas as functions do lote foram concluídas.");
        publicou = true;
        break;
      }
      pendentes = ainda;
      if (!ehErroDeCota(saida) || tentativa === tentativas) break;
      const espera = segundosDeBackoff(tentativa, backoffSegundos);
      registrar(`Cota de mutação. Nova tentativa de ${pendentes.length} functions em ${espera}s.`);
      await dormir(espera);
    }
    if (!publicou) {
      const restantes = lotes.slice(indice + 1).flat();
      return {
        ok: false,
        lotes: lotes.length,
        pendentes: [...pendentes, ...restantes].map((item) => item.filtro),
      };
    }
    if (indice < lotes.length - 1) {
      registrar(`Pausa de ${pausaEntreLotesSegundos}s antes do próximo lote.`);
      await dormir(pausaEntreLotesSegundos);
    }
  }
  return { ok: true, lotes: lotes.length, pendentes: [] };
}

/**
 * @param {string} diretorio
 */
export function compilarCodebase(diretorio) {
  const resultado = spawnSync("npm", ["run", "build"], {
    cwd: diretorio,
    stdio: "inherit",
    env: process.env,
  });
  if (resultado.error) throw new Error(`Não foi possível compilar ${diretorio}: ${resultado.error.message}`);
  if (resultado.status !== 0) {
    throw new Error(`A compilação de ${diretorio} falhou (código ${resultado.status ?? "sinal"}).`);
  }
}

/**
 * @param {string} arquivo
 */
export async function carregarModulo(arquivo) {
  return import(pathToFileURL(path.resolve(arquivo)).href);
}

/**
 * @param {{ comando: string[] }} pedido
 */
export function executarFirebase({ comando }) {
  return new Promise((resolve) => {
    const filho = spawn(comando[0], comando.slice(1), {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, DUTE_WMS_JA_COMPILADO: "1" },
    });
    let saida = "";
    const guardar = (buf) => {
      const texto = buf.toString();
      saida += texto;
      process.stdout.write(texto);
    };
    filho.stdout.on("data", guardar);
    filho.stderr.on("data", guardar);
    filho.on("error", (erro) => {
      resolve({ codigo: 1, saida: `${saida}\n${erro.message}` });
    });
    filho.on("close", (codigo) => {
      resolve({ codigo: codigo ?? 1, saida });
    });
  });
}

function dormirSegundos(segundos) {
  return new Promise((resolve) => {
    setTimeout(resolve, segundos * 1000);
  });
}

async function principal() {
  try {
    if (process.argv[2] === "--predeploy") {
      const resultado = await rodarPredeploy({
        diretorio: process.argv[3],
        env: process.env,
        existe: existsSync,
        executarBuild: compilarCodebase,
      });
      if (!resultado.compilou) {
        console.log(`Build já feito (${resultado.lib}); o predeploy não repete o tsc.`);
      }
      process.exit(0);
    }

    const opcoes = lerArgumentos(process.argv.slice(2));
    const config = lerConfiguracao(process.env);
    if (opcoes.compilar) compilarCodebase(opcoes.compilar);
    if (!process.env.GCLOUD_PROJECT) process.env.GCLOUD_PROJECT = opcoes.projeto;
    if (!process.env.GOOGLE_CLOUD_PROJECT) process.env.GOOGLE_CLOUD_PROJECT = opcoes.projeto;

    const modulo = await carregarModulo(opcoes.entrada);
    const functions = extrairFunctions(modulo);
    const lotes = partirEmLotes(functions, config.tamanho);
    const pausaTotal = Math.max(lotes.length - 1, 0) * config.pausa;
    console.log(`Functions exportadas (${opcoes.codebase}): ${functions.length}`);
    console.log(
      `Lotes de ${config.tamanho}: ${lotes.length} (${lotes.map((lote) => lote.length).join(", ")}). Pausa entre lotes: ${config.pausa}s (${pausaTotal}s no total, sem contar o deploy nem o retry).`,
    );
    if (functions.length === 0) throw new Error("Nenhuma function exportada no build.");
    if (opcoes.listar) {
      for (const item of functions) console.log(item.filtro);
      process.exit(0);
    }

    const resultado = await publicarEmLotes({
      functions,
      codebase: opcoes.codebase,
      projeto: opcoes.projeto,
      tamanho: config.tamanho,
      tentativas: config.tentativas,
      pausaEntreLotesSegundos: config.pausa,
      backoffSegundos: config.backoff,
      executar: executarFirebase,
      dormir: dormirSegundos,
      registrar: console.log,
    });
    if (!resultado.ok) {
      const msg = `Ficaram sem publicar (${resultado.pendentes.length}): ${resultado.pendentes.join(", ")}`;
      console.error(msg);
      if (process.env.GITHUB_ACTIONS === "true") console.error(`::error::${msg}`);
      process.exit(1);
    }
    process.exit(0);
  } catch (erro) {
    console.error(erro instanceof Error ? erro.message : erro);
    process.exit(1);
  }
}

const esteArquivo = fileURLToPath(import.meta.url);
const executadoDireto = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === esteArquivo;

if (executadoDireto) {
  await principal();
}
