import type { TarifaDeFrete, TabelaDeFrete } from "./tarifas-de-frete";
import { centavosDaLinha } from "@workspace/dominio";
import { valorDaTela } from "@/lib/comercial/autorizacoes";
import { httpsCallable } from "firebase/functions";
import { firebaseApp } from "@/lib/firebase";
import { functionsDoApp } from "@/lib/firebase-functions";
import { erroDaCallable } from "./erro-da-callable";

export type MedidasDeFrete = {
  weight_kg: number | null;
  length_cm: number | null;
  volume_m3: number | null;
};
export type CotacaoDeFrete = {
  status:
    | "calculated"
    | "missing_destination"
    | "missing_rate"
    | "missing_measure"
    | "ambiguous"
    | "not_applicable";
  source: "table" | "wms_supply" | null;
  amount_cents: number | null;
  rate_id: string | null;
  rate_name: string | null;
  table_version: number | null;
  basis: "fixed" | "weight_kg" | "length_cm" | "volume_m3" | null;
  quantity: number | null;
};

export type TarifaAceita = {
  rate_id: string;
  table_version: number;
  amount_cents: number;
};
export type ModalidadeFrete = "dutelog" | "carrier" | "pickup";
export type BaseFrete = "wms_supply" | "separate" | "no_charge";

export type OperacaoFrete = {
  mode: ModalidadeFrete | null;
  carrier: string | null;
  tracking_code: string | null;
};
export type CustosFrete = {
  quoted_cost_cents: number | null;
  actual_cost_cents: number | null;
  customer_charge_cents: number | null;
  billing_basis: BaseFrete;
};
export type FreteDoPedido = {
  freight: OperacaoFrete & {
    order_id: string;
    order_number: string;
    customer_code: string;
    stock_id: string;
    stock_name?: string | null;
    destination?: string | null;
    destination_state?: string | null;
    measurements_locked?: boolean;
    status: "pending" | "scheduled" | "shipped" | "cancelled";
    shipment_id: string | null;
    package_count: number | null;
    demand_number: string | null;
    service_order_numbers: string[];
    measurements?: MedidasDeFrete;
    manual_measurements?: MedidasDeFrete;
    package_measurements?: MedidasDeFrete;
    version: number;
  };
  finance:
    | (CustosFrete & {
        review_status: "pending" | "approved";
        quote?: CotacaoDeFrete | null;
        accepted_quote?: TarifaAceita | null;
        covered_by_wms?: boolean;
        locked?: boolean;
        locked_reason?: string | null;
      })
    | null;
};

type AlteracaoFrete =
  | { operation: OperacaoFrete }
  | { measurements: Partial<MedidasDeFrete> }
  | { finance: CustosFrete & { accepted_quote?: TarifaAceita } }
  | { review: "approve" };
export const modalidadeFrete: Record<ModalidadeFrete, string> = {
  dutelog: "Entrega pela Dutelog",
  carrier: "Transportadora externa",
  pickup: "Retirada pelo cliente",
};
export const statusFrete = {
  pending: "Pendente",
  scheduled: "Agendado",
  shipped: "Expedido",
  cancelled: "Cancelado",
} as const;
export const baseFrete: Record<BaseFrete, string> = {
  wms_supply: "Incluído no abastecimento",
  separate: "Cobrança separada",
  no_charge: "Sem cobrança ao cliente",
};

export function podeOperarFrete(role?: string | null) {
  return ["owner", "admin", "interno", "wms"].includes(role ?? "");
}
export function podeRevisarFrete(role?: string | null) {
  return ["owner", "admin", "financeiro"].includes(role ?? "");
}
export function centavosDoFrete(valor: string): number | null {
  const texto = valor.trim();
  if (!texto) return null;
  const decimal = valorDaTela(texto);
  if (decimal === null)
    throw new Error(
      "Informe um valor positivo ou zero, com até duas casas decimais.",
    );
  return centavosDaLinha("1", decimal);
}

async function chamar<T>(
  nome: string,
  dados: Record<string, unknown>,
): Promise<T> {
  if (!firebaseApp) throw new Error("Firebase não configurado.");
  try {
    const callable = httpsCallable<Record<string, unknown>, T>(
      functionsDoApp(firebaseApp),
      nome,
    );
    return (await callable(dados)).data;
  } catch (error) {
    throw erroDaCallable(error);
  }
}
export function lerFrete(orderId: string) {
  return chamar<FreteDoPedido>("getOrderFreight", { order_id: orderId });
}
export function salvarFrete(
  orderId: string,
  version: number,
  key: string,
  change: AlteracaoFrete,
) {
  return chamar<FreteDoPedido>("saveOrderFreight", {
    order_id: orderId,
    expected_version: version,
    idempotency_key: key,
    ...change,
  });
}
export function listarFretes(
  customer: string,
  competencia: string,
  cursor: string | null,
) {
  return chamar<{ items: FreteDoPedido[]; next_cursor: string | null }>(
    "listOrderFreights",
    {
      customer_code: customer,
      competencia,
      limit: 20,
      ...(cursor ? { cursor } : {}),
    },
  );
}

export function listarTarifasDeFrete(customerCode: string) {
  return chamar<TabelaDeFrete>("listFreightRates", {
    customer_code: customerCode,
  });
}

export function salvarTarifasDeFrete(
  customerCode: string,
  version: number,
  rates: TarifaDeFrete[],
) {
  return chamar<TabelaDeFrete>("saveFreightRates", {
    customer_code: customerCode,
    expected_version: version,
    rates,
  });
}
