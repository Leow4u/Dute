import { Paperclip, X } from "lucide-react";
import { useId, useRef } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import type { ValorDoPreco } from "@/lib/eventos/proposta";

/**
 * Os campos do preço fechado (docs/superpowers/specs/2026-11-26-eventos-design.md,
 * "A confirmação, o 'separar até' e o preço"; eventos, parte 10): o preço, o
 * que ele cobre e a proposta, só para quem escreve valores. O "Confirmar e
 * fechar preço" da agenda e o "Fechar preço" da ficha usam os mesmos. Com a
 * gravação em andamento, os campos ficam como estão; a barra diz o quanto da
 * proposta já subiu. Só rótulos e campos; o nome da proposta escolhida é dado.
 */
export function CamposDoPreco({
  valor,
  aoMudar,
  ocupado,
  erro,
  progresso,
}: {
  valor: ValorDoPreco;
  aoMudar: (valor: ValorDoPreco) => void;
  /** A gravação em andamento: nada muda no meio. */
  ocupado: boolean;
  /** A recusa do preço digitado ("Informe o preço fechado"), no campo dele. */
  erro: string | null;
  /** De 0 a 1, o envio da proposta; null sem envio. */
  progresso: number | null;
}) {
  const idDoPreco = useId();
  const idDoErro = useId();
  const idDoCobre = useId();
  const idDaProposta = useId();
  const entradaDaProposta = useRef<HTMLInputElement>(null);
  return (
    <>
      <div className="flex flex-col gap-2">
        <Label htmlFor={idDoPreco}>Preço fechado</Label>
        <Input
          id={idDoPreco}
          inputMode="decimal"
          autoComplete="off"
          value={valor.preco}
          readOnly={ocupado}
          aria-invalid={erro ? true : undefined}
          aria-describedby={erro ? idDoErro : undefined}
          onChange={(evento) => aoMudar({ ...valor, preco: evento.target.value })}
          className="tabular-nums sm:w-56"
        />
        {erro ? (
          <p id={idDoErro} className="text-xs font-semibold text-destructive-soft-foreground">
            {erro}
          </p>
        ) : null}
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor={idDoCobre}>Cobre</Label>
        <Input id={idDoCobre} maxLength={500} value={valor.cobre} readOnly={ocupado} onChange={(evento) => aoMudar({ ...valor, cobre: evento.target.value })} />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor={idDaProposta}>Proposta</Label>
        <div className="flex min-w-0 items-center gap-2">
          <div className="relative flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-md border border-input bg-background px-3 py-2 text-sm focus-within:outline-hidden focus-within:ring-2 focus-within:ring-foco">
            <Paperclip aria-hidden="true" className="size-4 shrink-0" />
            <span id={`${idDaProposta}-nome`} className="min-w-0 break-all">{valor.proposta?.name ?? "Escolher arquivo"}</span>
            <input
              id={idDaProposta}
              ref={entradaDaProposta}
              type="file"
              accept="application/pdf,image/*"
              disabled={ocupado}
              aria-describedby={`${idDaProposta}-nome`}
              onChange={(evento) => {
                const arquivo = evento.target.files?.[0] ?? null;
                if (arquivo) aoMudar({ ...valor, proposta: arquivo });
              }}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            />
          </div>
          {valor.proposta ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Retirar proposta selecionada"
              disabled={ocupado}
              onClick={() => {
                if (entradaDaProposta.current) {
                  entradaDaProposta.current.value = "";
                  entradaDaProposta.current.focus();
                }
                aoMudar({ ...valor, proposta: null });
              }}
            >
              <X aria-hidden="true" />
            </Button>
          ) : null}
        </div>
        {progresso !== null ? <Progress value={Math.round(progresso * 100)} aria-label="Enviando a proposta" /> : null}
      </div>
    </>
  );
}
