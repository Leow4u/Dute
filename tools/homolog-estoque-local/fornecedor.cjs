const assert = require("node:assert/strict");

const ORIGIN = "https://dute-app-368642218894.southamerica-east1.run.app";
const timeout = 45_000;

/**
 * Usa a sessão de operação fornecida pelo ensaio. As únicas escritas são as
 * leituras de chegada e de peças na NF sintética. Deixa a guarda pendente.
 */
async function runFornecedor({ page, baseURL, fixture, capture }) {
  assert.equal(
    new URL(baseURL).origin,
    ORIGIN,
    "Origem fora da homologação do ensaio.",
  );
  const { customerCode, customerName = customerCode, fornecedor } = fixture;
  assert.match(customerCode, /^DEMO-LOCAL-[A-Z0-9_-]+$/);
  assert.equal(customerName, customerCode);
  assert.ok(fornecedor, "O fixture precisa da NF sintética do fornecedor.");
  const { receiptId, receiptNumber, invoiceNumber, sku, barcode, boxCodes } =
    fornecedor;
  assert.match(receiptId, /^[\w-]+$/);
  for (const code of [receiptNumber, invoiceNumber, sku, barcode]) {
    assert.ok(
      typeof code === "string" && code.trim(),
      "Identificador da NF ausente.",
    );
  }
  assert.ok(
    Array.isArray(boxCodes) &&
      boxCodes.length === 2 &&
      new Set(boxCodes).size === 2,
  );
  for (const code of boxCodes) {
    assert.ok(
      typeof code === "string" && code.trim() && !/^CX-\d+$/i.test(code),
    );
  }

  const bench = page.getByRole("region", {
    name: "Bancada de conferência",
    exact: true,
  });
  const scanner = bench.getByRole("region", {
    name: "Leitor do recebimento",
    exact: true,
  });
  const field = scanner.locator("#supplier-receipt-scan");
  const toggle = page.locator('[data-cliente-ativo="pronto"]:visible').first();
  const buttonName = "Cliente ativo: " + customerName + ". Trocar cliente";

  async function openReceipt() {
    await page.goto(ORIGIN + "/wms/receber", { waitUntil: "domcontentloaded" });
    assert.equal(new URL(page.url()).origin, ORIGIN);
    await toggle.waitFor({ timeout });
    if ((await toggle.getAttribute("aria-label")) !== buttonName) {
      await toggle.click();
      await page
        .getByRole("menuitem")
        .filter({ has: page.getByText(customerName, { exact: true }) })
        .click({ timeout });
    }
    await page
      .getByRole("button", { name: buttonName, exact: true })
      .first()
      .waitFor({ timeout });
    const open = page.locator(
      '[data-receipt-id="receiving:' + receiptId + '"]',
    );
    await open.waitFor({ timeout });
    assert.equal(
      await open.innerText(),
      "Conferir",
      "A sessão precisa ser de operação.",
    );
    await open.click();
    const header = bench.locator("header").first();
    await header
      .getByText("Conferir recebimento", { exact: true })
      .waitFor({ timeout });
    const title = (await header.locator("p").first().innerText())
      .split(" · ")
      .map((v) => v.trim());
    assert.deepEqual(
      title,
      [receiptNumber, "NF " + invoiceNumber, customerCode],
      "A chegada aberta não coincide com a NF e o cliente sintéticos.",
    );
  }
  async function scan(value) {
    assert.equal(new URL(page.url()).origin, ORIGIN);
    await field.fill(value);
    await field.press("Enter");
  }
  async function confirmLabel(code) {
    await scanner
      .getByRole("listitem")
      .getByText(code, { exact: true })
      .waitFor({ timeout });
  }
  async function openBox(code) {
    await scanner
      .getByText("Etiqueta da caixa a abrir", { exact: true })
      .waitFor({ timeout });
    await scan(code);
    await scanner
      .getByText("Etiqueta da peça", { exact: true })
      .waitFor({ timeout });
    const line = scanner
      .getByRole("listitem")
      .filter({ has: page.getByText(code, { exact: true }) });
    const official = (await line.innerText()).match(/\bCX-\d{6,}\b/)?.[0];
    assert.ok(
      official &&
        (await scanner.getByRole("heading").innerText()).endsWith(official),
      "A conferência abriu uma caixa diferente da etiqueta lida.",
    );
    return official;
  }
  async function quantity() {
    const rows = scanner.locator("li").filter({ has: page.locator("small") });
    const count = await rows.count();
    if (!count) return 0;
    assert.equal(count, 1, "A caixa contém uma linha fora da NF sintética.");
    const value = await rows.locator("strong").innerText();
    assert.match(value, /^\d+ un\.$/);
    return Number.parseInt(value, 10);
  }
  async function switchBox() {
    await scanner
      .getByRole("button", { name: "Trocar caixa", exact: true })
      .click({ timeout });
  }

  await openReceipt();
  const choose = bench.getByRole("button", {
    name: "Conferir com leitor",
    exact: true,
  });
  await scanner.or(choose).first().waitFor({ timeout });
  if (!(await scanner.isVisible())) await choose.click();
  const volumeCount = scanner.getByLabel("Quantidade de caixas no romaneio");
  if (await volumeCount.isVisible()) await volumeCount.fill("2");
  const registered = await scanner.locator("li strong").allTextContents();
  for (const label of registered)
    assert.ok(boxCodes.includes(label), "Volume fora do ensaio nesta chegada.");

  // A NF admite retomada após uma falha no próprio ensaio.
  if (!registered.includes(boxCodes[0])) {
    await scan(boxCodes[0]);
    await confirmLabel(boxCodes[0]);
  }
  let duplicateArrival = false;
  let earlyPieceBlocked = false;
  if (!registered.includes(boxCodes[1])) {
    await scanner
      .getByText("1 de 2 volumes registrados", { exact: true })
      .waitFor({ timeout });
    await scan(boxCodes[0]);
    await scanner.locator('[data-scan-state="duplicate"]').waitFor({ timeout });
    duplicateArrival = true;
    await scan(sku);
    await scanner
      .getByText(
        "Esta é uma etiqueta de peça. Leia a etiqueta do volume do fornecedor.",
        { exact: true },
      )
      .waitFor({ timeout });
    earlyPieceBlocked = true;
    await capture(page, "fornecedor-primeira-caixa", scanner);
    await scan(boxCodes[1]);
    await confirmLabel(boxCodes[1]);
  }
  await scanner
    .getByText("2 de 2 volumes registrados", { exact: true })
    .waitFor({ timeout });
  await capture(page, "fornecedor-volumes", scanner);

  const verified = [];
  for (const [index, label] of boxCodes.entries()) {
    const official = await openBox(label);
    const target = index === 0 ? 2 : 1;
    const current = await quantity();
    assert.ok(
      current <= target,
      "Quantidade previamente lida acima da prevista para a caixa.",
    );
    for (let n = current + 1; n <= target; n++) {
      await scan(index === 0 ? barcode : sku);
      await scanner.getByText(n + " un.", { exact: true }).waitFor({ timeout });
    }
    await capture(page, "fornecedor-pecas-caixa-" + (index + 1), scanner);
    verified.push({
      supplierCode: label,
      officialCode: official,
      counted: target,
    });
    await switchBox();
  }

  // Uma nova navegação descarta o estado React. A prova lê as linhas gravadas
  // no WMS sem concluir a entrada ou movimentar os saldos da outra jornada.
  await openReceipt();
  await scanner
    .getByText("2 de 2 volumes registrados", { exact: true })
    .waitFor({ timeout });
  for (const volume of verified) {
    assert.equal(await openBox(volume.supplierCode), volume.officialCode);
    assert.equal(await quantity(), volume.counted);
    await switchBox();
  }
  return {
    customerCode,
    receiptId,
    invoiceNumber,
    sku,
    volumes: verified,
    duplicateArrival,
    earlyPieceBlocked,
    readBack: true,
    putaway: false,
  };
}

module.exports = { runFornecedor };
