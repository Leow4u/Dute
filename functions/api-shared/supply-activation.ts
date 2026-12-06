import type { DocumentData } from "firebase-admin/firestore";

type HistoricalLine = {
  document_id: string;
  auto_source: string | null;
  unidade: string | null;
  source: "abastecimento_sp" | "abastecimento_rj";
};

type SupplyActivation = {
  effective_month: string;
  previous_policy: DocumentData | null;
  lines: HistoricalLine[];
  inherited_sources: string[];
};

export function readSupplyActivation(
  config: DocumentData | undefined,
): SupplyActivation | null {
  const activation = config?.supply_activation;
  if (activation == null) return null;
  if (
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(activation.effective_month) ||
    !(
      activation.previous_policy === null ||
      (typeof activation.previous_policy === "object" &&
        !Array.isArray(activation.previous_policy))
    ) ||
    !Array.isArray(activation.lines) ||
    !Array.isArray(activation.inherited_sources)
  ) {
    throw new Error("Configuração de vigência do abastecimento inválida.");
  }
  const lines: HistoricalLine[] = activation.lines;
  const ids = new Set<string>();
  for (const line of lines) {
    if (
      !line ||
      typeof line.document_id !== "string" ||
      !line.document_id.trim() ||
      line.document_id.includes("/") ||
      ids.has(line.document_id) ||
      !["abastecimento_sp", "abastecimento_rj"].includes(line.source) ||
      !(line.auto_source === null || typeof line.auto_source === "string") ||
      !(line.unidade === null || typeof line.unidade === "string")
    ) {
      throw new Error("Histórico de linhas de abastecimento inválido.");
    }
    ids.add(line.document_id);
  }
  if (
    activation.inherited_sources.some(
      (source: unknown) => typeof source !== "string" || !source,
    ) ||
    (activation.previous_policy !== null && activation.inherited_sources.length)
  ) {
    throw new Error("Fontes herdadas da cobrança inválidas.");
  }
  return activation;
}

type BillingTerms = {
  policy: DocumentData | null;
  previousLines: HistoricalLine[];
  inheritedSources: string[];
};

export function billingTermsForMonth(
  config: DocumentData | undefined,
  month: string | null,
): BillingTerms {
  const activation = readSupplyActivation(config);
  if (activation && (!month || month < activation.effective_month)) {
    return {
      policy: activation.previous_policy,
      previousLines: activation.lines,
      inheritedSources: [],
    };
  }
  return {
    policy: config?.operational_policy ?? null,
    previousLines: [],
    inheritedSources: activation?.inherited_sources ?? [],
  };
}

/** Only source and unit changed at activation. Document identity is the Firestore ID, independent of the public line ID. */
export function billingLineForMonth(
  row: DocumentData,
  documentId: string,
  previousLines: readonly HistoricalLine[],
): DocumentData {
  const previous = previousLines.find(
    (line) => line.document_id === documentId,
  );
  return previous
    ? { ...row, auto_source: previous.auto_source, unidade: previous.unidade }
    : row;
}
