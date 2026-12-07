import { useEffect, useRef, type ReactNode } from "react";
import { LIMITES, ROTULO_DO_MOMENTO, type TipoDeMomento } from "@workspace/dominio";
import { ArrowDown, ArrowUp, CalendarDays, ChevronDown, Plus, Trash2 } from "lucide-react";
import { CampoData } from "@/components/portal/campo-data";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { novaLinhaDoCronograma, tiposDisponiveis, type LinhaDoCronograma } from "@/lib/eventos/cronograma";
import { CAMPOS_DO_MOMENTO, ROTULO_DO_OUTRO } from "@/lib/eventos/rotulos";
import { dataParaExibir } from "@/lib/portal/data-do-campo";

type CamposProps = {
  linha: LinhaDoCronograma;
  mudar: (linha: LinhaDoCronograma) => void;
  erroData?: string;
  erroNome?: string;
};

function CamposDaEtapa({ linha, mudar, erroData, erroNome, seletor }: CamposProps & { seletor?: ReactNode }) {
  const campos = CAMPOS_DO_MOMENTO[linha.tipo];
  const id = linha.chave;
  return (
    <div className="@container grid gap-3">
      <div className="flex flex-wrap items-start gap-3">
        {seletor}
        <div className="grid w-full gap-1.5 @min-[24rem]:w-36">
          <Label htmlFor={id + "-data"}>Data</Label>
          <CampoData id={id + "-data"} lang="pt-BR" aria-label={campos.data} value={linha.data}
            onChange={(data) => mudar({ ...linha, data })} erro={erroData ?? null} />
        </div>
        <div className="grid w-32 max-w-full grid-cols-[minmax(0,1fr)] gap-1.5">
          <Label htmlFor={id + "-hora"}>Hora</Label>
          <Input id={id + "-hora"} type="time" aria-label={campos.hora} value={linha.hora} onChange={(e) => mudar({ ...linha, hora: e.target.value })} />
        </div>
        {campos.ate && (
          <div className="grid w-32 max-w-full grid-cols-[minmax(0,1fr)] gap-1.5">
            <Label htmlFor={id + "-ate"}>Até</Label>
            <Input id={id + "-ate"} type="time" aria-label={campos.ate} value={linha.ate} onChange={(e) => mudar({ ...linha, ate: e.target.value })} />
          </div>
        )}
      </div>
      {linha.tipo === "outro" && (
        <div className="grid gap-1.5">
          <Label htmlFor={id + "-nome"}>Nome da etapa</Label>
          <Input id={id + "-nome"} aria-label={ROTULO_DO_OUTRO} placeholder="Ex.: passagem de som" value={linha.rotulo} maxLength={LIMITES.rotulo}
            aria-invalid={erroNome ? true : undefined} aria-describedby={erroNome ? id + "-erro-nome" : undefined}
            onChange={(e) => mudar({ ...linha, rotulo: e.target.value })} />
          {erroNome && <span id={id + "-erro-nome"} role="alert" className="text-xs text-destructive">{erroNome}</span>}
        </div>
      )}
      <div className="grid gap-1.5">
        <Label htmlFor={id + "-observacao"}>Observação</Label>
        <Input id={id + "-observacao"} aria-label={campos.observacao} value={linha.observacao} maxLength={LIMITES.observacaoDoMomento}
          onChange={(e) => mudar({ ...linha, observacao: e.target.value })} />
      </div>
    </div>
  );
}

export function AdicionarEtapa({ linhas, nova, editar, confirmar, erroData, erroNome }: {
  linhas: LinhaDoCronograma[];
  nova?: LinhaDoCronograma | null;
  editar: (linha: LinhaDoCronograma | null) => void;
  confirmar: () => void;
  erroData?: string;
  erroNome?: string;
}) {
  const opcoes = tiposDisponiveis(linhas);
  const botao = useRef<HTMLButtonElement>(null);
  const seletor = useRef<HTMLSelectElement>(null);
  const emEdicao = Boolean(nova);
  const estavaEmEdicao = useRef(false);
  useEffect(() => {
    if (emEdicao) seletor.current?.focus();
    else if (estavaEmEdicao.current) botao.current?.focus();
    estavaEmEdicao.current = emEdicao;
  }, [emEdicao]);

  function abrir() {
    const tipo = opcoes.includes("evento") ? "evento" : opcoes.includes("outro") ? "outro" : opcoes[0];
    if (!tipo) return;
    editar(novaLinhaDoCronograma(tipo));
  }

  if (!nova) return (
    <Button ref={botao} type="button" size="sm" variant="outline" className="self-start" disabled={!opcoes.length} onClick={abrir}>
      <Plus aria-hidden="true" />Adicionar etapa
    </Button>
  );

  return (
    <fieldset aria-label="Nova etapa" className="grid min-w-0 gap-4 rounded-md border border-border bg-muted/25 p-4"
      onKeyDown={(e) => {
        if (e.key === "Enter" && e.target instanceof HTMLInputElement && !e.nativeEvent.isComposing) {
          e.preventDefault();
          confirmar();
        }
      }}>
      <CamposDaEtapa linha={nova} mudar={editar} erroData={erroData} erroNome={erroNome}
        seletor={
          <div className="grid w-full gap-1.5 @min-[24rem]:min-w-52 @min-[24rem]:flex-1">
            <Label htmlFor="tipo-da-etapa">Tipo de etapa</Label>
            <select ref={seletor} id="tipo-da-etapa" value={nova.tipo} className="h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
              onChange={(e) => {
                const tipo = e.target.value as TipoDeMomento;
                editar({ ...nova, tipo, ate: CAMPOS_DO_MOMENTO[tipo].ate ? nova.ate : "" });
              }}>
              {opcoes.map((tipo) => <option key={tipo} value={tipo}>{tipo === "outro" ? "Etapa personalizada" : ROTULO_DO_MOMENTO[tipo]}</option>)}
            </select>
          </div>
        }
      />
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={() => editar(null)}>Cancelar</Button>
        <Button type="button" size="sm" onClick={confirmar}>Adicionar ao cronograma</Button>
      </div>
    </fieldset>
  );
}

