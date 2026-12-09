import { useId, useState, type ReactNode } from "react";
import { Pencil, Plus } from "lucide-react";
import type {
  BillingEvidence,
  BillingReviewItem,
  LineItem,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AUTO_LABELS, fmtBRL } from "@/lib/billing-format";
import { formatarDataInterna } from "@/lib/data-interna";
import { isAdValoremLine, storagePalletLabel } from "@/lib/invoice-view";

export type EdicaoDeLinha = {
  quantidade: string | null;
  motivo: string;
  palletsDeMoveis: string | null;
};
export type LinhaDaRevisao = {
  linha: LineItem;
  revisao?: BillingReviewItem;
  origem?: BillingEvidence;
  edicao: EdicaoDeLinha;
  pendencia: string | null;
  campoInvalido: "quantidade" | "moveis" | null;
  ajustada: boolean;
  revisada: boolean;
  digitada: boolean;
};

export function edicaoSalva(
  revisao?: BillingReviewItem,
  detalheCongelado?: number | null,
): EdicaoDeLinha {
  const moveis =
    revisao === undefined ? detalheCongelado : revisao.furniture_pallet_qty;
  return {
    quantidade:
      revisao?.override_qty == null ? null : String(revisao.override_qty),
    motivo: revisao?.internal_note ?? "",
    palletsDeMoveis: moveis == null ? null : String(moveis),
  };
}

function quantidadeInvalida(edicao: EdicaoDeLinha) {
  if (edicao.quantidade === null) return false;
  const valor = Number(edicao.quantidade);
  return (
    edicao.quantidade.trim() === "" || !Number.isFinite(valor) || valor < 0
  );
}

export function revisarLinha(
  linha: LineItem,
  revisao?: BillingReviewItem,
  origem?: BillingEvidence,
  digitada?: EdicaoDeLinha,
): LinhaDaRevisao {
  const edicao = digitada ?? edicaoSalva(revisao, linha.furniture_pallet_qty);
  let pendencia = digitada ? null : (revisao?.pending_reason ?? null);
  let campoInvalido: LinhaDaRevisao["campoInvalido"] = null;
  const total = Number(
    edicao.quantidade ?? revisao?.suggested_qty ?? linha.qtde,
  );
  const temMoveis =
    linha.furniture_pallet_qty !== undefined && edicao.palletsDeMoveis !== null;
  const moveis =
    edicao.palletsDeMoveis === "" ? NaN : Number(edicao.palletsDeMoveis);
  const ajustada = edicao.quantidade !== null || Boolean(edicao.motivo.trim());
  const novoTotalDePallets =
    linha.furniture_pallet_qty !== undefined &&
    edicao.quantidade !== null &&
    total !== revisao?.override_qty;
  if (quantidadeInvalida(edicao)) {
    campoInvalido = "quantidade";
    pendencia = "Informe uma quantidade maior ou igual a zero.";
  } else if (
    (temMoveis || novoTotalDePallets) &&
    !Number.isSafeInteger(total)
  ) {
    campoInvalido = "quantidade";
    pendencia = "Informe um total inteiro de pallets.";
  } else if (temMoveis && (!Number.isSafeInteger(moveis) || moveis < 0)) {
    campoInvalido = "moveis";
    pendencia =
      "Informe uma quantidade inteira de pallets de móveis, maior ou igual a zero.";
  } else if (temMoveis && moveis > total) {
    campoInvalido = "moveis";
    pendencia = `Os pallets de móveis devem estar incluídos nos ${total.toLocaleString("pt-BR")} pallets do total.`;
  } else if (linha.auto && edicao.quantidade !== null && !edicao.motivo.trim())
    pendencia = "Informe o motivo do ajuste da quantidade automática.";
  else if (
    linha.auto &&
    origem &&
    origem.status !== "verified" &&
    edicao.quantidade === null
  ) {
    pendencia =
      "Confirme a quantidade a cobrar. A apuração automática está incompleta.";
  }
  return {
    linha,
    revisao,
    origem,
    edicao,
    pendencia,
    campoInvalido,
    digitada: Boolean(digitada),
    ajustada,
    revisada: ajustada || temMoveis,
  };
}

