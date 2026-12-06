import { useEffect, useState } from "react";

import { Input } from "@/components/ui/input";
import { dataBr, isoDeDataBr, mascararData } from "@/lib/comercial/clientes";

/**
 * Data em pt-BR (dd/mm/aaaa) na tela. O valor do formulário continua ISO
 * (AAAA-MM-DD), o mesmo que as callables gravam.
 */
export function CampoData({
  id,
  value,
  onChange,
  disabled,
  required,
  invalido = false,
}: {
  id: string;
  value: string;
  onChange: (iso: string) => void;
  disabled?: boolean;
  required?: boolean;
  invalido?: boolean;
}) {
  const [texto, setTexto] = useState(() => (value ? dataBr(value) : ""));
  useEffect(() => {
    setTexto(value ? dataBr(value) : "");
  }, [value]);
  return (
    <Input
      id={id}
      lang="pt-BR"
      inputMode="numeric"
      autoComplete="off"
      placeholder="dd/mm/aaaa"
      maxLength={10}
      value={texto}
      required={required}
      disabled={disabled}
      aria-invalid={invalido || undefined}
      className={invalido ? "border-destructive" : undefined}
      onChange={(evento) => {
        const mascarado = mascararData(evento.target.value);
        setTexto(mascarado);
        if (!mascarado) onChange("");
        else {
          const iso = isoDeDataBr(mascarado);
          if (iso) onChange(iso);
        }
      }}
      onBlur={() => {
        const iso = isoDeDataBr(texto);
        if (iso) {
          onChange(iso);
          setTexto(dataBr(iso));
        }
      }}
    />
  );
}

/** Traz o campo para a área visível, acima do rodapé preso do diálogo. */
export function focarCampo(id: string | null | undefined) {
  if (!id || typeof document === "undefined") return;
  const el = document.getElementById(id);
  if (!(el instanceof HTMLElement)) return;
  el.style.scrollMarginTop = "5.5rem";
  el.style.scrollMarginBottom = "7.5rem";
  try {
    el.scrollIntoView({ block: "center" });
  } catch {
    // Ambiente sem rolagem (teste).
  }
  el.focus({ preventScroll: true });
}