function Etapa({ linha, mudar, erroData, primeira, ultima, mover, remover }: CamposProps & {
  primeira: boolean;
  ultima: boolean;
  mover: (deslocamento: number) => void;
  remover: () => void;
}) {
  const detalhes = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (erroData && detalhes.current) detalhes.current.open = true;
  }, [erroData]);
  const nome = linha.tipo === "outro" ? linha.rotulo.trim() || "Etapa personalizada" : ROTULO_DO_MOMENTO[linha.tipo];
  const horario = [linha.hora, linha.ate && `até ${linha.ate}`].filter(Boolean).join(" ");
  return (
    <details ref={detalhes} className="group">
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-md px-3 py-3 hover:bg-muted/50 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
        <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-primary" />
        <span className="flex min-w-0 flex-1 flex-col gap-x-4 gap-y-0.5 @min-[28rem]:flex-row @min-[28rem]:items-baseline @min-[28rem]:justify-between">
          <span className="break-words [overflow-wrap:anywhere] text-sm font-semibold">{nome}</span>
          <span className="text-xs tabular-nums text-muted-foreground">{[dataParaExibir(linha.data) || "Data a definir", horario].filter(Boolean).join(" · ")}</span>
        </span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground group-open:rotate-180" />
      </summary>
      <div className="grid gap-3 px-3 pb-3 pt-1">
        <CamposDaEtapa linha={linha} mudar={mudar} erroData={erroData} />
        <div className="flex flex-wrap items-center gap-1 border-t border-border/60 pt-2">
          <Button type="button" variant="ghost" size="sm" disabled={primeira} aria-label={`Mover ${nome} para cima`} onClick={() => mover(-1)}><ArrowUp aria-hidden="true" />Subir</Button>
          <Button type="button" variant="ghost" size="sm" disabled={ultima} aria-label={`Mover ${nome} para baixo`} onClick={() => mover(1)}><ArrowDown aria-hidden="true" />Descer</Button>
          <Button type="button" variant="ghost" size="sm" className="ml-auto text-destructive" aria-label={`Remover ${nome}`} onClick={remover}><Trash2 aria-hidden="true" />Remover</Button>
        </div>
      </div>
    </details>
  );
}

export function EtapasDoCronograma({ linhas, erros, mudar }: {
  linhas: LinhaDoCronograma[];
  erros: Partial<Record<`data.${number}`, string>>;
  mudar: (linhas: LinhaDoCronograma[]) => void;
}) {
  if (!linhas.length) return (
    <div className="flex items-center gap-3 rounded-md border border-dashed border-border px-4 py-4">
      <CalendarDays aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
      <p className="text-sm text-muted-foreground">Comece pela data do evento e acrescente as etapas que precisar.</p>
    </div>
  );
  function mover(indice: number, deslocamento: number) {
    const novaOrdem = [...linhas];
    const destino = indice + deslocamento;
    [novaOrdem[indice], novaOrdem[destino]] = [novaOrdem[destino], novaOrdem[indice]];
    mudar(novaOrdem);
  }
  return (
    <ol aria-label="Etapas do cronograma" className="@container divide-y divide-border/70 rounded-md border border-border">
      {linhas.map((linha, i) => (
        <li key={linha.chave}>
          <Etapa linha={linha} erroData={erros[`data.${i}`]} primeira={i === 0} ultima={i === linhas.length - 1}
            mudar={(editada) => mudar(linhas.map((atual, posicao) => posicao === i ? editada : atual))}
            mover={(deslocamento) => mover(i, deslocamento)} remover={() => mudar(linhas.filter((_, posicao) => posicao !== i))} />
        </li>
      ))}
    </ol>
  );
}
