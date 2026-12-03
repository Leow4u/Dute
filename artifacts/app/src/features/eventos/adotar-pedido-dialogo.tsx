import { useId } from "react";
import { BotaoDeAcao, type EstadoDaAcao } from "@/components/ui/botao-de-acao";
import { Button } from "@/components/ui/button";
import { Dialog, DialogCancelar, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { SEM_CANDIDATO, type CandidatoAAdocao } from "@/lib/eventos/adocao";
import type { LinhaDaAgenda } from "@/lib/eventos/agenda";
import { SeletorDaAdocao } from "./seletor-da-adocao";

export type PropsDaAdocao = {
  linha: LinhaDaAgenda;
  candidatos: CandidatoAAdocao[];
  escolhido: string;
  onEscolher: (id: string) => void;
  estado: EstadoDaAcao;
  erro: string | null;
  onAdotar: () => void;
  onFechar: () => void;
  lendo: boolean;
  falhouLeitura: boolean;
  temAnteriores: boolean;
  lendoAnteriores: boolean;
  onLer: () => void;
  onAnteriores: () => void;
  repetir: boolean;
};

export function AdotarPedidoDialogo({ linha, candidatos, escolhido, onEscolher, estado, erro, onAdotar, onFechar, lendo, falhouLeitura, temAnteriores, lendoAnteriores, onLer, onAnteriores, repetir }: PropsDaAdocao) {
  const id = useId();
  const ocupado = estado === "andamento";
  return (
    <Dialog open ocupado={ocupado} onOpenChange={(aberto) => { if (!aberto) onFechar(); }}>
      <DialogContent focoAoFechar={() => document.getElementById(`evento-da-agenda-${linha.id}`)?.querySelector("a")}>
        <DialogHeader>
          <DialogTitle>Adotar um pedido existente</DialogTitle>
          <DialogDescription>{[linha.evento, linha.label, linha.cliente].filter(Boolean).join(" · ")}</DialogDescription>
        </DialogHeader>
        {candidatos.length > 0 && (
          <div className="grid min-w-0 gap-2">
            <Label htmlFor={id}>Pedido</Label>
            <SeletorDaAdocao id={id} valor={escolhido} ocupado={ocupado} onEscolher={onEscolher}
              inicial="Escolha o pedido" opcoes={candidatos.map((item) => ({ valor: item.request_id, texto: item.texto }))} />
          </div>
        )}
        {lendo && <p role="status" className="text-sm text-muted-foreground">Carregando pedidos…</p>}
        {!lendo && !falhouLeitura && !candidatos.length && (
          <p className="text-sm text-muted-foreground">{temAnteriores ? "Nenhum pedido disponível nesta página." : SEM_CANDIDATO}</p>
        )}
        {falhouLeitura && <p role="alert" className="text-sm text-destructive">Não foi possível carregar os pedidos.</p>}
        {falhouLeitura ? (
          <Button type="button" variant="outline" onClick={onLer}>Tentar de novo</Button>
        ) : temAnteriores && (
          <BotaoDeAcao variant="outline" rotulo="Carregar pedidos anteriores" andamento="Carregando anteriores…"
            estado={lendoAnteriores ? "andamento" : "repouso"} bloqueado={ocupado} onClick={onAnteriores} />
        )}
        {erro && <p role="alert" className="text-sm font-semibold text-destructive">{erro}</p>}
        <DialogFooter>
          <DialogCancelar>Voltar</DialogCancelar>
          <BotaoDeAcao estado={estado} rotulo={repetir ? "Tentar de novo" : "Adotar pedido"} andamento="Adotando…"
            bloqueado={!candidatos.length} onClick={onAdotar} />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
