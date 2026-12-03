import { useId, useState } from "react";

import { BotaoDeAcao, type EstadoDaAcao } from "@/components/ui/botao-de-acao";
import { Dialog, DialogCancelar, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { LinhaDaAgenda } from "@/lib/eventos/agenda";
import { precoDosCampos, rotuloDoConfirmar, type ValorDoPreco } from "@/lib/eventos/proposta";

import { CamposDoPreco } from "./campos-do-preco";

/**
 * "Confirmar" da agenda dos eventos (docs/superpowers/specs/2026-11-26-eventos-design.md,
 * "A confirmação, o 'separar até' e o preço"; eventos, partes 7 e 10): a
 * coordenação confirma a edição enviada com o "separar até", que começa na
 * proposta (a véspera da entrega no local; sem ela, a do evento). Quem
 * escreve valores (owner e admin) fecha o preço no mesmo ato: o preço, o que
 * ele cobre e a proposta, e o botão "Confirmar e fechar preço"; o interno vê
 * só o "separar até". O preço que não vira centavos pede o preço no campo, e
 * nada se manda. Com a confirmação em andamento, nada fecha o diálogo; a
 * recusa do servidor fica nele, e o botão volta ao rótulo dele (ou diz
 * "Tentar de novo" depois de um resultado incerto, pelo `rotulo`).
 */
export function ConfirmarEdicaoDialogo({
  linha,
  separarAte,
  onSepararAte,
  estado,
  erro,
  onConfirmar,
  onFechar,
  rotulo,
  preco = null,
  onPreco,
  progresso = null,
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
  /** Os campos do preço, de quem escreve valores; null (o padrão) para quem não escreve. */
  preco?: ValorDoPreco | null;
  onPreco?: (valor: ValorDoPreco) => void;
  /** De 0 a 1, o envio da proposta; null sem envio. */
  progresso?: number | null;
}) {
  const idDoCampo = useId();
  // O preço errado só se diz depois do primeiro toque no confirmar: enquanto a pessoa digita, "9." ainda não é erro.
  const [tentou, setTentou] = useState(false);
  const doPreco = preco ? precoDosCampos(preco) : null;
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
          <Input id={idDoCampo} type="date" value={separarAte} readOnly={estado === "andamento"} onChange={(evento) => onSepararAte(evento.target.value)} className="sm:w-56" />
        </div>
        {preco ? (
          <CamposDoPreco
            valor={preco}
            aoMudar={(valor) => onPreco?.(valor)}
            ocupado={estado === "andamento"}
            erro={tentou ? doPreco?.erro ?? null : null}
            progresso={progresso}
          />
        ) : null}
        {erro ? (
          <p role="alert" className="text-sm font-semibold text-destructive">
            {erro}
          </p>
        ) : null}
        <DialogFooter>
          <DialogCancelar>Voltar</DialogCancelar>
          <BotaoDeAcao
            estado={estado}
            rotulo={rotulo ?? rotuloDoConfirmar(preco !== null)}
            andamento="Confirmando…"
            onClick={() => {
              setTentou(true);
              if (doPreco?.erro) return;
              onConfirmar();
            }}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
