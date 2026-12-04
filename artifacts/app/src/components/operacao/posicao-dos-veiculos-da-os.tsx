import { useId, useState } from "react";
import { doc } from "firebase/firestore";
import { MapPinned } from "lucide-react";

import { CarregandoNaRegiao } from "@/components/ui/carregando-na-regiao";
import { useAnunciarAoMudar } from "@/lib/carregando/anunciador";
import { FaixaAoVivo, FalhaAoVivo } from "@/components/ui/erro-na-leitura";
import type { VeiculoLido } from "@/lib/operacao/ficha-da-os";
import { useDocumento } from "@/lib/operacao/leitura";
import { cn } from "@/lib/utils";

import { selo, seloAlerta } from "./partes";

const dataHora = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  dateStyle: "short",
  timeStyle: "short",
});

type Ponto = { latitude: number; longitude: number; instante: string };
type Registro = { estado: string; simulado: boolean; posicao: Ponto | null };

function pontoLido(valor: unknown): Ponto | null {
  if (!valor || typeof valor !== "object") return null;
  const { latitude, longitude, instante } = valor as Partial<Ponto>;
  if (typeof latitude !== "number" || !Number.isFinite(latitude) || Math.abs(latitude) > 90) return null;
  if (typeof longitude !== "number" || !Number.isFinite(longitude) || Math.abs(longitude) > 180) return null;
  if (typeof instante !== "string" || !Number.isFinite(Date.parse(instante))) return null;
  return { latitude, longitude, instante };
}

function veiculosDoRastreio(_id: string, dados: Record<string, unknown>) {
  const veiculos = new Map<string, Registro>();
  for (const veiculo of Array.isArray(dados.veiculos) ? dados.veiculos : []) {
    if (typeof veiculo?.veiculo_id !== "string" || (veiculo.fonte !== "simulado" && veiculo.fonte !== "infleet")) continue;
    const estado = veiculo.estado === "em_movimento" ? "Em movimento" : veiculo.estado === "parado" ? "Parado" : "Indisponível";
    veiculos.set(veiculo.veiculo_id, { estado, simulado: veiculo.fonte === "simulado", posicao: pontoLido(veiculo.posicao) });
  }
  return veiculos;
}

type Veiculo = Pick<VeiculoLido, "id" | "placa" | "modelo">;

function nomeDoVeiculo(veiculo: Veiculo, indice: number) {
  const nome = veiculo.placa === veiculo.id ? `Veículo ${indice + 1}` : veiculo.placa;
  return [nome, veiculo.modelo].filter(Boolean).join(" · ");
}

export function PosicaoDosVeiculosDaOs({ numero, veiculos }: { numero: string; veiculos: readonly Veiculo[] }) {
  const campo = useId();
  const [escolha, setEscolha] = useState("");
  const atual = veiculos.find((veiculo) => veiculo.id === escolha) ?? veiculos[0];
  const rastreio = useDocumento(
    atual ? `os_rastreio/${numero}` : null,
    (db) => doc(db, "os_rastreio", numero),
    veiculosDoRastreio,
  );
  const registro = atual && rastreio.item?.get(atual.id);
  const ponto = registro?.posicao;
  const quando = ponto ? dataHora.format(new Date(ponto.instante)) : null;
  useAnunciarAoMudar(quando ? `Posição ${registro?.simulado ? "simulada " : ""}em ${quando}` : null);
  return (
    <section aria-label="Última posição do veículo" className="rounded-lg border border-border bg-card">
      <h2 className="border-b border-border px-5 py-4 text-base font-semibold text-foreground">Última posição do veículo</h2>
      <div className="flex flex-col gap-3 px-5 py-4">
        {atual ? (
          <>
            {veiculos.length > 1 ? (
              <div className="flex flex-col gap-1">
                <label htmlFor={campo} className="text-xs font-medium text-muted-foreground">Veículo</label>
                <select
                  id={campo}
                  className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm font-semibold text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-foco"
                  value={atual.id}
                  onChange={(evento) => setEscolha(evento.target.value)}
                >
                  {veiculos.map((veiculo, indice) => (
                    <option key={veiculo.id} value={veiculo.id}>{nomeDoVeiculo(veiculo, indice)}</option>
                  ))}
                </select>
              </div>
            ) : (
              <p className="text-sm font-semibold text-foreground">{nomeDoVeiculo(atual, 0)}</p>
            )}
            {rastreio.erro ? (
              <FalhaAoVivo leitura={rastreio} mensagem="Não foi possível carregar a posição." semCartao estreito />
            ) : rastreio.item === undefined ? (
              <CarregandoNaRegiao rotulo="Carregando os veículos…" onTentar={rastreio.tentar} />
            ) : (
              <>
                <FaixaAoVivo leitura={rastreio} objeto="posição" />
                <div className="flex items-center gap-3 rounded-md border border-border bg-muted/40 p-3">
                  <MapPinned aria-hidden="true" className="size-7 shrink-0 text-muted-foreground" strokeWidth={1.5} />
                  <div className="flex min-w-0 flex-col items-start gap-1">
                    {registro && (
                      <div className="flex flex-wrap items-center gap-2">
                        {registro.simulado && <span className={cn(selo, seloAlerta)}>Simulado</span>}
                        <span className="text-xs font-semibold text-muted-foreground">{registro.estado}</span>
                      </div>
                    )}
                    {ponto ? (
                      <>
                        <p className="text-sm font-semibold tabular-nums text-foreground">
                          <span className="sr-only">Latitude e longitude </span>
                          {ponto.latitude.toFixed(5)}, {ponto.longitude.toFixed(5)}
                        </p>
                        <time className="text-xs tabular-nums text-muted-foreground" dateTime={ponto.instante}>
                          {quando}
                        </time>
                      </>
                    ) : (
                      <p className="text-sm text-muted-foreground">Ainda sem posição registrada.</p>
                    )}
                  </div>
                </div>
              </>
            )}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Nenhum veículo vinculado à OS.</p>
        )}
      </div>
    </section>
  );
}
