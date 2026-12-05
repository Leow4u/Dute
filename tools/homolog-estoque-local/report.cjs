const fs = require("node:fs");
const path = require("node:path");

const STATUS = new Map([
  ["ok", "Passou"],
  ["falhou", "Falhou"],
  ["pendente", "Pendente"],
]);

const LIMITS = [
  "Leitor e impressora físicos precisam de conferência no depósito, com uma caixa, uma peça e a etiqueta impressa.",
  "Os resultados descrevem as contas e os dados de homologação usados no teste. A equipe do BTG deve conferir os perfis e o fluxo com os volumes da operação real.",
  "Para validar o saldo real da loja, a equipe precisa comparar o SKU e o tamanho no depósito correto do Bling, considerando o horário da última leitura.",
];

function safeText(value, fallback = "") {
  if (typeof value !== "string") return fallback;
  // O chamador entrega uma descrição, nunca dumps de requisição ou de sessão.
  // Uma credencial em uma descrição acidental suprime o texto inteiro.
  if (
    /\b(?:bearer|basic)\s+[\w+/=.-]+|(?:authorization|access[_-]?token|refresh[_-]?token|id[_-]?token|client[_-]?secret|password|senha|set-cookie|cookie|api[_-]?key|private[_-]?key|token)["']?\s*[:=]\s*\S|\beyJ[\w-]+\.[\w-]+\.[\w-]+|\b(?:gh[pousr]_|github_pat_|ya29\.|AIza)[\w.-]{8,}|-----BEGIN [\w ]*PRIVATE KEY-----/i.test(
      value,
    )
  ) {
    return "Detalhe protegido.";
  }
  return (
    value
      .replace(/https?:\/\/[^\s<>"']+/gi, (match) => {
        try {
          return new URL(match).origin;
        } catch {
          return "[endereço omitido]";
        }
      })
      .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "[e-mail omitido]")
      .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 1500) || fallback
  );
}

function escapeHTML(text) {
  return text.replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[char],
  );
}

