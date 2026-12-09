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

async function semRolagem(page) {
  return page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
}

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

async function entrar(page, base, trecho) {
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: new RegExp(trecho) }).click();
  await page.waitForURL((url) => url.hash.startsWith("#/"), { timeout: 15000 });
  await page.locator("main").first().waitFor({ state: "visible", timeout: 15000 });
}

async function abrir(page, url) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  // A tela pronta tem main. A demonstração sem o módulo mostra o 404 (h1), e os dois
  // bastam para medir o overflow sem espera fixa.
  await page.locator("main, h1").first().waitFor({ state: "visible", timeout: 15000 });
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
      await entrar(page, base, "Portal do cliente");
      for (const rota of PORTAL) {
        const destino = new URL(base);
        destino.hash = rota;
        await abrir(page, destino.href);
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
    const campoUrl = new URL(base);
    campoUrl.hash = "#/demo/campo";
    await pagina.goto(campoUrl.href, { waitUntil: "domcontentloaded" });
    await pagina.locator("[data-interface-interna='campo']").waitFor({ timeout: 15000 });
    await pagina.locator("[data-barra-da-os]").waitFor({ timeout: 15000 });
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

    const concluida = await browser.newContext({ viewport: { width: 360, height: 800 }, serviceWorkers: "block" });
    const osConcluida = await concluida.newPage();
    const concluidaUrl = new URL(base);
    concluidaUrl.search = "demo=campo";
    concluidaUrl.hash = "#/demo/campo-concluida";
    await osConcluida.goto(concluidaUrl.href, { waitUntil: "domcontentloaded" });
    await osConcluida.getByText("Concluída às").waitFor({ timeout: 15000 });
    const leitura = await osConcluida.evaluate(() => {
      const texto = document.body.innerText;
      return {
        cabe: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        resumo: texto.includes("Concluída às") && texto.includes("Etapas") && texto.includes("Fotos"),
        frase: texto.includes("Registre a primeira etapa antes dos itens") || texto.includes("A OS precisa estar agendada ou em execução para receber foto"),
        foto: texto.includes("Tirar foto"),
      };
    });
    if (!leitura.cabe || !leitura.resumo || leitura.frase || leitura.foto) falhas.push(`campo concluída 360 ${JSON.stringify(leitura)}`);
    await osConcluida.screenshot({ path: path.join(saida, "campo-concluida-360.png") });
    await concluida.close();

    const equipe = await browser.newContext({ viewport: { width: 360, height: 800 }, serviceWorkers: "block" });
    const operacao = await equipe.newPage();
    await entrar(operacao, base, "Operação Dutelog");
    for (const rota of COORDENACAO) {
      const destino = new URL(base);
      destino.hash = rota;
      await abrir(operacao, destino.href);
      const resultado = await estoura(operacao);
      if (resultado.pagina || resultado.itens.length) falhas.push(`360 ${rota} ${JSON.stringify(resultado)}`);
    }
    await equipe.close();

    const wms = await browser.newContext({ viewport: { width: 360, height: 800 }, serviceWorkers: "block" });
    const armazem = await wms.newPage();
    await entrar(armazem, base, "Operação Dutelog");
    const contagem = await wms.newPage();
    // A demo resolve a leitura rapidamente. Mede o main no primeiro render do esqueleto da Contagem.
    await contagem.addInitScript(() => {
      const primeiraLeitura = new MutationObserver(() => {
        const main = document.getElementById("contagem-linha-de-estado")?.closest("main");
        if (!main?.querySelector("[data-esqueleto]")) return;
        window.medidaDaContagem = { area: main.clientWidth, conteudo: main.scrollWidth };
        primeiraLeitura.disconnect();
      });
      primeiraLeitura.observe(document, { childList: true, subtree: true });
    });
    const contagemUrl = new URL(base);
    contagemUrl.hash = "#/wms/contagem";
    for (const largura of [320, 390]) {
      await contagem.setViewportSize({ width: largura, height: 740 });
      await contagem.goto(contagemUrl.href, { waitUntil: "domcontentloaded" });
      const medida = await contagem.waitForFunction(() => window.medidaDaContagem, undefined, { timeout: 15000 });
      const { area, conteudo } = await medida.jsonValue();
      if (area !== largura || conteudo > area) falhas.push(`${largura} contagem carregando: ${conteudo} px em ${area} px`);
      await contagem.goto("about:blank");
    }
    await contagem.close();
    const estoque = new URL(base);
    estoque.hash = "#/estoque";
    await abrir(armazem, estoque.href);
    if (!(await semRolagem(armazem))) falhas.push("360 estoque com rolagem horizontal");
    const trocar = armazem.getByRole("button", { name: /Trocar cliente/ }).last();
    await trocar.click();
    try {
      await armazem.locator("[role=dialog]").waitFor({ timeout: 15000 });
    } catch {
      falhas.push("360 Trocar cliente não abriu");
    }
    await armazem.keyboard.press("Escape");
    const posicoesUrl = new URL(base);
    posicoesUrl.hash = "#/estoque/posicoes";
    await abrir(armazem, posicoesUrl.href);
    await armazem.getByRole("button", { name: "Filtros" }).waitFor({ timeout: 15000 });
    const posicoes = await armazem.evaluate(() => ({
      cabe: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      filtros: document.body.innerText.includes("Filtros"),
      tabela: Boolean(document.querySelector("table")),
    }));
    if (!posicoes.cabe || !posicoes.filtros) falhas.push(`360 posições ${JSON.stringify(posicoes)}`);
    await armazem.screenshot({ path: path.join(saida, "posicoes-360.png") });
    const fichaUrl = new URL(base);
    fichaUrl.search = "demo=ficha";
    fichaUrl.hash = "#/demo/ficha";
    await armazem.goto(fichaUrl.href, { waitUntil: "domcontentloaded" });
    await armazem.getByText("Foto profissional com Agent Dute").first().waitFor({ timeout: 15000 });
    const ficha = await armazem.evaluate(() => ({
      cabe: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      botao: document.body.innerText.includes("Foto profissional com Agent Dute"),
      fechar: Boolean(document.querySelector("[data-fechar-painel]")),
    }));
    if (!ficha.cabe || !ficha.botao || !ficha.fechar) falhas.push(`360 ficha do item ${JSON.stringify(ficha)}`);
    await armazem.screenshot({ path: path.join(saida, "ficha-360.png") });
    await wms.close();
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
