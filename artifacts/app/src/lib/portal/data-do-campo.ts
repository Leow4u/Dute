import { diaIsoValido } from "@workspace/dominio";

export function dataParaExibir(valor: string): string {
  return valor.replace(/^(\d{4})-(\d{2})-(\d{2})$/, "$3/$2/$1");
}

export function lerDataDigitada(texto: string): string {
  const numeros = dataParaExibir(texto).replace(/\D/g, "").slice(0, 8);
  const partes = [numeros.slice(0, 2), numeros.slice(2, 4), numeros.slice(4)];
  const iso = [...partes].reverse().join("-");
  return diaIsoValido(iso) ? iso : partes.filter(Boolean).join("/");
}

export function problemaDaData(valor: string, minimo?: string): string | undefined {
  if (valor && !diaIsoValido(valor)) return "Informe uma data válida no formato dd/mm/aaaa.";
  if (valor && minimo && valor < minimo) return "Escolha hoje ou uma data futura.";
  return undefined;
}

/** O prazo digitado no portal é o horário civil de São Paulo (UTC-3 desde 2019). */
export function prazoDoPedidoEmIso(prazo: string): string | undefined {
  const hora = prazo.slice(11);
  if (!diaIsoValido(prazo.slice(0, 10)) || prazo[10] !== "T" || !/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?$/.test(hora)) return undefined;
  return new Date(prazo + "-03:00").toISOString();
}

export function problemaDoPrazoDoPedido(prazo: string, agora: Date): string | null {
  if (!prazo) return null;
  const iso = prazoDoPedidoEmIso(prazo);
  if (!iso) return "Informe uma data e um horário válidos para o pedido.";
  if (Date.parse(iso) < agora.getTime()) return "O prazo já passou. Escolha quando o pedido precisa chegar, de agora em diante.";
  return null;
}
