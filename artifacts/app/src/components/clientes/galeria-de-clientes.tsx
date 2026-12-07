import { Link } from "wouter";
import { ChevronRight, Plus, Search } from "lucide-react";
import { MODULO_ROTULO } from "@workspace/dominio";

import { Codigo, Pilula, QuadroDoCliente, Selo, SeloDaSituacao } from "@/components/clientes/partes";
import { Button } from "@/components/ui/button";
import { CarregandoNaRegiao } from "@/components/ui/carregando-na-regiao";
import { FalhaNaSecao } from "@/components/ui/falha-na-secao";
import { BlocoSemConexao, ErroNaLeitura, useTentandoNoRelogio } from "@/components/ui/erro-na-leitura";
import { Esqueleto } from "@/components/ui/esqueleto";
import { Input } from "@/components/ui/input";
import {
  CUSTOMER_FILTERS,
  CUSTOMER_FILTER_LABEL,
  countCustomerFilters,
  customerHref,
  customerInFilter,
  searchCustomerRows,
  type CustomerFilter,
  type CustomerRow,
} from "@/lib/customer-registry";
import { templateStatusLabel } from "@/lib/operations";
import { cn } from "@/lib/utils";

export type GaleriaProps = {
  estado: "carregando" | "erro" | "pronto";
  erro: string | null;
  tentando: boolean;
  onTentar: () => void;
  rows: CustomerRow[];
  filtro: CustomerFilter;
  onFiltro: (filtro: CustomerFilter) => void;
  busca: string;
  onBusca: (busca: string) => void;
  /** A leitura das posições (a zona de cada cliente): sem ela, a zona não é afirmada. */
  zonas: "carregando" | "erro" | "pronto";
  /** A leitura das pessoas (quantas entram no portal): sem ela, nunca "0 no portal". */
  pessoas?: "carregando" | "erro" | "pronto";
  /** Módulos contratados no cartão, onde a plataforma está liberada. */
  comModulos: boolean;
  onNovo: () => void;
  /**
   * A nova tentativa das leituras dos números (as prateleiras e as pessoas):
   * na falha, o aviso com "Tentar de novo" em cima dos cartões, que mostram
   * "—"; na demora da leitura dos clientes, o "Tentar de novo" dos 10 s.
   */
  tentarLeituras?: { tentando: boolean; onTentar: () => unknown };
  /** A leitura dos clientes falhou por falta de conexão: o aviso da conexão, e não o erro vermelho. */
  semConexao?: boolean;
};

/** O que não foi lido, em palavras: a falha dos números nunca fica só no "—" dos cartões. */
function falhaDosNumeros(zonas: GaleriaProps["zonas"], pessoas: NonNullable<GaleriaProps["pessoas"]>): string | null {
  const fontes = [zonas === "erro" ? "as prateleiras" : null, pessoas === "erro" ? "as pessoas" : null].filter(Boolean);
  return fontes.length ? `Não foi possível ler ${fontes.join(" e ")}.` : null;
}

const VAZIO_DO_FILTRO: Record<CustomerFilter, string> = {
  todos: "Nenhum cliente ativo",
  com_portal: "Nenhum cliente com portal",
  sem_portal: "Nenhum cliente sem portal",
  arquivados: "Nenhum cliente arquivado",
};

function Contagem({ children, ativa }: { children: number; ativa: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex min-w-0 items-center justify-center text-base font-bold leading-tight tabular-nums @lg/clientes:h-5 @lg/clientes:min-w-5 @lg/clientes:rounded-full @lg/clientes:px-1.5 @lg/clientes:text-xs",
        ativa ? "text-foreground @lg/clientes:bg-foreground/10" : "text-muted-foreground @lg/clientes:bg-foreground/5",
      )}
    >
      {children}
    </span>
  );
}

function Numero({ valor, rotulo }: { valor: React.ReactNode; rotulo: string }) {
  return (
    <div className="flex min-w-0 flex-col-reverse justify-end gap-1">
      <dt className="wrap-anywhere text-xs font-semibold leading-snug text-muted-foreground">{rotulo}</dt>
      <dd className="text-xl font-extrabold leading-none tracking-tight tabular-nums">{valor}</dd>
    </div>
  );
}

/** "Rua C", "Ruas A e B": sem quebra de linha no meio (espaço que não quebra). */
export function ruasDaZona(aisles: readonly string[]): string {
  const ruas = aisles.length === 1 ? `Rua ${aisles[0]}` : `Ruas ${aisles.join(", ").replace(/, ([^,]*)$/, " e $1")}`;
  return ruas.replace(/ /g, "\u00a0");
}