const colunas =
  "grid min-w-0 grid-cols-2 gap-x-3 gap-y-2 md:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.1fr)]";

function LinhaDoServico({
  item,
  editavel,
  alterar,
  fichaDoFrete,
}: {
  fichaDoFrete?: ReactNode;
  item: LinhaDaRevisao;
  editavel: boolean;
  alterar: (edicao: EdicaoDeLinha) => void;
}) {
  const { linha, revisao, origem, edicao, pendencia, ajustada } = item;
  const [abrir, setAbrir] = useState<boolean | null>(null);
  const detalhes = useId();
  const aviso = useId();
  const ajudaDoDetalhe = useId();
  const nome = linha.item;
  const sugerida = revisao?.suggested_qty ?? linha.qtde;
  const adValorem = isAdValoremLine(linha);
  const detalhaPallets = linha.furniture_pallet_qty !== undefined;
  const totalDePallets = Number(edicao.quantidade ?? sugerida);
  const medida = (q: number) =>
    adValorem
      ? fmtBRL(q)
      : [
          q.toLocaleString("pt-BR", { maximumFractionDigits: 12 }),
          linha.unidade,
        ]
          .filter(Boolean)
          .join(" ");
  const tarifa = adValorem
    ? `${(linha.valor_unit * 100).toLocaleString("pt-BR", { maximumFractionDigits: 12 })}%`
    : linha.valor_unit.toLocaleString("pt-BR", {
        style: "currency",
        currency: "BRL",
        maximumFractionDigits: 12,
      });
  const ajustando = editavel && (abrir ?? item.digitada);
  const rotulo = linha.auto ? "Ajustar" : "Lançar";
  const IconeDaAcao = linha.auto ? Pencil : Plus;
  const referencias = origem?.references ?? [];
  const entradaQuantidade = (
    <label className="grid min-w-0 gap-1 text-xs text-muted-foreground">
      {adValorem ? "Base de cálculo (R$)" : "Quantidade"}
      <Input
        type="number"
        min={0}
        step={detalhaPallets ? 1 : "any"}
        inputMode={detalhaPallets ? "numeric" : "decimal"}
        aria-label={`Quantidade de ${nome}`}
        aria-invalid={item.campoInvalido === "quantidade" || undefined}
        aria-describedby={pendencia ? aviso : undefined}
        value={edicao.quantidade ?? String(sugerida)}
        onChange={(e) => alterar({ ...edicao, quantidade: e.target.value })}
        className="h-11 w-full max-w-36 text-base text-foreground tabular-nums"
      />
    </label>
  );
  return (
    <article
      className="min-w-0 border-t border-border px-4 py-3 sm:px-5"
      aria-label={nome}
    >
      <div className={colunas}>
        <h3 className="col-span-2 min-w-0 break-words font-semibold md:col-span-1">
          {nome}
        </h3>
        <dl className="contents text-sm tabular-nums">
          {[
            [adValorem ? "Base de cálculo" : "Quantidade", medida(linha.qtde)],
            ["Tarifa", tarifa],
            ["Subtotal", fmtBRL(linha.total)],
          ].map(([titulo, valor]) => (
            <div key={titulo} className={titulo === "Tarifa" ? "hidden min-w-0 md:block md:text-right" : "min-w-0 last:text-right md:text-right"}>
              <dt className="text-xs text-muted-foreground md:sr-only">
                {titulo}
              </dt>
              <dd
                className={
                  titulo === "Subtotal"
                    ? "break-words font-semibold"
                    : "break-words"
                }
              >
                {valor}
              </dd>
            </div>
          ))}
        </dl>
      </div>
      {detalhaPallets && (
        <p className="mt-1 text-sm text-muted-foreground">
          {linha.furniture_pallet_qty == null
            ? "Pallets de móveis não informados."
            : storagePalletLabel({
                group: linha.grupo,
                furniture: linha.furniture_pallet_qty,
                total: linha.qtde,
              })}
        </p>
      )}
      {(ajustada || (origem && origem.status !== "verified")) && (
        <div className="mt-1 flex flex-wrap gap-x-2 text-sm">
          {origem && origem.status !== "verified" && (
            <strong className="text-warning-soft-foreground">
              {origem.status === "partial" ? "Apuração parcial" : "Sem evidência"}
            </strong>
          )}
          {ajustada && <span className="font-medium">{linha.auto ? "Ajustada" : "Lançada"}</span>}
        </div>
      )}
      <div className="relative mt-1">
        {editavel && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="absolute right-0 top-0 min-h-11 border-primary/50 bg-info-soft text-info-soft-foreground hover:border-primary hover:bg-info-soft-border active:bg-info-soft-border"
            aria-controls={detalhes}
            aria-expanded={ajustando}
            aria-label={`${rotulo} ${nome}`}
            onClick={() => setAbrir(!ajustando)}
          >
            <IconeDaAcao aria-hidden="true" />
            {rotulo}
          </Button>
        )}
        <details className="text-sm">
          <summary className="min-h-11 w-fit cursor-pointer content-center rounded-sm pr-3 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
            Ver origem
          </summary>
          <div className="mb-1 space-y-1 border-l-2 border-border pl-3 text-muted-foreground">
            <dl className="flex items-baseline gap-2 md:hidden">
              <dt>Tarifa</dt><dd className="tabular-nums text-foreground">{tarifa}</dd>
            </dl>
            <p>
              {linha.auto_source === "order_freight" ? "Valor ao cliente aprovado na conferência financeira do pedido." : linha.auto
                ? origem?.description ||
                  (linha.auto_source && AUTO_LABELS[linha.auto_source]) ||
                  "Apuração automática da competência."
                : "Quantidade lançada pela equipe de faturamento."}
            </p>
            {fichaDoFrete}
            {origem && (
              <p>
                {origem.source} · {origem.record_count}{" "}
                {origem.record_count === 1 ? "registro" : "registros"}
                {origem.unresolved_count > 0
                  ? ` · ${origem.unresolved_count} a conferir`
                  : ""}
              </p>
            )}
            {referencias.length > 0 && (
              <div>
                <p className="font-medium text-foreground">
                  Documentos de origem
                </p>
                <ul className="list-inside list-disc">
                  {referencias.slice(0, 20).map((r, i) => (
                    <li key={i} className="break-words">
                      {[
                        r.receipt_number || r.receipt_id ? `Recebimento ${r.receipt_number || r.receipt_id}` : r.id,
                        r.invoice_number ? `NF ${r.invoice_number}` : null,
                        formatarDataInterna(r.date),
                        r.stock_id,
                        r.quantity == null ? null : medida(r.quantity),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {linha.auto && revisao && (
              <p>Quantidade apurada · {medida(sugerida)}</p>
            )}
          </div>
        </details>
      </div>
      {pendencia && (
        <p
          id={aviso}
          className="mt-2 text-sm font-medium text-warning-soft-foreground"
        >
          {pendencia}
        </p>
      )}
      <div id={detalhes} hidden={!ajustando}>
        {ajustando && (
          <div className="mt-2 grid min-w-0 gap-3 rounded-md bg-muted/50 p-3 sm:grid-cols-[minmax(0,auto)_minmax(0,1fr)]">
            <div className="space-y-2">
              {linha.auto && (
                <p className="text-xs text-muted-foreground">
                  Quantidade apurada · {medida(sugerida)}
                </p>
              )}
              {entradaQuantidade}
              {detalhaPallets &&
                revisao?.furniture_pallet_qty !== undefined && (
                  <div className="space-y-1">
                    <label className="grid min-w-0 gap-1 text-xs text-muted-foreground">
                      Pallets de móveis
                      <Input
                        type="number"
                        min={0}
                        step={1}
                        inputMode="numeric"
                        max={
                          Number.isSafeInteger(totalDePallets) &&
                          totalDePallets >= 0
                            ? totalDePallets
                            : undefined
                        }
                        aria-label="Pallets de móveis"
                        aria-describedby={
                          item.campoInvalido === "moveis"
                            ? `${ajudaDoDetalhe} ${aviso}`
                            : ajudaDoDetalhe
                        }
                        aria-invalid={
                          item.campoInvalido === "moveis" || undefined
                        }
                        value={edicao.palletsDeMoveis ?? ""}
                        onChange={(e) =>
                          alterar({
                            ...edicao,
                            // Um número incompleto gera value="" em inputs numéricos.
                            // Só o campo apagado de propósito deve limpar o detalhe salvo.
                            palletsDeMoveis: e.target.validity.badInput
                              ? ""
                              : e.target.value || null,
                          })
                        }
                        className="h-11 w-full max-w-36 text-base text-foreground tabular-nums"
                      />
                    </label>
                    <p
                      id={ajudaDoDetalhe}
                      className="text-xs text-muted-foreground"
                    >
                      Incluídos no total de pallets deste serviço.
                    </p>
                  </div>
                )}
              {linha.auto && edicao.quantidade === null && (
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 whitespace-normal"
                  onClick={() =>
                    alterar({ ...edicao, quantidade: String(sugerida) })
                  }
                >
                  Usar quantidade apurada
                </Button>
              )}
            </div>
            <label className="grid min-w-0 content-start gap-1 text-xs text-muted-foreground">
              Motivo interno
              {linha.auto && edicao.quantidade !== null
                ? " (obrigatório para publicar)"
                : ""}
              <Input
                maxLength={2000}
                aria-label={`Motivo interno de ${nome}`}
                value={edicao.motivo}
                aria-describedby={pendencia ? aviso : undefined}
                onChange={(e) => alterar({ ...edicao, motivo: e.target.value })}
                className="h-11 w-full text-base text-foreground"
              />
            </label>
            {ajustada && (
              <Button
                type="button"
                variant="outline"
                className="min-h-11 w-fit whitespace-normal"
                onClick={() => {
                  alterar({ ...edicao, quantidade: null, motivo: "" });
                  setAbrir(false);
                }}
              >
                {linha.auto ? "Restaurar apuração" : "Restaurar lançamento"}
              </Button>
            )}
          </div>
        )}
      </div>
      {!ajustando && edicao.motivo && (
        <p className="mt-1 break-words text-sm text-muted-foreground">
          Motivo interno · {edicao.motivo}
        </p>
      )}
    </article>
  );
}

export function RevisaoDosServicos({
  itens,
  editavel,
  alterar, fichaDoFrete,
  somenteExcecoes,
  filtrar,
}: {
  itens: LinhaDaRevisao[];
  fichaDoFrete?: (pedidoId: string) => ReactNode;
  editavel: boolean;
  alterar: (id: string, edicao: EdicaoDeLinha) => void;
  somenteExcecoes: boolean;
  filtrar: (ativo: boolean) => void;
}) {
  const visiveis = somenteExcecoes
    ? itens.filter((i) => i.pendencia || i.revisada)
    : itens;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-3 px-4 py-2 sm:px-5">
        <h2 className="text-base font-semibold">Serviços do mês</h2>
        <label className="inline-flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={somenteExcecoes}
            onChange={(e) => filtrar(e.target.checked)}
            className="size-4 accent-primary"
          />
          Somente exceções
        </label>
      </div>
      {visiveis.length > 0 && (
        <div
          aria-hidden="true"
          className="hidden border-t bg-muted/40 px-4 py-2 text-xs font-medium text-muted-foreground md:block sm:px-5"
        >
          <div className={colunas}>
            <span>Serviço</span>
            <span className="text-right">Quantidade</span>
            <span className="text-right">Tarifa</span>
            <span className="text-right">Subtotal</span>
          </div>
        </div>
      )}
      {visiveis.map((item) => (
        <LinhaDoServico
          key={item.linha.price_list_id ?? item.linha.item}
          item={item}
          fichaDoFrete={item.linha.auto_source === "order_freight" && String(item.linha.price_list_id).startsWith("order_freight:")
            ? fichaDoFrete?.(String(item.linha.price_list_id).slice("order_freight:".length)) : undefined}
          editavel={editavel && item.revisao != null && item.linha.auto_source !== "order_freight"}
          alterar={(edicao) =>
            alterar(String(item.linha.price_list_id), edicao)
          }
        />
      ))}
      {!visiveis.length && (
        <p className="border-t border-border px-4 py-4 text-sm text-muted-foreground">
          {somenteExcecoes
            ? "Nenhuma pendência ou ajuste nesta competência."
            : "Nenhum serviço na tabela desta competência."}
        </p>
      )}
    </>
  );
}
