import { useId, useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { Input } from "@/components/ui/input";
import { dataAoLadoQuandoAnoCompletado, dataParaExibir, lerDataDigitada, problemaDaData } from "@/lib/portal/data-do-campo";
import { cn } from "@/lib/utils";

type Props = Omit<ComponentProps<"input">, "type" | "value" | "onChange" | "min"> & {
  value: string;
  onChange: (valor: string) => void;
  min?: string;
  /** "08/12" sem ano vira o ano corrente, ou o seguinte se o dia já passou. */
  completarSemAno?: boolean;
  /** Relógio para completar o ano. A tela usa o de agora; o teste fixa o dia. */
  agora?: Date;
  /** O formulário pode fornecer a mensagem do salvamento. null adia o erro até a validação dele. */
  erro?: string | null;
};

export function CampoData({ value, onChange, onBlur, min, completarSemAno = false, agora, erro: erroDoFormulario, ...props }: Props) {
  const idDoErro = useId();
  const idDoAno = useId();
  const [visitado, setVisitado] = useState(false);
  // A data com o ano que o campo completou sozinho, para mostrar ao lado antes de salvar.
  const [anoCompletado, setAnoCompletado] = useState<string | null>(null);
  const campo = useRef<HTMLInputElement>(null);
  const cursor = useRef<number | null>(null);
  const exibido = dataParaExibir(value);
  const completo = exibido.length === 10;
  const anoAoLado = anoCompletado && anoCompletado === dataParaExibir(value) ? anoCompletado : null;
  // Repor as barras ao editar o dia ou o mês mantém o cursor junto ao dígito editado.
  useLayoutEffect(() => {
    if (cursor.current === null) return;
    campo.current?.setSelectionRange(cursor.current, cursor.current);
    cursor.current = null;
  });
  const erro = erroDoFormulario === undefined ? (visitado || completo) && problemaDaData(value, min) : erroDoFormulario;

  function aplicar(texto: string): string {
    const opcoes = { completarSemAno, agora };
    const valor = lerDataDigitada(texto, opcoes);
    const aoLado = completarSemAno ? dataAoLadoQuandoAnoCompletado(texto, { agora }) : null;
    if (aoLado) setAnoCompletado(aoLado);
    else if (dataParaExibir(valor) !== anoCompletado) setAnoCompletado(null);
    return valor;
  }

  return (
    <>
      <div className="flex min-w-0 items-center gap-2">
        <Input
          {...props}
          ref={campo}
          type="text"
          inputMode="numeric"
          placeholder="dd/mm/aaaa"
          maxLength={10}
          value={exibido}
          className={cn("min-w-0 flex-1", props.className)}
          aria-invalid={erro ? true : props["aria-invalid"]}
          aria-describedby={[props["aria-describedby"], anoAoLado && idDoAno, erro && idDoErro].filter(Boolean).join(" ") || undefined}
          onBlur={(evento) => {
            setVisitado(true);
            const normalizado = aplicar(evento.currentTarget.value);
            if (normalizado !== value) onChange(normalizado);
            onBlur?.(evento);
          }}
          onChange={({ currentTarget }) => {
            const texto = currentTarget.value;
            if (currentTarget.selectionStart !== null && currentTarget.selectionStart < texto.length) {
              const digitos = texto.slice(0, currentTarget.selectionStart).replace(/\D/g, "").length;
              cursor.current = digitos + Number(digitos > 2) + Number(digitos > 4);
            }
            onChange(aplicar(texto));
          }}
        />
        {anoAoLado ? (
          <span id={idDoAno} data-ano-completado="" className="shrink-0 text-sm font-semibold tabular-nums text-foreground">
            {anoAoLado}
          </span>
        ) : null}
      </div>
      {erro && <span id={idDoErro} role={erroDoFormulario ? "alert" : undefined} className="text-xs text-destructive">{erro}</span>}
    </>
  );
}
