import { armazenagemEventos } from "./armazenagem-eventos.mjs";
import { comercialFinanceiro } from "./comercial-financeiro.mjs";
import { operacaoRh } from "./operacao-rh.mjs";

export const entries = [
  ...comercialFinanceiro,
  ...operacaoRh,
  ...armazenagemEventos,
];
