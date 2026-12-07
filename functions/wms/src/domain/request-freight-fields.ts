import { z } from "genkit";
import {
  BRAZIL_STATES,
  ORDER_PURPOSES,
} from "../api/shared/order-destination.js";

export const requestFreightFields = z.object({
  order_purpose: z.enum(ORDER_PURPOSES).optional(),
  destination_state: z
    .string()
    .trim()
    .toUpperCase()
    .pipe(z.enum(BRAZIL_STATES))
    .optional(),
  destination_postal_code: z
    .string()
    .trim()
    .regex(/^\d{5}-?\d{3}$/)
    .transform((s) => s.replace("-", ""))
    .optional(),
});

export function requestFreightIssue(field: unknown) {
  if (field === "order_purpose")
    return "Selecione uma finalidade válida para o pedido.";
  if (field === "destination_state") return "Informe a sigla da UF de destino.";
  if (field === "destination_postal_code")
    return "Informe o CEP de destino com oito dígitos.";
  return null;
}
