import { ChevronDown } from "lucide-react";

type Opcao = { valor: string; texto: string };

/** Mantém o seletor nativo e mostra o texto completo quando a opção ocupa duas linhas no celular. */
export function SeletorDaAdocao({ id, valor, opcoes, inicial, ocupado, onEscolher }: {
  id: string;
  valor: string;
  opcoes: Opcao[];
  inicial: string;
  ocupado?: boolean;
  onEscolher: (valor: string) => void;
}) {
  return (
    <div className="relative min-w-0 rounded-md border border-input bg-background text-sm text-foreground focus-within:outline-2 focus-within:outline-foco">
      <div aria-hidden="true" className="flex min-h-11 items-center justify-between gap-3 px-3 py-2">
        <span>{opcoes.find((opcao) => opcao.valor === valor)?.texto ?? inicial}</span>
        <ChevronDown className="size-4 shrink-0" />
      </div>
      <select id={id} value={valor} disabled={ocupado} onChange={(evento) => onEscolher(evento.target.value)}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0">
        <option value="">{inicial}</option>
        {opcoes.map((opcao) => <option key={opcao.valor} value={opcao.valor}>{opcao.texto}</option>)}
      </select>
    </div>
  );
}