function zonaCurta(row: CustomerRow): string {
  if (!row.zone || row.zone.positions === 0) return "zona a definir";
  return `${row.zone.positions === 1 ? "prateleira" : "prateleiras"} · ${ruasDaZona(row.zone.aisles)}`;
}

/**
 * O número que ainda não foi lido (carregamento v2, parte 13e): o bloco do
 * esqueleto enquanto lê, "—" quando a leitura falhou; nunca o zero nem a
 * reticência solta.
 */
export function ValorNaoLido({ estado }: { estado: "carregando" | "erro" }) {
  return estado === "carregando" ? <Esqueleto forma="contagem" /> : <>—</>;
}

function CartaoDoCliente({
  row,
  comModulos,
  zonas,
  pessoas,
}: {
  row: CustomerRow;
  comModulos: boolean;
  zonas: GaleriaProps["zonas"];
  pessoas: NonNullable<GaleriaProps["pessoas"]>;
}) {
  const { profile } = row;
  const semPortal = profile.template.portal === null;
  const prateleiras = row.zone && row.zone.positions > 0 ? row.zone.positions : null;
  const zonaLida = zonas === "pronto";
  const resumo = [
    zonaLida && prateleiras ? `${prateleiras} ${prateleiras === 1 ? "prateleira" : "prateleiras"}` : null,
    !semPortal && pessoas === "pronto" && row.people > 0 ? `${row.people} no portal` : null,
  ].filter(Boolean).join(" · ");
  return (
    <li className="min-w-0">
      <Link
        href={customerHref(row.code)}
        className="group flex h-full w-full min-w-0 flex-col items-stretch gap-2.5 p-3.5 text-left text-foreground transition-colors hover:bg-muted/40 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-foco @2xl/clientes:gap-4 @2xl/clientes:rounded-lg @2xl/clientes:border @2xl/clientes:border-border @2xl/clientes:bg-card @2xl/clientes:p-5 @2xl/clientes:hover:border-foreground/30"
      >
        <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 @2xl/clientes:grid-cols-[auto_minmax(0,1fr)]">
          <QuadroDoCliente row={row} tamanho="pequeno" />
          <div className="min-w-0 self-center">
            <h2 className="wrap-anywhere text-base font-bold leading-snug @2xl/clientes:text-lg">{row.name}</h2>
            <p className="mt-0.5 wrap-anywhere font-mono text-xs leading-snug text-muted-foreground">{row.code}</p>
          </div>
          <ChevronRight className="mt-1 size-4 text-muted-foreground @2xl/clientes:hidden" aria-hidden="true" />
          <div className="col-span-2 col-start-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 @2xl/clientes:col-span-full">
            <SeloDaSituacao row={row} />
            <span className="min-w-0 wrap-anywhere text-sm text-muted-foreground">{profile.template.label}</span>
            {profile.pack ? <Codigo>{profile.pack.key}</Codigo> : null}
            {profile.template.status === "building" ? <Selo tom="amber">{templateStatusLabel(profile.template)}</Selo> : null}
          </div>
          {resumo && (
            <p className="col-span-2 col-start-2 text-xs text-muted-foreground @2xl/clientes:hidden">{resumo}</p>
          )}
        </div>
        <dl className="hidden grid-cols-3 gap-3 border-t border-border/60 pt-4 @2xl/clientes:grid">
          <Numero valor={zonaLida ? (prateleiras ?? "—") : <ValorNaoLido estado={zonas} />} rotulo={zonaLida ? zonaCurta(row) : "prateleiras"} />
          <Numero valor={semPortal ? "—" : pessoas === "pronto" ? row.people : <ValorNaoLido estado={pessoas} />} rotulo={semPortal ? "sem portal" : "no portal"} />
          <Numero
            valor={profile.skuPrefix ? <Codigo destaque>{profile.skuPrefix}</Codigo> : <Selo tom="warn">A definir</Selo>}
            rotulo="sigla do SKU"
          />
        </dl>
        <div className="mt-auto hidden min-w-0 items-center gap-1.5 @2xl/clientes:flex">
          {comModulos && (
            <span className="flex min-w-0 flex-1 flex-wrap gap-1.5">
              {profile.modules.map((modulo) => (
                <Pilula key={modulo}>{MODULO_ROTULO[modulo]}</Pilula>
              ))}
            </span>
          )}
          <ChevronRight className="ml-auto size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
        </div>
      </Link>
    </li>
  );
}

