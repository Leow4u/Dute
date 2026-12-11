import { useId, useRef, useState } from "react";

import { BotaoDeAcao } from "@/components/ui/botao-de-acao";
import { Button } from "@/components/ui/button";
import { Dialog, DialogCancelar, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { fmtBRL } from "@/lib/billing-format";
import {
  LIMITE_DE_AJUSTES_MANUAIS,
  centavosComSinal,
  salvarAjustesManuais,
  textoDoValor,
  type AjusteManual,
} from "@/lib/wms/ajuste-manual";
import { cn } from "@/lib/utils";

type Tipo = "desconto" | "acrescimo";

function sinalado(cents: number) {
  return `${cents < 0 ? "− " : "+ "}${fmtBRL(Math.abs(cents) / 100)}`;
}

/**
 * O ajuste manual da fatura (docs/mockups/FaturamentoAjusteManual.dc.html): a lista
 * das linhas avulsas da competência em aberto, com Editar e Remover, e o formulário
 * de Desconto ou Acréscimo. Cada Salvar grava a lista inteira de uma vez.
 */
export function AjusteManual({
  aberto,
  ajustes,
  totalCents,
  competencia,
  cliente,
  versao,
  aoFechar,
  aoSalvar,
}: {
  aberto: boolean;
  ajustes: AjusteManual[];
  /** O total da fatura sem os ajustes: o que o diálogo recalcula a cada mudança. */
  totalCents: number;
  competencia: string;
  cliente: string;
  versao: string | undefined;
  aoFechar: () => void;
  aoSalvar: () => void;
}) {
  const idTipo = useId();
  const [tipo, setTipo] = useState<Tipo>("desconto");
  const [valor, setValor] = useState("");
  const [descricao, setDescricao] = useState("");
  const [editando, setEditando] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const chave = useRef(crypto.randomUUID());

  const somaAtual = ajustes.reduce((soma, linha) => soma + linha.cents, 0);
  const cents = centavosComSinal(valor, tipo);
  const outros = ajustes.filter((linha) => linha.id !== editando);
  const totalDepois = totalCents - somaAtual + outros.reduce((soma, linha) => soma + linha.cents, 0) + (cents ?? 0);
  const negativo = totalDepois < 0;
  const cheio = !editando && ajustes.length >= LIMITE_DE_AJUSTES_MANUAIS;
  const completo = cents !== null && descricao.trim().length > 0 && !negativo && !cheio;

  function limpar() {
    setEditando(null);
    setValor("");
    setDescricao("");
    setTipo("desconto");
    setAviso(null);
  }

  async function gravar(lista: AjusteManual[]) {
    setSalvando(true);
    setAviso(null);
    try {
      await salvarAjustesManuais({
        competencia,
        customer_code: cliente,
        ...(versao ? { expected_review_version: versao } : {}),
        adjustments: lista,
        idempotency_key: chave.current,
      });
      chave.current = crypto.randomUUID();
      limpar();
      aoSalvar();
    } catch (erro) {
      chave.current = crypto.randomUUID();
      setAviso(erro instanceof Error ? erro.message : "Não consegui salvar o ajuste.");
    } finally {
      setSalvando(false);
    }
  }

  function salvarFormulario() {
    if (!completo || cents === null) return;
    const novo: AjusteManual = { id: editando ?? crypto.randomUUID(), description: descricao.trim(), cents };
    void gravar(editando ? ajustes.map((linha) => (linha.id === editando ? novo : linha)) : [...ajustes, novo]);
  }

  function editar(linha: AjusteManual) {
    setEditando(linha.id);
    setTipo(linha.cents < 0 ? "desconto" : "acrescimo");
    setValor(textoDoValor(linha.cents));
    setDescricao(linha.description);
    setAviso(null);
  }

  return (
    <Dialog open={aberto} onOpenChange={(open) => { if (!open && !salvando) { limpar(); aoFechar(); } }}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Ajuste manual</DialogTitle>
        </DialogHeader>
        {ajustes.length ? (
          <ul className="space-y-2">
            {ajustes.map((linha) => (
              <li key={linha.id} className="flex items-center gap-3 rounded-lg border border-border px-3 py-2">
                <span className={cn("rounded-md px-2 py-0.5 text-xs font-bold", linha.cents < 0 ? "bg-destructive-soft text-destructive-soft-foreground" : "bg-success-soft text-success-soft-foreground")}>
                  {linha.cents < 0 ? "Desconto" : "Acréscimo"}
                </span>
                <span className="min-w-0 flex-1 break-words text-sm font-semibold">{linha.description}</span>
                <strong className="tabular-nums text-sm">{sinalado(linha.cents)}</strong>
                <Button type="button" variant="outline" size="sm" disabled={salvando} onClick={() => editar(linha)}>Editar</Button>
                <Button type="button" variant="outline" size="sm" disabled={salvando} onClick={() => void gravar(ajustes.filter((outra) => outra.id !== linha.id))}>Remover</Button>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="space-y-1.5">
          <Label id={idTipo}>Tipo</Label>
          <div role="radiogroup" aria-labelledby={idTipo} className="inline-flex overflow-hidden rounded-md border border-border">
            {(["desconto", "acrescimo"] as const).map((opcao) => (
              <button
                key={opcao}
                type="button"
                role="radio"
                aria-checked={tipo === opcao}
                onClick={() => setTipo(opcao)}
                className={cn("min-h-11 px-5 text-sm font-semibold focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-foco", tipo === opcao ? "bg-foreground text-background" : "bg-card")}
              >
                {opcao === "desconto" ? "Desconto" : "Acréscimo"}
              </button>
            ))}
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
          <div className="space-y-1.5">
            <Label htmlFor="ajuste-valor">Valor (R$)</Label>
            <Input id="ajuste-valor" inputMode="decimal" value={valor} onChange={(evento) => setValor(evento.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ajuste-descricao">Descrição</Label>
            <Input id="ajuste-descricao" maxLength={160} value={descricao} onChange={(evento) => setDescricao(evento.target.value)} />
          </div>
        </div>
        {negativo ? <p role="alert" className="text-sm font-semibold text-destructive">O ajuste deixa o total da fatura negativo.</p> : null}
        {cheio ? <p role="alert" className="text-sm font-semibold text-destructive">O máximo é de {LIMITE_DE_AJUSTES_MANUAIS} ajustes por fatura.</p> : null}
        {aviso ? <p role="alert" className="text-sm font-semibold text-destructive">{aviso}</p> : null}
        <DialogFooter className="items-center sm:justify-between">
          <div>
            <span className="text-sm text-muted-foreground">Total da fatura</span>
            <strong className="block text-xl tabular-nums">{fmtBRL(totalDepois / 100)}</strong>
          </div>
          <div className="flex gap-2">
            {editando ? <Button type="button" variant="outline" disabled={salvando} onClick={limpar}>Cancelar edição</Button> : null}
            <DialogCancelar>Fechar</DialogCancelar>
            <BotaoDeAcao
              estado={salvando ? "andamento" : "repouso"}
              rotulo={editando ? "Salvar alteração" : "Salvar ajuste"}
              andamento="Salvando…"
              bloqueado={!completo}
              onClick={salvarFormulario}
            />
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
