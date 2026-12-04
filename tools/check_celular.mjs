#!/usr/bin/env node
// Smoke do celular na demonstração. Mede overflow horizontal e a rolagem do Campo.
// Playwright vem do diretório isolado do CI (SMOKE_TOOL_DIR).
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const playwrightDir = process.env.SMOKE_TOOL_DIR;
assert(playwrightDir, "Defina SMOKE_TOOL_DIR com o playwright instalado");
const { chromium } = require(path.join(playwrightDir, "node_modules/playwright"));

const LARGURAS = [360, 375, 393, 430];
const PORTAL = ["#/portal", "#/portal/pedidos", "#/portal/estoque", "#/portal/faturas"];
const COORDENACAO = ["#/operacao/hoje", "#/operacao/nova-demanda", "#/operacao/relatorios", "#/operacao/os?numero=90001-01"];

async function estoura(page) {
  return page.evaluate(() => {
    const limite = document.documentElement.clientWidth + 1;
    const pagina = document.documentElement.scrollWidth > limite;
    const itens = [...document.querySelectorAll("body *")]
      .filter((el) => {
        const caixa = el.getBoundingClientRect();
        return caixa.width > 2 && caixa.right > limite && caixa.bottom > 0 && caixa.top < window.innerHeight;
      })
      .slice(0, 6)
      .map((el) => `${el.tagName}.${String(el.className).slice(0, 80)}`);
    return { pagina, itens };
  });
}

async function entrar(page, trecho) {
  await page.goto(process.argv[2] || "http://127.0.0.1:5198/", { waitUntil: "networkidle" });
  const botao = page.getByRole("button", { name: new RegExp(trecho) });
  await botao.click();
  await page.waitForTimeout(800);
}

async function main() {
  const base = process.argv[2];
  const saida = process.argv[3] || "/tmp/celular-smoke";
  assert(base, "Uso: node tools/check_celular.mjs <url> [pasta]");
  await mkdir(saida, { recursive: true });
  const browser = await chromium.launch();
  const falhas = [];
  try {
    for (const largura of LARGURAS) {
      const context = await browser.newContext({ viewport: { width: largura, height: 800 }, serviceWorkers: "block" });
      const page = await context.newPage();
      await entrar(page, "Portal do cliente");
      for (const rota of PORTAL) {
        await page.goto(base.replace(/\/$/, "") + "/" + rota.replace(/^\//, ""), { waitUntil: "domcontentloaded" });
        if (!page.url().includes("#")) await page.evaluate((hash) => { window.location.hash = hash; }, rota);
        await page.waitForTimeout(500);
        const resultado = await estoura(page);
        if (resultado.pagina || resultado.itens.length) falhas.push(`${largura} ${rota} ${JSON.stringify(resultado)}`);
      }
      if (largura === 360 || largura === 393) {
        await page.screenshot({ path: path.join(saida, `portal-${largura}.png`), fullPage: false });
      }
      await context.close();
    }

    const campo = await browser.newContext({ viewport: { width: 390, height: 700 }, serviceWorkers: "block" });
    const pagina = await campo.newPage();
    await pagina.goto(base.replace(/\/$/, "") + "/#/demo/campo", { waitUntil: "domcontentloaded" });
    await pagina.waitForTimeout(600);
    const rolagem = await pagina.evaluate(() => {
      const raiz = document.querySelector("[data-interface-interna='campo']");
      const botao = document.querySelector("[data-barra-da-os] a, [data-barra-da-os] button");
      if (!raiz || !botao) return { ok: false, motivo: "sem campo ou sem barra" };
      const antes = raiz.scrollTop;
      raiz.scrollTop = raiz.scrollHeight;
      const caixa = botao.getBoundingClientRect();
      return {
        ok: raiz.scrollHeight > raiz.clientHeight && raiz.scrollTop > antes && caixa.bottom <= window.innerHeight + 1 && caixa.height >= 44,
        scrollTop: raiz.scrollTop,
        altura: caixa.height,
      };
    });
    if (!rolagem.ok) falhas.push(`campo ${JSON.stringify(rolagem)}`);
    await pagina.screenshot({ path: path.join(saida, "campo-390.png") });
    await campo.close();

    const equipe = await browser.newContext({ viewport: { width: 360, height: 800 }, serviceWorkers: "block" });
    const operacao = await equipe.newPage();
    await entrar(operacao, "Operação Dutelog");
    for (const rota of COORDENACAO) {
      await operacao.evaluate((hash) => { window.location.hash = hash; }, rota);
      await operacao.waitForTimeout(700);
      const resultado = await estoura(operacao);
      if (resultado.pagina || resultado.itens.length) falhas.push(`360 ${rota} ${JSON.stringify(resultado)}`);
    }
    await equipe.close();
    await writeFile(path.join(saida, "resultado.json"), JSON.stringify({ falhas }, null, 2));
  } finally {
    await browser.close();
  }
  if (falhas.length) {
    console.error(falhas.join("\n"));
    process.exit(1);
  }
  console.log("Smoke do celular ok");
}

main().catch((erro) => {
  console.error(erro);
  process.exit(1);
});
