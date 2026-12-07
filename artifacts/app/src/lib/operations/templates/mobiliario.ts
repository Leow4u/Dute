import { REGRAS_DE_PARADO, regraEmTexto } from "@workspace/dominio";

import type { OperationTemplate } from "../types";

/** O cadastro vincula o modelo. A ativação dos estoques por área é feita por cliente após a conciliação. */
export const mobiliario: OperationTemplate = {
  key: "mobiliario",
  label: "Mobiliário",
  summary:
    "Móveis e equipamentos por área. Reservas por obra, quantidade ou patrimônio e retiradas em etapas.",
  status: "pilot",
  control: "per_product",
  portal: ["assistant", "home", "inventory", "requests", "orders", "services", "invoices", "documents"],
  // Decide no próprio modelo (decisão 1); até lá, por linha.
  inboundConference: "per_line",
  defines: [
    {
      label: "Portal",
      value: "Após ativação, Estoque, Obras e Serviços do estoque. Faturas conforme acesso financeiro.",
    },
    { label: "Controle", value: "Por quantidade ou por peça identificada, conforme o produto" },
    { label: "Cadastro da peça", value: "Tipo, marca, modelo, cor, medidas, patrimônio e estado" },
    { label: "Estado", value: "Ótimo, bom, ruim ou danificado, com foto no recebimento" },
    { label: "Solicitações", value: "Reserva por obra, retirada parcial, devolução, manutenção e descarte" },
    { label: "Cobrança", value: "LPU do contrato: posição, peça, transporte por viagem e manutenção" },
    { label: "Etiqueta", value: "Peça com patrimônio e foto; volume para lotes" },
    { label: "Mapa", value: "Posições de piso com área, na zona do cliente" },
    { label: "Dias parado", value: regraEmTexto(REGRAS_DE_PARADO.mobiliario) },
  ],
  file: "lib/operations/templates/mobiliario.ts",
};