export function GaleriaDeClientes({
  estado,
  erro,
  tentando,
  onTentar,
  rows,
  filtro,
  onFiltro,
  busca,
  onBusca,
  zonas,
  pessoas = "pronto",
  comModulos,
  onNovo,
  tentarLeituras,
  semConexao = false,
}: GaleriaProps) {
  // A nova tentativa no relógio da espera (junção das partes 10 e 13): "Tentando de novo…" só depois de 300 ms, e a
  // que falha de novo antes não pisca o botão nem muda o alerta. O bloco da conexão já tem o relógio dele.
  const tentandoNoRelogio = useTentandoNoRelogio(tentando);
  const falhaNosNumeros = estado === "pronto" && rows.length > 0 ? falhaDosNumeros(zonas, pessoas) : null;
  const contagem = countCustomerFilters(rows);
  const visiveis = searchCustomerRows(
    rows.filter((row) => customerInFilter(row, filtro)),
    busca,
  );
  return (
    <div className="@container/clientes flex min-w-0 flex-col gap-4">
      <header className="grid min-w-0 gap-3">
        <div className="flex min-w-0 items-center justify-between gap-3">
          <h1 className="text-3xl font-extrabold tracking-tight">Clientes</h1>
          <Button type="button" onClick={onNovo} disabled={estado === "carregando"}>
            <Plus aria-hidden="true" />
            Novo cliente
          </Button>
        </div>
        {estado === "pronto" && rows.length > 0 && (
          <div className="grid min-w-0 gap-2 @3xl/clientes:grid-cols-[minmax(0,1fr)_auto] @3xl/clientes:items-center @3xl/clientes:gap-4">
            <label className="relative block min-w-0 @3xl/clientes:max-w-sm">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                type="search"
                aria-label="Buscar cliente"
                placeholder="Nome, código ou CNPJ"
                value={busca}
                onChange={(event) => onBusca(event.target.value)}
                className="w-full pl-9"
              />
            </label>
            <div role="group" aria-label="Filtrar clientes" className="grid min-w-0 grid-cols-2 gap-0.5 rounded-lg bg-muted p-1 @min-[21rem]/clientes:grid-cols-4 @3xl/clientes:flex">
              {CUSTOMER_FILTERS.map((item) => (
                <button
                  key={item}
                  type="button"
                  aria-pressed={filtro === item}
                  onClick={() => onFiltro(item)}
                  className={cn(
                    "flex min-w-0 items-center justify-center gap-1.5 rounded-md border px-1 py-1 text-xs font-semibold transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-foco @min-[21rem]/clientes:flex-col-reverse @min-[21rem]/clientes:gap-0.5 @lg/clientes:flex-row @lg/clientes:gap-1.5 @lg/clientes:px-2.5 @lg/clientes:text-sm",
                    filtro === item ? "border-border bg-card text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span className="wrap-anywhere">{CUSTOMER_FILTER_LABEL[item]}</span>
                  <Contagem ativa={filtro === item}>{contagem[item]}</Contagem>
                </button>
              ))}
            </div>
          </div>
        )}
      </header>

      {estado === "carregando" ? (
        <div className="rounded-lg border border-border bg-card px-5 py-5">
          <CarregandoNaRegiao rotulo="Carregando clientes…" continuaARota onTentar={onTentar} />
        </div>
      ) : estado === "erro" && semConexao ? (
        <BlocoSemConexao tentando={tentando} onTentar={onTentar} />
      ) : estado === "erro" ? (
        <ErroNaLeitura
          mensagem={erro ?? "Não foi possível carregar os clientes."}
          tentando={tentandoNoRelogio}
          onTentar={() => {
            if (!tentando) onTentar();
          }}
        />
      ) : rows.length === 0 ? (
        <p role="status" className="rounded-lg border border-border bg-card px-5 py-12 text-center text-sm font-bold text-muted-foreground">
          Nenhum cliente cadastrado
        </p>
      ) : visiveis.length === 0 ? (
        <p role="status" className="rounded-lg border border-border bg-card px-5 py-12 text-center text-sm font-bold text-muted-foreground">
          {busca.trim() ? "Nenhum cliente encontrado" : VAZIO_DO_FILTRO[filtro]}
        </p>
      ) : (
        <>
          {falhaNosNumeros && tentarLeituras ? (
            <FalhaNaSecao
              mensagem={falhaNosNumeros}
              tentando={tentarLeituras.tentando}
              onTentar={tentarLeituras.onTentar}
              className="rounded-lg border border-destructive-soft-border bg-destructive-soft px-5 py-3"
            />
          ) : null}
          <ul
            aria-label="Clientes"
            className="grid min-w-0 grid-cols-1 divide-y divide-border rounded-lg border border-border bg-card @2xl/clientes:grid-cols-2 @2xl/clientes:gap-4 @2xl/clientes:divide-y-0 @2xl/clientes:border-0 @2xl/clientes:bg-transparent @6xl/clientes:grid-cols-3"
          >
            {visiveis.map((row) => (
              <CartaoDoCliente key={row.code} row={row} comModulos={comModulos} zonas={zonas} pessoas={pessoas} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
