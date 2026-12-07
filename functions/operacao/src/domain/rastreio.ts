import { createHash } from "node:crypto";
import { HttpsError } from "firebase-functions/https";
import { z } from "zod";

export type Posicao = { latitude: number; longitude: number; instante: string };
export type EstadoDoVeiculo = "parado" | "em_movimento" | "indisponivel";
export type OsParaRastreio = { numero: string; placa?: string | null; previsaoChegada?: string | null };
export type LeituraDeRastreio = {
  fonte: "infleet" | "simulado";
  estado: EstadoDoVeiculo;
  previsaoMinutos: number | null;
  posicao: Posicao | null;
};

export interface FonteDeRastreio {
  readonly fonte: LeituraDeRastreio["fonte"];
  consultar(os: OsParaRastreio, agora: Date): Promise<LeituraDeRastreio>;
}

type VeiculoEncontrado = { id: string; plate: string };
type PosicaoDoVeiculo = Posicao & { estado: "parado" | "em_movimento" };

/** Cada instância da Infleet só resolve e consulta o veículo vinculado à OS em execução. */
export interface VehicleTrackingProvider {
  getVehicles(): Promise<VeiculoEncontrado[]>;
  getLastPosition(vehicleId: string): Promise<PosicaoDoVeiculo | null>;
}

const endpoint = "https://api.infleet.com.br/v1/graphql";
const buscaPorPlaca = `query VeiculoDaOs($placa: String!, $comHifen: String!) {
  compacta: listVehicles(filter: { plate: $placa }, limit: 2) { id plate }
  formatada: listVehicles(filter: { plate: $comHifen }, limit: 2) { id plate }
}`;
const buscaDaPosicao = `query PosicaoDaOs($id: ID!) {
  getVehicle(id: $id) { id plate location { vehicleId latitude longitude fixTime valid speed } }
}`;
const identidade = z.object({ id: z.string().min(1), plate: z.string() });
const lista = z.object({ compacta: z.array(identidade), formatada: z.array(identidade) });
const fix = z.object({
  vehicleId: z.string(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  fixTime: z.string().datetime({ offset: true }),
  valid: z.boolean(),
  speed: z.number().nonnegative(),
});
const resultado = z.object({ getVehicle: identidade.extend({ location: fix.nullable() }) });
const erroGraphql = z.object({ extensions: z.object({ code: z.string().optional() }).nullish() });
const envelope = z.object({ data: z.unknown(), errors: z.array(erroGraphql).optional() });

class TokenRecusado extends Error {}

function indisponivel() {
  return new HttpsError("unavailable", "O rastreamento está indisponível. Tente novamente.");
}

export function placaCanonica(placa: string): string {
  return placa.trim().toUpperCase().replace("-", "");
}

function infleetPorPlaca(placa: string, token: string, requisitar: typeof fetch): VehicleTrackingProvider {
  let veiculo: VeiculoEncontrado | null = null;
  async function consultar(query: string, variables: Record<string, string>) {
    const resposta = await requisitar(endpoint, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
    });
    if (!resposta.ok) throw indisponivel();
    const corpo = envelope.parse(await resposta.json());
    if (resposta.status === 200 && corpo.errors?.some((erro) => erro.extensions?.code === "UNAUTHORIZED")) throw new TokenRecusado();
    if (corpo.errors?.length) throw indisponivel();
    return corpo.data;
  }
  return {
    async getVehicles() {
      const comHifen = `${placa.slice(0, 3)}-${placa.slice(3)}`;
      const opcoes = lista.parse(await consultar(buscaPorPlaca, { placa, comHifen }));
      const candidatos = [...opcoes.compacta, ...opcoes.formatada];
      const primeiro = candidatos[0];
      veiculo = primeiro && candidatos.every((v) => v.id === primeiro.id && placaCanonica(v.plate) === placa) ? primeiro : null;
      return veiculo ? [veiculo] : [];
    },
    async getLastPosition(vehicleId) {
      if (veiculo?.id !== vehicleId) throw indisponivel();
      const { getVehicle: dado } = resultado.parse(await consultar(buscaDaPosicao, { id: vehicleId }));
      if (dado.id !== vehicleId || placaCanonica(dado.plate) !== placa) throw indisponivel();
      if (!dado.location?.valid) return null;
      if (dado.location.vehicleId !== vehicleId) throw indisponivel();
      const { latitude, longitude, fixTime, speed } = dado.location;
      return { latitude, longitude, instante: new Date(fixTime).toISOString(), estado: speed > 0 ? "em_movimento" : "parado" };
    },
  };
}

/** Estimativa do planejamento da OS. A consulta de localização da Infleet não fornece uma ETA. */
export function minutosAteChegada(previsao: string | null | undefined, agora: Date): number | null {
  if (!previsao) return null;
  const restante = Date.parse(previsao) - agora.getTime();
  return Number.isFinite(restante) && restante >= 0 ? Math.ceil(restante / 60_000) : null;
}

/** Os pontos no oceano, o estado e a duração dependem apenas do número; o relógio marca a leitura. */
export const rastreioSimulado: FonteDeRastreio = {
  fonte: "simulado",
  async consultar({ numero }, agora) {
    const bytes = createHash("sha256").update(numero).digest();
    return {
      fonte: "simulado",
      estado: bytes[4] % 2 ? "em_movimento" : "parado",
      previsaoMinutos: 5 + (bytes[5] % 41),
      posicao: {
        latitude: bytes.readUInt16BE(0) / 1_000_000,
        longitude: bytes.readUInt16BE(2) / 1_000_000,
        instante: agora.toISOString(),
      },
    };
  },
};

/** Libera os provedores só no projeto de homologação. */
export function provedorDaHomologacao(projeto: string, ambiente: Readonly<Record<string, string | undefined>>, requisitar = fetch): FonteDeRastreio {
  if (projeto !== "dute-homolog") throw new HttpsError("permission-denied", "O rastreamento não está disponível neste ambiente.");
  const token = ambiente.INFLEET_API_TOKEN?.trim();
  if (!token) return rastreioSimulado;
  return {
    fonte: "infleet",
    async consultar(os, agora) {
      const previsaoMinutos = minutosAteChegada(os.previsaoChegada, agora);
      const semPosicao: LeituraDeRastreio = { fonte: "infleet", estado: "indisponivel", previsaoMinutos, posicao: null };
      if (!os.placa) return semPosicao;
      const placa = placaCanonica(os.placa);
      if (!/^[A-Z]{3}\d[A-Z\d]\d{2}$/.test(placa)) return semPosicao;
      try {
        const provider = infleetPorPlaca(placa, token, requisitar);
        const [veiculo] = await provider.getVehicles();
        if (!veiculo) return semPosicao;
        const leitura = await provider.getLastPosition(veiculo.id);
        if (!leitura) return semPosicao;
        const { estado, ...posicao } = leitura;
        return { fonte: "infleet", estado, previsaoMinutos, posicao };
      } catch (erro) {
        if (erro instanceof TokenRecusado) return rastreioSimulado.consultar(os, agora);
        // Respostas do operador podem conter dados da frota. Só o estado da integração sai daqui.
        throw indisponivel();
      }
    },
  };
}
