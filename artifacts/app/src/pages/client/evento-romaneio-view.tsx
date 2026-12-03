import { ArrowLeft, Printer } from "lucide-react";
import { Link } from "wouter";

import { Button } from "@/components/ui/button";
import { CarregandoNaRegiao } from "@/components/ui/carregando-na-regiao";
import { FaixaAoVivo, FalhaAoVivo, type LeituraAoVivoNaTela } from "@/components/ui/erro-na-leitura";
import { RomaneioDocumento } from "@/features/warehouse-ops/romaneio-documento";
import type { EstadoDoRomaneioDoEvento } from "@/lib/eventos/romaneio";
import type { FolhaDoRomaneio } from "@/lib/warehouse-ops/romaneio";

const MENSAGENS = {
  nao_encontrada: "Edição não encontrada",
  sem_pedido: "Esta edição não tem pedido.",
  em_separacao: "Pedido em separação",
  erro: "Não foi possível carregar o romaneio.",
};

export function EventoRomaneioView({ estado, folha, voltar, onImprimir, leitura }: {
  estado: EstadoDoRomaneioDoEvento;
  folha: FolhaDoRomaneio | null;
  voltar: { href: string; rotulo: string };
  onImprimir: () => void;
  leitura?: LeituraAoVivoNaTela;
}) {
  const pronto = estado === "pronto" && folha !== null;
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 px-4 py-6 text-foreground md:px-8 print:block">
      <div className="no-print flex flex-wrap items-center gap-3">
        <Button asChild variant="ghost" size="sm" className="h-auto max-w-full whitespace-normal text-left">
          <Link href={voltar.href}><ArrowLeft aria-hidden="true" />{voltar.rotulo}</Link>
        </Button>
        <h1 className="text-xl font-bold tracking-tight">Romaneio</h1>
        <Button type="button" onClick={onImprimir} disabled={!pronto} className="ml-auto">
          <Printer aria-hidden="true" /> Imprimir
        </Button>
      </div>
      {estado === "carregando" ? (
        <CarregandoNaRegiao rotulo="Carregando o romaneio…" continuaARota onTentar={leitura?.tentar} />
      ) : estado === "erro" && leitura ? (
        <FalhaAoVivo leitura={leitura} mensagem={MENSAGENS.erro} />
      ) : pronto ? (
        <>
          {leitura ? <FaixaAoVivo leitura={leitura} objeto="romaneio" className="no-print" /> : null}
          <div role="region" aria-label="Folha do romaneio" tabIndex={0} className="overflow-x-auto rounded-lg border border-border bg-muted p-4 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-foco print:overflow-visible print:border-0 print:p-0">
            <RomaneioDocumento folha={folha} />
          </div>
        </>
      ) : (
        <p role={estado === "erro" ? "alert" : undefined} className="rounded-lg border border-border bg-card px-5 py-7 text-center text-sm font-semibold text-muted-foreground">
          {MENSAGENS[estado === "pronto" ? "nao_encontrada" : estado]}
        </p>
      )}
    </div>
  );
}
