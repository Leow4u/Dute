export const ORDER_PURPOSES = ["store_replenishment", "online_sale", "other_delivery"] as const;
export type OrderPurpose = typeof ORDER_PURPOSES[number];

export const BRAZIL_STATES = [
  "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA",
  "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO",
] as const;

export function isOrderPurpose(value: unknown): value is OrderPurpose {
  return ORDER_PURPOSES.some(purpose => purpose === value);
}

/** Todas as UF explicitamente escritas, para detectar conflito entre partes do mesmo destino. */
export function explicitDestinationStates(address: unknown): readonly string[] {
  const states = new Set<string>();
  const value = typeof address === "string" ? address.trim() : "";
  const patterns = [
    /\bUF\s*[:=-]?\s*([a-z]{2})\b/gi,
    /(?:\/|\()\s*([a-z]{2})\b/gi,
    /(?:^|[\s,;-])([A-Z]{2})(?=\s*(?:$|[,;/)]|[-\s]+(?:CEP\b|\d{5}-?\d{3}\b)|CEP\b))/g,
  ];
  for (const pattern of patterns) {
    for (const match of value.matchAll(pattern)) {
      const state = match[1].toUpperCase();
      if (BRAZIL_STATES.some(uf => uf === state)) states.add(state);
    }
  }
  return [...states];
}

/** Reconhece UF e CEP escritos no endereço. Não deduz a UF de ruas, cidades ou do próprio CEP. */
export function explicitDestination(address: unknown): { state: string | null; postal: string | null } {
  const value = typeof address === "string" ? address.trim() : "";
  const states = explicitDestinationStates(address);
  const codes = new Set<string>();
  // Um número de pedido com oito dígitos também pode aparecer no endereço.
  for (const pattern of [/\bCEP\s*[:.-]?\s*(\d{5})-?(\d{3})\b/gi, /\b(\d{5})-(\d{3})\b/g]) {
    for (const match of value.matchAll(pattern)) codes.add(match[1] + match[2]);
  }
  if (states.length === 1) {
    const uf = states[0];
    const afterState = new RegExp("\\b" + uf + "\\b[),\\s/-]+(\\d{8})\\b", "gi");
    for (const match of value.matchAll(afterState)) codes.add(match[1]);
  }
  return {
    state: states.length === 1 ? states[0] : null,
    postal: codes.size === 1 ? [...codes][0] : null,
  };
}
