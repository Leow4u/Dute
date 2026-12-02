import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * O botão que abre o seletor de arquivos da ficha da edição (eventos, partes
 * 8 e 9): o input fica dentro do rótulo, escondido. O "Adicionar fotos", o
 * "Adicionar" das Fotos, o "Anexar" dos Documentos e o "Fotos do retorno".
 */
export function BotaoDeArquivo({
  id,
  rotulo,
  icone,
  accept,
  capture,
  multiple,
  primario = false,
  pequeno = false,
  onArquivos,
}: {
  id?: string;
  rotulo: string;
  icone: ReactNode;
  accept: string;
  capture?: "environment";
  multiple?: boolean;
  primario?: boolean;
  pequeno?: boolean;
  onArquivos: (arquivos: File[]) => void;
}) {
  return (
    <label
      className={cn(
        "inline-flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-md font-semibold focus-within:outline-hidden focus-within:ring-2 focus-within:ring-foco",
        pequeno ? "h-8 px-3 text-xs" : "h-10 px-4 text-sm",
        primario ? "bg-primary text-primary-foreground hover:bg-primary-hover" : "border border-border bg-card text-foreground hover:bg-muted",
      )}
    >
      {icone}
      {rotulo}
      <input
        id={id}
        type="file"
        accept={accept}
        capture={capture}
        multiple={multiple}
        className="sr-only"
        onChange={(evento) => {
          const arquivos = Array.from(evento.target.files ?? []);
          evento.target.value = "";
          if (arquivos.length) onArquivos(arquivos);
        }}
      />
    </label>
  );
}
