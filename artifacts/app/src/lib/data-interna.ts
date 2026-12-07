const opcoes = { dateStyle: "short", timeZone: "America/Sao_Paulo" } as const;
const formatos = {
  data: new Intl.DateTimeFormat("pt-BR", opcoes),
  "data-hora": new Intl.DateTimeFormat("pt-BR", { ...opcoes, timeStyle: "short" }),
};

/** O dia civil da API (ou já escrito em português), à meia-noite de Brasília. */
export function inicioDoDiaCivil(valor: unknown): Date | undefined {
  if (typeof valor !== "string") return undefined;
  const iso = valor.replace(/^(\d{2})\/(\d{2})\/(\d{4})$/, "$3-$2-$1");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return undefined;
  const utc = new Date(iso);
  if (Number.isNaN(utc.getTime()) || !utc.toISOString().startsWith(iso)) return new Date(NaN);
  return new Date(`${iso}T00:00:00-03:00`);
}

/** Datas sem hora representam o próprio dia do calendário. Só instantes mudam de fuso. */
export function formatarDataInterna(
  valor: string | Date | null | undefined,
  formato: keyof typeof formatos = "data",
): string | null {
  if (!valor) return null;
  const civil = inicioDoDiaCivil(valor);
  const data = civil ?? (typeof valor === "string" ? new Date(valor) : valor);
  if (Number.isNaN(data.getTime())) return null;
  return formatos[civil ? "data" : formato].format(data);
}
