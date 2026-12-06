import { dataValida } from "@workspace/dominio";
import { centavosDoFrete } from "./frete";

export const finalidadesDaTarifa = {
  all: "Todas as finalidades",
  delivery: "Entrega",
  online: "Venda online",
  replenishment: "Abastecimento",
};

export const basesDaTarifa = {
  fixed: "Valor fixo por pedido",
  weight_kg: "Peso (kg)",
  length_cm: "Maior lado do volume (cm)",
  volume_m3: "Volume (m³)",
};

export const unidadesDaTarifa = {
  fixed: "pedido",
  weight_kg: "kg",
  length_cm: "cm",
  volume_m3: "m³",
};

export type TarifaDeFrete = {
  id: string;
  name: string;
  stock_id: string | null;
  purpose: keyof typeof finalidadesDaTarifa;
  destination_state: string | null;
  postal_from: string | null;
  postal_to: string | null;
  valid_from: string;
  valid_until: string | null;
  basis: keyof typeof basesDaTarifa;
  bands: { up_to: number | null; flat_cents: number; unit_cents: number }[];
};

export type TabelaDeFrete = {
  version: number;
  stocks: { stock_id: string; name: string }[];
  rates: TarifaDeFrete[];
};

export function moedaDaTarifa(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

export type FaixaEditavel = {
  chave: string;
  ate: string;
  fixo: string;
  unitario: string;
};
export const novaFaixaDeFrete = (): FaixaEditavel => ({
  chave: crypto.randomUUID(),
  ate: "",
  fixo: "",
  unitario: "",
});

export function formularioDaTarifa(hoje: string, tarifa?: TarifaDeFrete) {
  const valor = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");
  return {
    id: tarifa?.id ?? crypto.randomUUID(),
    nome: tarifa?.name ?? "",
    estoque: tarifa?.stock_id ?? "",
    finalidade: tarifa?.purpose ?? "all",
    uf: tarifa?.destination_state ?? "",
    cepDe: tarifa?.postal_from ?? "",
    cepAte: tarifa?.postal_to ?? "",
    inicio: tarifa?.valid_from ?? hoje,
    fim: tarifa?.valid_until ?? "",
    base: tarifa?.basis ?? "fixed",
    faixas: tarifa?.bands.map((b) => ({
      chave: crypto.randomUUID(),
      ate: b.up_to == null ? "" : String(b.up_to).replace(".", ","),
      fixo: valor(b.flat_cents),
      unitario: valor(b.unit_cents),
    })) ?? [novaFaixaDeFrete()],
  };
}
export type FormularioDaTarifa = ReturnType<typeof formularioDaTarifa>;

export function tarifaDoFormulario(form: FormularioDaTarifa): TarifaDeFrete {
  const cep = (v: string) =>
    v.trim().replace(/^(\d{5})-(\d{3})$/, "$1$2") || null;
  const postal_from = cep(form.cepDe);
  const postal_to = cep(form.cepAte);
  if (!form.nome.trim()) throw new Error("Informe o nome da tarifa.");
  if (
    !dataValida(form.inicio) ||
    (form.fim && (!dataValida(form.fim) || form.fim < form.inicio))
  ) {
    throw new Error("Confira a data de início e o fim da vigência.");
  }
  if (
    (postal_from || postal_to) &&
    (!postal_from ||
      !postal_to ||
      !/^\d{8}$/.test(postal_from) ||
      !/^\d{8}$/.test(postal_to) ||
      postal_from > postal_to)
  ) {
    throw new Error(
      "Informe os dois CEPs em ordem crescente, com oito dígitos.",
    );
  }
  const fixo = form.base === "fixed";
  const faixas = fixo ? form.faixas.slice(0, 1) : form.faixas;
  let anterior = 0;
  const bands = faixas.map((faixa, i) => {
    const limite = fixo ? "" : faixa.ate.trim();
    const up_to = limite ? Number(limite.replace(",", ".")) : null;
    if (
      up_to !== null &&
      (!/^\d+(?:[.,]\d+)?$/.test(limite) ||
        !Number.isFinite(up_to) ||
        up_to <= anterior ||
        up_to > 1e9)
    ) {
      throw new Error(
        `Faixa ${i + 1}: informe um limite positivo e maior que o anterior.`,
      );
    }
    if (up_to === null && i !== faixas.length - 1)
      throw new Error("Apenas a última faixa pode ficar sem limite.");
    anterior = up_to ?? anterior;
    const flat = centavosDoFrete(faixa.fixo);
    const unit = fixo ? null : centavosDoFrete(faixa.unitario);
    if (flat === null && unit === null)
      throw new Error(
        `Informe o valor da faixa ${i + 1}. Para uma tarifa gratuita, digite zero.`,
      );
    return { up_to, flat_cents: flat ?? 0, unit_cents: unit ?? 0 };
  });
  return {
    id: form.id,
    name: form.nome.trim(),
    stock_id: form.estoque || null,
    purpose: form.finalidade,
    destination_state: form.uf || null,
    postal_from,
    postal_to,
    valid_from: form.inicio,
    valid_until: form.fim || null,
    basis: form.base,
    bands,
  };
}
