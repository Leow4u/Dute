"use strict";

const assert = require("node:assert/strict");

const montagem = { tipo: "montagem", nome: "Montagem", data: "2028-06-15", hora: "08:00", ate: "09:30", observacao: "Preparar o auditório." };
const evento = { tipo: "evento", nome: "Evento", data: "2028-06-16", hora: "14:00", ate: "17:30", observacao: "Receber os participantes." };
const ensaio = { tipo: "outro", nome: "Passagem de som", data: "2028-06-15", hora: "11:00", ate: "11:45", observacao: "Testar os microfones." };
const iniciais = [montagem, evento, ensaio];
const finais = [ensaio, evento];

function dataNaTela(iso) {
  return iso.split("-").reverse().join("/");
}

async function adicionar(page, etapa) {
  await page.getByRole("button", { name: "Adicionar etapa", exact: true }).click();
  const editor = page.getByRole("group", { name: "Nova etapa", exact: true });
  await editor.getByLabel("Tipo de etapa", { exact: true }).selectOption(etapa.tipo);
  if (etapa.tipo === "outro") await editor.getByLabel("Nome da etapa", { exact: true }).fill(etapa.nome);
  await editor.getByPlaceholder("dd/mm/aaaa").fill(dataNaTela(etapa.data));
  await editor.getByLabel(/^Hora d/).fill(etapa.hora);
  await editor.getByLabel(/^Fim d/).fill(etapa.ate);
  await editor.getByLabel(/^Observação d/).fill(etapa.observacao);
  await editor.getByRole("button", { name: "Adicionar ao cronograma" }).click();
  await editor.waitFor({ state: "detached" });
}

async function salvar(page) {
  await page.getByRole("button", { name: "Salvar rascunho", exact: true }).click();
  await page.getByText(/^Salvo \d{2}:\d{2}$/).waitFor({ timeout: 35000 });
}

async function etapasGravadas(ref, cliente, esperadas) {
  const snap = await ref.get();
  assert.equal(snap.get("customer_code"), cliente);
  assert.equal(snap.get("status"), "rascunho");
  const etapas = snap.get("cronograma");
  assert.equal(etapas.length, esperadas.length);
  const ids = etapas.map((etapa, i) => {
    const { tipo, nome, data, hora, ate, observacao } = esperadas[i];
    assert.equal(etapa.tipo, tipo);
    assert.equal(etapa.rotulo, tipo === "outro" ? nome : null);
    assert.deepEqual(etapa.previsto, { data, hora, ate, observacao, local: null });
    assert.equal(etapa.feito, null);
    assert.match(etapa.id, /^mo_[0-9a-f]{8}$/);
    return etapa.id;
  });
  assert.equal(new Set(ids).size, ids.length);
  return ids;
}

async function run(ctx) {
  for (const collection of ["client_events", "client_event_editions", "client_event_prices"]) {
    ctx.trackQuery(collection, "customer_code", ctx.customerCode);
  }
  const nome = "Cronograma de demonstração " + ctx.runId;
  const campos = {
    "#evento-descricao": "Edição de treinamento",
    "#evento-local": "Auditório de demonstração",
    "#evento-endereco": "Rua do Treinamento, 100",
    "#evento-contato": "Equipe de demonstração",
    "#evento-telefone": "(11) 0000-0000",
    "#coleta-onde": "Recepção do centro de treinamento",
    "#coleta-quantidade": "4",
    "#coleta-valor": "R$\u00a01.250,00",
    "#evento-observacoes": "Identificar as caixas no recebimento.",
  };
  let page, url, edicao, ids;
  const criou = await ctx.step("cronograma-criar-etapas-no-portal", async () => {
    page = await ctx.page("store");
    await page.goto(ctx.baseURL + "/portal/eventos/novo");
    await page.getByRole("button", { name: "Adicionar etapa", exact: true }).waitFor();
    assert.equal(await page.getByRole("list", { name: "Etapas do cronograma" }).count(), 0);
    await page.locator("#evento-nome").fill(nome);
    await page.locator("#evento-nome").press("Tab");
    await page.waitForURL(url => url.pathname === "/portal/eventos/edicao" && /^ced_[0-9a-f]{16}$/.test(url.searchParams.get("id") ?? ""), { timeout: 35000 });
    url = page.url();
    edicao = ctx.db.collection("client_event_editions").doc(new URL(url).searchParams.get("id"));
    await page.waitForFunction(valor => document.querySelector("#evento-nome")?.value === valor, nome);
    for (const [campo, valor] of Object.entries(campos)) await page.locator(campo).fill(valor);
    for (const etapa of iniciais) await adicionar(page, etapa);
    await salvar(page);
    ids = await etapasGravadas(edicao, ctx.customerCode, iniciais);
  }, "store");
  if (!criou) return;

  const alterou = await ctx.step("cronograma-reordenar-e-remover", async () => {
    const lista = page.getByRole("list", { name: "Etapas do cronograma" });
    await lista.locator("summary").getByText(ensaio.nome, { exact: true }).click();
    await lista.getByRole("button", { name: "Mover " + ensaio.nome + " para cima" }).click();
    await lista.locator("summary").getByText(montagem.nome, { exact: true }).click();
    await lista.getByRole("button", { name: "Remover " + montagem.nome }).click();
    await salvar(page);
    assert.deepEqual(await etapasGravadas(edicao, ctx.customerCode, finais), [ids[2], ids[1]]);
  }, "store");
  if (!alterou) return;

  await ctx.step("cronograma-reabrir-e-conferir-campos", async () => {
    await page.goto(ctx.baseURL + "/portal/eventos");
    await page.goto(url);
    const lista = page.getByRole("list", { name: "Etapas do cronograma" });
    await lista.waitFor();
    assert.equal(await page.locator("#evento-nome").inputValue(), nome);
    for (const [campo, valor] of Object.entries(campos)) assert.equal(await page.locator(campo).inputValue(), valor);
    const linhas = lista.locator("details");
    assert.equal(await linhas.count(), finais.length);
    for (const [i, etapa] of finais.entries()) {
      const linha = linhas.nth(i);
      await linha.locator("summary").getByText(etapa.nome, { exact: true }).click();
      if (etapa.tipo === "outro") assert.equal(await linha.getByLabel("Nome da etapa", { exact: true }).inputValue(), etapa.nome);
      assert.equal(await linha.getByPlaceholder("dd/mm/aaaa").inputValue(), dataNaTela(etapa.data));
      assert.equal(await linha.getByLabel(/^Hora d/).inputValue(), etapa.hora);
      assert.equal(await linha.getByLabel(/^Fim d/).inputValue(), etapa.ate);
      assert.equal(await linha.getByLabel(/^Observação d/).inputValue(), etapa.observacao);
    }
  }, "store");
}

module.exports = { run };
