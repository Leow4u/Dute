import { useId, useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { Input } from "@/components/ui/input";
import { dataParaExibir, lerDataDigitada, problemaDaData } from "@/lib/portal/data-do-campo";

type Props = Omit<ComponentProps<"input">, "type" | "value" | "onChange" | "min"> & {
  value: string;
  onChange: (valor: string) => void;
  min?: string;
  /** O formulário pode fornecer a mensagem do salvamento. null adia o erro até a validação dele. */
  erro?: string | null;
};

export function CampoData({ value, onChange, onBlur, min, erro: erroDoFormulario, ...props }: Props) {
  const idDoErro = useId();
  const [visitado, setVisitado] = useState(false);
  const campo = useRef<HTMLInputElement>(null);
  const cursor = useRef<number | null>(null);
  const exibido = dataParaExibir(value);
  const completo = exibido.length === 10;
  // Repor as barras ao editar o dia ou o mês mantém o cursor junto ao dígito editado.
  useLayoutEffect(() => {
    if (cursor.current === null) return;
    campo.current?.setSelectionRange(cursor.current, cursor.current);
    cursor.current = null;
  });
  const erro = erroDoFormulario === undefined ? (visitado || completo) && problemaDaData(value, min) : erroDoFormulario;
  return (
    <>
      <Input
        {...props}
        ref={campo}
        type="text"
        inputMode="numeric"
        placeholder="dd/mm/aaaa"
        maxLength={10}
        value={exibido}
        aria-invalid={erro ? true : props["aria-invalid"]}
        aria-describedby={[props["aria-describedby"], erro && idDoErro].filter(Boolean).join(" ") || undefined}
        onBlur={(evento) => { setVisitado(true); onBlur?.(evento); }}
        onChange={({ currentTarget }) => {
          const texto = currentTarget.value;
          const valor = lerDataDigitada(texto);
          if (currentTarget.selectionStart !== null && currentTarget.selectionStart < texto.length) {
            const digitos = texto.slice(0, currentTarget.selectionStart).replace(/\D/g, "").length;
            cursor.current = digitos + Number(digitos > 2) + Number(digitos > 4);
          }
          onChange(valor);
        }}
      />
      {erro && <span id={idDoErro} role={erroDoFormulario ? "alert" : undefined} className="text-xs text-destructive">{erro}</span>}
    </>
  );
}