function markdown(text) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[\\|`*_\[\]~]/g, "\\$&");
}

function originOnly(baseURL) {
  try {
    const url = new URL(baseURL);
    if (url.protocol === "https:" || url.protocol === "http:")
      return url.origin;
  } catch {}
  return "Sem endereço";
}

function captureExists(dir, file) {
  if (
    typeof file !== "string" ||
    !/^[\p{L}\d][\p{L}\p{N} ._-]*\.png$/iu.test(file) ||
    file !== path.basename(file) ||
    file.length > 200
  )
    return false;
  const stat = fs.lstatSync(path.join(dir, file), { throwIfNoEntry: false });
  return Boolean(stat?.isFile() && stat.size > 0);
}

const CSS = `
:root{color-scheme:light;font:16px/1.55 Inter,system-ui,sans-serif;color:#1b252c;background:#f3f5f6}
*{box-sizing:border-box}body{max-width:66rem;margin:0 auto;padding:2rem 1rem 4rem}
main{background:#fff;border:1px solid #d3dbe0;padding:clamp(1rem,4vw,3rem);border-radius:12px}
h1,h2{line-height:1.24;letter-spacing:-.02em}h1{margin:0 0 .65rem;font-size:clamp(1.7rem,4vw,2.5rem)}
h2{font-size:1.3rem;margin:2rem 0 .8rem}p,ul,dl,figure{margin:.5rem 0 1rem}a{color:#165394}
dl{display:flex;gap:1rem 2rem;flex-wrap:wrap}dt{font-size:.88rem;color:#46535c}dd{margin:0;overflow-wrap:anywhere}
.outcome{font-weight:650}.notice{padding:.8rem 1rem;background:#fff2d7;border-left:4px solid #875900}
ol{padding:0;list-style:none}ol li{display:grid;grid-template-columns:6rem 1fr;gap:.1rem .8rem;padding:.8rem 0;border-top:1px solid #d8dfe3}
ol p{margin:.2rem 0 0;overflow-wrap:anywhere}.status{font-weight:650}.ok{color:#176045}.falhou{color:#9b242d}.pendente{color:#785309}
figure{margin-bottom:1.5rem}figcaption{font-weight:600;margin-bottom:.5rem}img{display:block;max-width:100%;height:auto;border:1px solid #d3dbe0}
@media(max-width:34rem){ol li{grid-template-columns:1fr}body{padding:.5rem}dl{display:block}dd{margin-bottom:.6rem}}
@media print{body,main{background:#fff;margin:0;padding:0;border:0}figure,ol li{break-inside:avoid}a{color:inherit}}
`;

function writeReport({ dir, runId, baseURL, revision, steps, images = [] }) {
  if (!Array.isArray(steps) || !Array.isArray(images))
    throw new TypeError("Etapas e capturas precisam ser listas.");
  fs.mkdirSync(dir, { recursive: true });
  let failedLogin = false;
  const entries = steps.map((step, index) => {
    if (!step || !STATUS.has(step.status))
      throw new TypeError(`Situação inválida na etapa ${index + 1}.`);
    const name = safeText(step.name, `Etapa ${index + 1}`);
    const detail = safeText(step.detail);
    const authStep =
      /\b(?:login|auth|autentica\w*|entrar|sign.in|iniciar sessao)\b/i.test(
        name.normalize("NFD").replace(/\p{M}/gu, ""),
      );
    if (step.status === "falhou" && (authStep || step.phase === "auth"))
      failedLogin = true;
    return { name, status: step.status, detail };
  });
  const captures = [];
  for (const image of images) {
    if (
      image &&
      captureExists(dir, image.file) &&
      safeText(image.file) === image.file
    ) {
      captures.push({
        file: image.file,
        label: safeText(image.label, image.file),
      });
    }
  }
  const absent = images.length - captures.length;
  const counts = { ok: 0, falhou: 0, pendente: 0 };
  for (const step of entries) counts[step.status]++;
  const total = entries.length;
  const outcome = total
    ? `${total} ${total === 1 ? "etapa registrada" : "etapas registradas"} · ${counts.ok} com êxito · ${counts.falhou} com falha · ${counts.pendente} por verificar.`
    : "Nenhuma asserção registrada.";
  const loginNote = failedLogin
    ? "Houve falha de autenticação. As etapas dependentes dessa sessão que ficaram sem resultado permanecem sem comprovação."
    : "";
  const run = safeText(
    typeof runId === "number" && Number.isSafeInteger(runId)
      ? String(runId)
      : runId,
    "Não informada",
  );
  const meta = [
    ["Execução", run],
    ["Endereço", originOnly(baseURL)],
    ["Revisão", safeText(revision, "Não informada")],
  ];
  const title = "Homologação do depósito local";
  const unavailable = `${absent} ${absent === 1 ? "captura indicada pelo executor está indisponível" : "capturas indicadas pelo executor estão indisponíveis"} neste diretório.`;
  const actionsURL = /^[1-9]\d{0,18}$/.test(run)
    ? `https://github.com/Leow4u/Dute/actions/runs/${run}#artifacts`
    : "https://github.com/Leow4u/Dute/actions/workflows/ensaio-estoque-homolog.yml";
  const html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self' file:; base-uri 'none'; form-action 'none'">
<title>${title}</title><style>${CSS}</style></head><body><main>
<h1>${title}</h1><p class="outcome">${outcome}</p>
<dl>${meta.map(([key, val]) => `<div><dt>${key}</dt><dd>${escapeHTML(val)}</dd></div>`).join("")}</dl>
${loginNote ? `<p class="notice">${loginNote}</p>` : ""}
<h2>Etapas do ensaio</h2>${total ? `<ol>${entries.map((step) => `<li><span class="status ${step.status}">${STATUS.get(step.status)}</span><div><strong>${escapeHTML(step.name)}</strong>${step.detail ? `<p>${escapeHTML(step.detail)}</p>` : ""}</div></li>`).join("")}</ol>` : "<p>O executor não enviou etapas.</p>"}
<h2>Capturas da execução</h2>${captures.length ? captures.map(({ file, label }) => `<figure><figcaption>${escapeHTML(label)}</figcaption><a href="${encodeURIComponent(file)}"><img src="${encodeURIComponent(file)}" alt="${escapeHTML(label)}"></a></figure>`).join("") : "<p>Nenhuma captura disponível.</p>"}
${absent ? `<p>${unavailable}</p>` : ""}
<h2>Validações em operação real</h2><ul>${LIMITS.map((item) => `<li>${item}</li>`).join("")}</ul>
</main></body></html>\n`;
  const lines = [
    `# ${title}`,
    "",
    outcome,
    "",
    ...meta.map(([key, val]) => `- **${key}** — ${markdown(val)}`),
    "",
    ...(loginNote ? [loginNote, ""] : []),
    "## Etapas do ensaio",
    "",
  ];
  if (total) {
    lines.push("| Etapa | Resultado | Evidência |", "| --- | --- | --- |");
    for (const step of entries)
      lines.push(
        `| ${markdown(step.name)} | ${STATUS.get(step.status)} | ${markdown(step.detail)} |`,
      );
  } else {
    lines.push("O executor não enviou etapas.");
  }
  lines.push("", "## Capturas da execução", "");
  if (captures.length) {
    for (const image of captures)
      lines.push(`- ${markdown(image.label)} — \`${image.file}\``);
  } else {
    lines.push("Nenhuma captura disponível.");
  }
  if (absent) lines.push("", unavailable);
  lines.push(
    "",
    "## Validações em operação real",
    "",
    ...LIMITS.map((item) => `- ${item}`),
    "",
    `No GitHub, abra a execução, baixe o artefato em **Artifacts**, extraia o ZIP e abra \`report.html\` com as imagens no mesmo diretório. [GitHub Actions](${actionsURL})`,
    "",
  );
  const htmlPath = path.join(dir, "report.html");
  const summaryPath = path.join(dir, "summary.md");
  fs.writeFileSync(htmlPath, html, "utf8");
  fs.writeFileSync(summaryPath, lines.join("\n"), "utf8");
  return { htmlPath, summaryPath };
}

module.exports = { writeReport };
