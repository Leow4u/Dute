import { Link } from "wouter";

import { hrefDoOrcamento } from "@/lib/comercial/orcamentos";

export function ProximoPassoComercial({ numero }: { numero: string }) {
  if (import.meta.env.VITE_FIREBASE_PROJECT_ID !== "dute-homolog") return null;
  return (
    <section aria-label="Próximo passo" className="flex flex-col items-start gap-2 rounded-lg border border-border bg-card p-5">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 className="text-base font-semibold text-foreground">Próximo passo</h2>
        <span className="text-sm text-muted-foreground">Demanda {numero}</span>
      </div>
      <Link href={hrefDoOrcamento(numero)} className="text-sm font-medium text-primary-texto underline underline-offset-4">
        Comercial: registrar execução e validar para liberar o faturamento
      </Link>
    </section>
  );
}
