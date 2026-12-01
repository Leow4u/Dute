import { useId } from "react";

import { BotaoDeAcao, type EstadoDaAcao } from "@/components/ui/botao-de-acao";
import { Dialog, DialogCancelar, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { LinhaDaAgenda } from "@/lib/eventos/agenda";

/**
 * "Confirmar" da agenda dos eventos (docs/superpowers/specs/2026-11-26-eventos-design.md,
 * "A confirmação, o 'separar até' e o preço"; eventos, parte 7): a
 * coordenação confirma a edição enviada com o "separar até", que começa na
 * proposta (a véspera da entrega no local; sem ela, a do evento). Com a
 * confirmação em andamento, nada fecha o diálogo; a recusa do servidor fica
 * nele, e o botão volta a "Confirmar" (ou diz "Tentar de novo" depois de um
 * resultado incerto, pelo `rotulo`). A parte 10 põe aqui o preço e o rótulo
 * "Confirmar e fechar preço".
 */
export function ConfirmarEdicaoDialogo({
  linha,
  separarAte,
  onSepararAte,
  estado,
  erro,
  onConfirmar,
  onFechar,
  rotulo = "Confirmar",
}: {
  linha: LinhaDaAgenda;
  /** AAAA-MM-DD, como o campo de data o dá; "" pede o padrão ao servidor. */
  separarAte: string;
  onSepararAte: (valor: string) => void;
  estado: EstadoDaAcao;
  /** A recusa do servidor, com a frase dele. */
  erro: string | null;
  onConfirmar: () => void;
  onFechar: () => void;
  /** O rótulo do confirmar: "Tentar de novo" depois de um resultado incerto. */
  rotulo?: string;
}) {
  const idDoCampo = useId();
  return (
    <Dialog
      open
      ocupado={estado === "andamento"}
      onOpenChange={(aberto) => {
        if (!aberto) onFechar();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Confirmar a edição</DialogTitle>
          <DialogDescription>{`${linha.evento} · ${linha.cliente}`}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          <Label htmlFor={idDoCampo}>Separar até</Label>
          <Input id={idDoCampo} type="date" value={separarAte} onChange={(evento) => onSepararAte(evento.target.value)} className="sm:w-56" />
        </div>
        {erro ? (
          <p role="alert" className="text-sm font-semibold text-destructive">
            {erro}
          </p>
        ) : null}
        <DialogFooter>
          <DialogCancelar>Voltar</DialogCancelar>
          <BotaoDeAcao estado={estado} rotulo={rotulo} andamento="Confirmando…" onClick={onConfirmar} />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
