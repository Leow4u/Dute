import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import {
  CompactEncrypt,
  compactDecrypt,
  exportJWK,
  generateKeyPair,
  importJWK,
} from "jose";

const repo = "Leow4u/Dute";
const entrada = "seed-homolog.yml";
const entrega = "entregar-tarifas-recebimento.yml";
const lifetime = 8 * 60 * 1000;
const operation = /^(?:verificar|ativar)-recebimento-homolog$/;
const coordinate = "[A-Za-z0-9_-]{43}";
const algorithm = "ECDH-ES";
const encryption = "A256GCM";

function requireValue(ok, message) {
  if (!ok) throw new Error(message);
}
export function rates(value) {
  requireValue(
    value &&
      typeof value === "object" &&
      Object.keys(value).sort().join(",") === "box_cents,piece_cents" &&
      Object.values(value).every((v) => Number.isSafeInteger(v) && v > 0),
    "Informe os dois valores positivos em centavos no arquivo privado.",
  );
  return { box_cents: value.box_cents, piece_cents: value.piece_cents };
}
function gh(args, input) {
  return execFileSync("gh", args, {
    encoding: "utf8",
    input,
    timeout: 30_000,
    stdio: ["pipe", "pipe", "pipe"],
  }).trim();
}
function api(path) {
  return JSON.parse(gh(["api", `repos/${repo}/${path}`]));
}
function trusted(run, workflow, sha) {
  return (
    run.repository?.full_name === repo &&
    run.head_repository?.full_name === repo &&
    run.path === `.github/workflows/${workflow}` &&
    run.event === "workflow_dispatch" &&
    run.head_branch === "main" &&
    run.head_sha === sha
  );
}
export function eligibleDelivery(run, ctx) {
  return (
    trusted(run, entrega, ctx.sha) &&
    run.display_title === `Recebimento ${ctx.run}-${ctx.attempt}` &&
    run.conclusion === "success" &&
    run.run_attempt === 1 &&
    String(run.actor?.id) === ctx.actor &&
    String(run.triggering_actor?.id) === ctx.actor &&
    Date.parse(run.created_at) >= ctx.opened - 1000
  );
}
export async function newKey() {
  const pair = await generateKeyPair(algorithm, {
    crv: "P-256",
    extractable: true,
  });
  return {
    recipient: await exportJWK(pair.publicKey),
    privateKey: await exportJWK(pair.privateKey),
  };
}
export async function seal(recipient, ctx, values) {
  const key = await importJWK(recipient, algorithm);
  const json = JSON.stringify({
    repo,
    run: ctx.run,
    attempt: ctx.attempt,
    sha: ctx.sha,
    action: ctx.action,
    actor: ctx.actor,
    rates: rates(values),
  });
  return new CompactEncrypt(new TextEncoder().encode(json))
    .setProtectedHeader({ alg: algorithm, enc: encryption })
    .encrypt(key);
}
export async function open(privateKey, ctx, envelope, now = Date.now()) {
  requireValue(
    now >= ctx.opened && now - ctx.opened <= lifetime,
    "A chave do envio expirou.",
  );
  const key = await importJWK(privateKey, algorithm);
  const { plaintext } = await compactDecrypt(envelope, key, {
    keyManagementAlgorithms: [algorithm],
    contentEncryptionAlgorithms: [encryption],
  });
  const data = JSON.parse(new TextDecoder().decode(plaintext));
  requireValue(
    data.repo === repo &&
      ["run", "attempt", "sha", "action", "actor"].every(
        (k) => data[k] === ctx[k],
      ),
    "O envelope pertence a outra execução.",
  );
  return rates(data.rates);
}
function exportRates(value) {
  const json = JSON.stringify(rates(value));
  process.stdout.write(`::add-mask::${json}\n`);
  appendFileSync(
    process.env.GITHUB_ENV,
    `DUTE_HOMOLOG_RECEIPT_RATES=${json}\n`,
  );
}
function runnerPaths() {
  requireValue(
    process.env.GITHUB_REPOSITORY === repo &&
      process.env.GITHUB_REF === "refs/heads/main" &&
      process.env.GITHUB_EVENT_NAME === "workflow_dispatch",
    "Use o despacho protegido da main de homologação.",
  );
  const dir = process.env.RUNNER_TEMP;
  return {
    dir,
    key: join(
      dir,
      `recebimento-${process.env.GITHUB_RUN_ID}-${process.env.GITHUB_RUN_ATTEMPT}.key`,
    ),
    public: join(dir, "destinatario-recebimento.json"),
  };
}
async function prepare() {
  const paths = runnerPaths();
  if (process.env.CONFIGURED_RATES) {
    exportRates(JSON.parse(process.env.CONFIGURED_RATES));
    return;
  }
  const ctx = {
    run: process.env.GITHUB_RUN_ID,
    attempt: process.env.GITHUB_RUN_ATTEMPT,
    sha: process.env.GITHUB_SHA,
    action: process.env.ACAO,
    actor: process.env.GITHUB_ACTOR_ID,
    opened: Date.now(),
  };
  requireValue(operation.test(ctx.action), "Ação de recebimento inválida.");
  const { recipient, privateKey } = await newKey();
  writeFileSync(paths.key, JSON.stringify({ privateKey, ctx }), {
    mode: 0o600,
    flag: "wx",
  });
  writeFileSync(paths.public, JSON.stringify(recipient));
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    `artifact=recebimento-${ctx.action}-${ctx.attempt}-${recipient.x}.${recipient.y}\n`,
  );
}
async function receive() {
  const paths = runnerPaths();
  const { ctx, privateKey } = JSON.parse(readFileSync(paths.key, "utf8"));
  try {
    while (Date.now() - ctx.opened < lifetime) {
      const runs = api(
        `actions/workflows/${entrega}/runs?branch=main&event=workflow_dispatch&head_sha=${ctx.sha}&per_page=100`,
      ).workflow_runs;
      const response = runs.find((run) => eligibleDelivery(run, ctx));
      if (response) {
        const dest = join(paths.dir, `envelope-${ctx.run}-${ctx.attempt}`);
        gh([
          "run",
          "download",
          String(response.id),
          "--repo",
          repo,
          "--name",
          "parametros-cifrados",
          "--dir",
          dest,
        ]);
        const message = readFileSync(join(dest, "envelope.jwe"), "utf8");
        exportRates(await open(privateKey, ctx, message));
        return;
      }
      await delay(5000);
    }
    throw new Error("Tempo de entrega dos parâmetros de recebimento esgotado.");
  } finally {
    rmSync(paths.key, { force: true });
  }
}
// Enviar de um terminal autenticado com gh. O arquivo contém só box_cents e piece_cents.
async function send(id, action, filename, sha) {
  requireValue(
    /^\d+$/.test(id) &&
      operation.test(action) &&
      filename &&
      /^[\da-f]{40}$/.test(sha),
    "Uso: enviar <run-id> <acao> <arquivo-privado.json> <sha-da-main>",
  );
  const value = rates(JSON.parse(readFileSync(filename, "utf8")));
  const until = Date.now() + lifetime;
  while (Date.now() < until) {
    const run = api(`actions/runs/${id}`);
    requireValue(
      trusted(run, entrada, sha) &&
        run.status !== "completed" &&
        String(run.actor?.id) === String(run.triggering_actor?.id),
      "A execução de destino não corresponde ao despacho esperado da main.",
    );
    const pattern = new RegExp(
      `^recebimento-${action}-${run.run_attempt}-(${coordinate})\\.(${coordinate})$`,
    );
    const artifacts = api(
      `actions/runs/${id}/artifacts?per_page=100`,
    ).artifacts;
    const names = artifacts
      .filter(
        (a) => !a.expired && Date.now() - Date.parse(a.created_at) < lifetime,
      )
      .map((a) => pattern.exec(a.name))
      .filter(Boolean);
    requireValue(
      names.length <= 1,
      "Há mais de uma chave para esta tentativa.",
    );
    if (names.length) {
      const [, x, y] = names[0];
      const ctx = {
        run: id,
        attempt: String(run.run_attempt),
        sha,
        action,
        actor: String(run.actor.id),
      };
      const envelope = await seal(
        { kty: "EC", crv: "P-256", x, y },
        ctx,
        value,
      );
      gh(
        ["workflow", "run", entrega, "--repo", repo, "--ref", "main", "--json"],
        JSON.stringify({ execucao: id, tentativa: ctx.attempt, envelope }),
      );
      console.log(`Parâmetros cifrados encaminhados à execução ${id}.`);
      return;
    }
    await delay(4000);
  }
  throw new Error("A execução não publicou uma chave no prazo.");
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const [command, ...args] = process.argv.slice(2);
    if (command === "preparar") await prepare();
    else if (command === "receber") await receive();
    else if (command === "enviar") await send(...args);
    else throw new Error("Comando de recebimento desconhecido.");
  } catch {
    console.error(
      "Falha na entrega dos parâmetros de recebimento. Confira a execução, a revisão, a tentativa e o prazo da chave.",
    );
    process.exitCode = 1;
  }
}
