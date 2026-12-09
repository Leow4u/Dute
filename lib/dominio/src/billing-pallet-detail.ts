type PriceRow = {
  id?: unknown;
  item?: unknown;
  grupo?: unknown;
  unidade?: unknown;
  billing_rule?: unknown;
  furniture_pallet_detail?: unknown;
  customer_code?: unknown;
  ativo?: unknown;
  archived?: unknown;
};

function words(value: unknown): string {
  return typeof value === "string"
    ? value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
    : "";
}

export function isLegacyFurniturePieceLine(row: PriceRow): boolean {
  return words(row.item) === "quantidade de moveis armazenados" &&
    /^(?:pecas?|peca s)$/.test(words(row.unidade));
}

export function isStoragePalletLine(row: PriceRow): boolean {
  const name = words(row.item);
  const group = words(row.grupo);
  if (/\b(recebimento|expedicao|transporte|descarga|carga|entrada|saida|inventario|movimentacao)\b/.test(name + " " + group)) return false;
  if (row.billing_rule) return row.billing_rule === "pallet";
  const pallet = /^(?:paletes?|pallets?)$/;
  if (pallet.test(name)) return /^(?:armazenagem|armazenamento)$/.test(group) ||
    /^(?:paletes?|pallets?) (?:mes|mensal)$/.test(words(row.unidade));
  if (/^(?:armazenagem|armazenamento)(?: mensal)?$/.test(name))
    return /^(?:paletes?|pallets?)(?: mes| mensal)?$/.test(words(row.unidade));
  return /^(?:(?:armazenagem|armazenamento|posicao|posicoes)(?: mensal)? (?:de |por |em )?)+(?:paletes?|pallets?)(?: mes| mensal| armazen(?:amento|agem) mensal)?$/.test(name);
}

/** As linhas recebidas já devem estar restritas à tabela de preços do cliente. */
export function supportsFurniturePalletDetail(
  customerCode: string,
  legacyCustomerCode: string,
  scopedRows: readonly PriceRow[] = [],
): boolean {
  const customer = customerCode.trim();
  if (!customer) return false;
  if (legacyCustomerCode && (customer === legacyCustomerCode ||
    customer === `DEMO-${legacyCustomerCode.split(" ")[0]}`)) return true;
  return scopedRows.some(row =>
    (row.customer_code == null || row.customer_code === customer) &&
    row.furniture_pallet_detail === true && row.ativo !== false && row.archived !== true &&
    isStoragePalletLine(row)
  );
}

/** Subconjunto informado na fatura, inclusive zero. O histórico sem o campo não fornece esta medida. */
export function recordedFurniturePalletQty(line: { qtde?: unknown; furniture_pallet_qty?: unknown }): number | undefined {
  const furniture = line.furniture_pallet_qty;
  if (typeof line.qtde !== "number" || !Number.isFinite(line.qtde) ||
      typeof furniture !== "number" || !Number.isSafeInteger(furniture) || furniture < 0 || furniture > line.qtde) return undefined;
  return furniture;
}
