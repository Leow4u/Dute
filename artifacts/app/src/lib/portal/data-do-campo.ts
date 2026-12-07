import { diaIsoValido } from "@workspace/dominio";

export function dataParaExibir(valor: string): string {
  return valor.replace(/^(\d{4})-(\d{2})-(\d{2})$/, "$3/$2/$1");
}

const SEPARADOR = /[/\-.\s]/;

function pedacos(texto: string): { dia: string; mes: string; ano: string } {
  const exibido = dataParaExibir(texto.trim());
  if (SEPARADOR.test(exibido)) {
    const partes = exibido.split(/[/\-.\s]+/);
    return {
      dia: (partes[0] ?? "").replace(/\D/g, ""),
      mes: (partes[1] ?? "").replace(/\D/g, ""),
      // O ano nativo crescia sem teto ("08122026" virava 122026). No máximo quatro dígitos.
      ano: (partes[2] ?? "").replace(/\D/g, "").slice(0, 4),
    };
  }
  const numeros = exibido.replace(/\D/g, "").slice(0, 8);
  return { dia: numeros.slice(0, 2), mes: numeros.slice(2, 4), ano: numeros.slice(4) };
}

function comDois(valor: string): string {
  return valor.length === 1 ? valor.padStart(2, "0") : valor;
}

function anoDeQuatro(ano: string): string {
  if (ano.length === 2) return `20${ano}`;
  return ano.slice(0, 4);
}

/** Dia de hoje em São Paulo, "AAAA-MM-DD". */
function hojeIso(agora: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(agora);
}

/**
 * Data digitada no padrão brasileiro (dia primeiro).
 * "08/12/26", "08-12-2026" e "08122026" viram "2026-12-08" quando o dia existe.
 * Ano de dois dígitos vira 20AA. Ano com mais de quatro dígitos fica nos quatro primeiros.
 * Com `completarSemAno`, "08/12" (sem ano) usa o ano corrente, ou o seguinte se esse dia já passou.
 * Data impossível ("31/02/26") volta como "31/02/2026", para o campo mostrar o erro.
 */
export function lerDataDigitada(texto: string, opcoes?: { completarSemAno?: boolean; agora?: Date }): string {
  const { dia, mes, ano } = pedacos(texto);
  if (!dia && !mes && !ano) return "";
  const anoCheio = ano.length === 2 ? anoDeQuatro(ano) : ano.slice(0, 4);
  const diaCheio = comDois(dia);
  const mesCheio = comDois(mes);
  if (dia && mes && !ano && opcoes?.completarSemAno && diaCheio.length === 2 && mesCheio.length === 2) {
    const hoje = hojeIso(opcoes.agora ?? new Date());
    const anoAtual = Number(hoje.slice(0, 4));
    const nesteAno = `${anoAtual}-${mesCheio}-${diaCheio}`;
    const noSeguinte = `${anoAtual + 1}-${mesCheio}-${diaCheio}`;
    if (diaIsoValido(nesteAno) && nesteAno >= hoje) return nesteAno;
    if (diaIsoValido(noSeguinte)) return noSeguinte;
  }
  if (dia && mes && anoCheio.length === 4 && diaCheio.length === 2 && mesCheio.length === 2) {
    const iso = `${anoCheio}-${mesCheio}-${diaCheio}`;
    if (diaIsoValido(iso)) return iso;
    return `${diaCheio}/${mesCheio}/${anoCheio}`;
  }
  return [dia, mes, ano].filter(Boolean).join("/");
}

/**
 * Quando o ano foi completado sozinho ("08/12" vira 08/12/2027), devolve essa
 * data para mostrar ao lado do campo. Se a pessoa digitou o ano, devolve null.
 */
export function dataAoLadoQuandoAnoCompletado(texto: string, opcoes?: { agora?: Date }): string | null {
  const { dia, mes, ano } = pedacos(texto);
  if (!dia || !mes || ano) return null;
  const valor = lerDataDigitada(texto, { completarSemAno: true, agora: opcoes?.agora });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valor)) return null;
  return dataParaExibir(valor);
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
