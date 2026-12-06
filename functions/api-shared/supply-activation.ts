import type { DocumentData } from "firebase-admin/firestore";

type HistoricalLine = {
  document_id: string;
  auto_source: string | null;
  unidade: string | null;
  source: string;
  previously_absent?: true;
};

type Activation = {
  effective_month: string;
  previous_policy: DocumentData | null;
  lines: HistoricalLine[];
  inherited_sources: string[];
  previous_inherited_sources?: string[];
};

type ActivationField = "supply_activation" | "receipt_activation";
const activationSources = {
  supply_activation: ["abastecimento_sp", "abastecimento_rj"],
  receipt_activation: ["recebimento_caixas", "mov_entrada_pecas"],
};

function sourceList(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((source) => typeof source === "string" && source.trim())
  );
}

function readActivation(
  config: DocumentData | undefined,
  field: ActivationField,
): Activation | null {
  const activation = config?.[field];
  if (activation == null) return null;
  if (
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(activation.effective_month) ||
    !(
      activation.previous_policy === null ||
      (typeof activation.previous_policy === "object" &&
        !Array.isArray(activation.previous_policy))
    ) ||
    !Array.isArray(activation.lines) ||
    !sourceList(activation.inherited_sources) ||
    ((field === "receipt_activation" ||
      activation.previous_inherited_sources !== undefined) &&
      !sourceList(activation.previous_inherited_sources))
  ) {
    throw new Error("Configuração de vigência da cobrança inválida.");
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
      !activationSources[field].includes(line.source) ||
      (line.previously_absent !== undefined &&
        (field !== "receipt_activation" || line.previously_absent !== true)) ||
      !(line.auto_source === null || typeof line.auto_source === "string") ||
      !(line.unidade === null || typeof line.unidade === "string")
    ) {
      throw new Error("Histórico de linhas da cobrança inválido.");
    }
    ids.add(line.document_id);
  }
  if (field === "supply_activation") {
    if (activation.previous_inherited_sources !== undefined) {
      if (
        !config?.receipt_activation ||
        config.receipt_activation.effective_month > activation.effective_month
      )
        throw new Error(
          "Histórico de recebimento anterior ao abastecimento inválido.",
        );
    } else if (
      activation.previous_policy !== null &&
      activation.inherited_sources.length
    ) {
      throw new Error("Fontes herdadas da cobrança inválidas.");
    }
  }
  return activation;
}

export function readSupplyActivation(
  config: DocumentData | undefined,
): Activation | null {
  return readActivation(config, "supply_activation");
}

export function readReceiptActivation(
  config: DocumentData | undefined,
): Activation | null {
  return readActivation(config, "receipt_activation");
}

function activationsNewestFirst(config: DocumentData | undefined) {
  const entries: Array<{ field: ActivationField; activation: Activation }> = [];
  for (const field of ["receipt_activation", "supply_activation"] as const) {
    const activation = readActivation(config, field);
    if (activation) entries.push({ field, activation });
  }
  // O frete posterior ao recebimento registra as fontes anteriores, inclusive a lista vazia.
  const lastInMonth =
    config?.supply_activation?.previous_inherited_sources !== undefined
      ? "supply_activation"
      : "receipt_activation";
  return entries.sort(
    (a, b) =>
      b.activation.effective_month.localeCompare(
        a.activation.effective_month,
      ) || Number(b.field === lastInMonth) - Number(a.field === lastInMonth),
  );
}

export function latestBillingActivation(config: DocumentData | undefined) {
  return activationsNewestFirst(config)[0];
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
  const history = activationsNewestFirst(config);
  let policy = config?.operational_policy ?? null;
  let inheritedSources = history[0]?.activation.inherited_sources ?? [];
  const previousLines: HistoricalLine[] = [];
  for (const [index, { activation }] of history.entries()) {
    if (month && month >= activation.effective_month) break;
    policy = activation.previous_policy;
    previousLines.unshift(...activation.lines);
    inheritedSources =
      activation.previous_inherited_sources ??
      history[index + 1]?.activation.inherited_sources ??
      [];
  }
  return { policy, previousLines, inheritedSources };
}

/** O histórico identifica a linha pelo documento Firestore, independentemente do ID público da tabela. */
export function billingLineForMonth(
  row: DocumentData,
  documentId: string,
  previousLines: readonly HistoricalLine[],
): DocumentData {
  const previous = previousLines.find(
    (line) => line.document_id === documentId,
  );
  if (previous?.previously_absent) return { ...row, ativo: false };
  return previous
    ? { ...row, auto_source: previous.auto_source, unidade: previous.unidade }
    : row;
}
