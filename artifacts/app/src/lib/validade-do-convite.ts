/** O que a aba Convites pendentes diz do prazo. Sem travessão. */

export type TomDaValidade = "ok" | "aviso" | "vencido" | "pedido" | "antigo";

export type ValidadeDoConvite = {
  rotulo: string;
  detalhe: string | null;
  tom: TomDaValidade;
  /** 0 a 100, o que ainda resta das 72 horas. */
  percentual: number;
};

const HORA = 60 * 60 * 1000;
const VALIDADE = 72 * HORA;

export function dataDoCampo(valor: unknown): Date | null {
  if (valor instanceof Date) return Number.isNaN(valor.getTime()) ? null : valor;
  if (typeof valor === "string" || typeof valor === "number") {
    const data = new Date(valor);
    return Number.isNaN(data.getTime()) ? null : data;
  }
  if (valor && typeof valor === "object") {
    const registro = valor as { toDate?: () => Date; seconds?: number };
    if (typeof registro.toDate === "function") {
      const data = registro.toDate();
      return data instanceof Date && !Number.isNaN(data.getTime()) ? data : null;
    }
    if (typeof registro.seconds === "number") return new Date(registro.seconds * 1000);
  }
  return null;
}

function horas(ms: number): number {
  return Math.max(1, Math.round(Math.abs(ms) / HORA));
}

function pedidoEm(valor: unknown, agora: Date): string | null {
  const data = dataDoCampo(valor);
  if (!data) return "Pedido pela própria pessoa";
  const mesmoDia = data.toDateString() === agora.toDateString();
  const hora = data.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  if (mesmoDia) return `Pedido pela própria pessoa hoje, ${hora}`;
  return `Pedido pela própria pessoa em ${data.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}, ${hora}`;
}

export function validadeDoConvite(
  convite: { expires_at?: unknown; renewal_requested?: boolean; renewal_requested_at?: unknown },
  agora: Date,
): ValidadeDoConvite {
  if (convite.renewal_requested) {
    return { rotulo: "Novo convite solicitado", detalhe: pedidoEm(convite.renewal_requested_at, agora), tom: "pedido", percentual: 0 };
  }
  const prazo = dataDoCampo(convite.expires_at);
  if (!prazo) {
    return { rotulo: "Convite antigo", detalhe: "Reenvie para gerar o link de 72 h", tom: "antigo", percentual: 0 };
  }
  const falta = prazo.getTime() - agora.getTime();
  if (falta <= 0) {
    const passadas = -falta;
    const dias = Math.max(1, Math.round(passadas / (24 * HORA)));
    const rotulo = passadas >= 48 * HORA ? `Vencido há ${dias} ${dias === 1 ? "dia" : "dias"}` : `Vencido há ${horas(passadas)} h`;
    return { rotulo, detalhe: "O link antigo não abre mais", tom: "vencido", percentual: 0 };
  }
  const percentual = Math.max(0, Math.min(100, Math.round((falta / VALIDADE) * 100)));
  return {
    rotulo: `Enviado · vence em ${horas(falta)} h`,
    detalhe: null,
    tom: falta <= 12 * HORA ? "aviso" : "ok",
    percentual,
  };
}
