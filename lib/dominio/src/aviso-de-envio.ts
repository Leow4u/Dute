export function diaIsoValido(valor: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valor) || valor.startsWith("0000")) return false;
  const dia = new Date(valor + "T12:00:00Z");
  return Number.isFinite(dia.getTime()) && dia.toISOString().slice(0, 10) === valor;
}

export const MAX_PECAS_POR_ITEM = 1_000_000;

export function quantidadeDeEnvioValida(quantidade: number): boolean {
  return Number.isInteger(quantidade) && quantidade > 0 && quantidade <= MAX_PECAS_POR_ITEM;
}

export const erroQuantidadeDeEnvio = "Informe um número inteiro entre 1 e 1.000.000.";

const formatoDoDia = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" });

export function hojeNoPortal(agora = new Date()): string {
  return formatoDoDia.format(agora);
}

/** A chegada enviada pela API pode ser o dia civil ou um instante com fuso explícito. */
export function problemaDaChegadaDoAviso(valor: string | undefined, hoje: string): string | undefined {
  if (!valor) return;
  const dia = valor.slice(0, 10);
  if (!diaIsoValido(dia)) return "Informe uma data de chegada válida.";
  let chegada = dia;
  if (valor.length !== 10) {
    if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(valor)) return "Informe uma data de chegada válida.";
    const instante = new Date(valor);
    if (!Number.isFinite(instante.getTime())) return "Informe uma data de chegada válida.";
    chegada = formatoDoDia.format(instante);
  }
  if (chegada < hoje) return "A data de chegada já passou.";
  return undefined;
}
