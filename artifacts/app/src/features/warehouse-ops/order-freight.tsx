import { MedidasDoPedido, TarifaDoPedido } from "./freight-quote";
import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Link } from "wouter";
import { ChevronDown, Truck } from "lucide-react";
import { formatarReais } from "@workspace/dominio";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAppUser } from "@/lib/auth";
import { hrefDaDemanda, hrefDaOs } from "@/lib/operacao/navegacao";
import {
  baseFrete,
  centavosDoFrete,
  lerFrete,
  listarFretes,
  modalidadeFrete,
  podeOperarFrete,
  podeRevisarFrete,
  salvarFrete,
  statusFrete,
  type BaseFrete,
  type FreteDoPedido,
  type TarifaAceita,
  type ModalidadeFrete,
} from "@/lib/wms/frete";

const selectCss =
  "h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm";
const listaKey = "fretes-da-competencia";
type Alteracao = Parameters<typeof salvarFrete>[3];

function estoque(data: FreteDoPedido["freight"]) {
  return (
    data.stock_name || (data.stock_id === "store" ? "STORE" : data.stock_id)
  );
}
function Campo({ nome, children }: { nome: string; children: ReactNode }) {
  return (
    <label className="grid min-w-0 gap-1 text-sm font-medium">
      {nome}
      {children}
    </label>
  );
}
function Dado({ nome, valor }: { nome: string; valor: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{nome}</dt>
      <dd className="break-words">{valor}</dd>
    </div>
  );
}
function valorEditado(cents: number | null | undefined) {
  return cents == null ? "" : (cents / 100).toFixed(2).replace(".", ",");
}
function valorLido(cents: number | null) {
  return cents == null ? "Não informado" : formatarReais(cents);
}

function apuradoNoWms(finance: NonNullable<FreteDoPedido["finance"]>) {
  return finance.covered_by_wms || finance.quote?.source === "wms_supply";
}

function situacaoFinanceira(finance: NonNullable<FreteDoPedido["finance"]>) {
  if (apuradoNoWms(finance)) return "Apurado no WMS";
  if (finance.review_status === "approved") return "Validada";
  return finance.locked ? "Fechada" : "Pendente";
}

function Operacao({
  data,
  salvar,
  ocupado,
  editavel,
  editing,
  setEditing,
}: {
  editing: boolean;
  setEditing: (value: boolean) => void;
  data: FreteDoPedido["freight"];
  salvar: (value: Alteracao) => void;
  ocupado: boolean;
  editavel: boolean;
}) {
  const [mode, setMode] = useState<ModalidadeFrete | "">(data.mode ?? "");
  const [carrier, setCarrier] = useState(data.carrier ?? "");
  const [tracking, setTracking] = useState(data.tracking_code ?? "");
  if (!editing || !editavel)
    return (
      <section className="space-y-2">
        <h3 className="font-semibold">Transporte</h3>
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <Dado
            nome="Modalidade"
            valor={data.mode ? modalidadeFrete[data.mode] : "Não definida"}
          />
          <Dado nome="Situação" valor={statusFrete[data.status]} />
          <Dado nome="Transportadora" valor={data.carrier || "Não informada"} />
          <Dado nome="Rastreio" valor={data.tracking_code || "Não informado"} />
          <Dado nome="Volumes" valor={data.package_count ?? "Não informado"} />
          {(data.destination || data.destination_state) && (
            <Dado
              nome="Destino"
              valor={[data.destination, data.destination_state]
                .filter(Boolean)
                .join(" · ")}
            />
          )}

          {data.demand_number && (
            <Dado
              nome="Demanda"
              valor={
                <Link
                  className="underline"
                  href={hrefDaDemanda(data.demand_number)}
                >
                  {data.demand_number}
                </Link>
              }
            />
          )}
          {data.service_order_numbers?.length > 0 && (
            <Dado
              nome="Ordens de serviço"
              valor={
                <span className="flex flex-wrap gap-x-2">
                  {data.service_order_numbers.map((n) => (
                    <Link key={n} className="underline" href={hrefDaOs(n)}>
                      {n}
                    </Link>
                  ))}
                </span>
              }
            />
          )}
        </dl>
        {editavel && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={ocupado}
            onClick={() => setEditing(true)}
          >
            Editar transporte
          </Button>
        )}
      </section>
    );
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (mode || data.status === "shipped")
          salvar({
            operation: {
              mode: mode || null,
              carrier: mode === "pickup" ? null : carrier.trim() || null,
              tracking_code: tracking.trim() || null,
            },
          });
      }}
    >
      <h3 className="font-semibold">Transporte</h3>
      <fieldset disabled={ocupado} className="grid min-w-0 gap-3">
        <Campo nome="Modalidade">
          <select
            className={selectCss}
            value={mode}
            disabled={data.status === "shipped" || data.measurements_locked}
            required
            onChange={(e) => setMode(e.target.value as ModalidadeFrete)}
          >
            <option value="">Selecionar modalidade</option>
            {Object.entries(modalidadeFrete).map(([v, label]) => (
              <option
                key={v}
                value={v}
                disabled={v === "pickup" && Boolean(data.demand_number)}
              >
                {label}
              </option>
            ))}
          </select>
        </Campo>
        <Campo nome="Transportadora">
          <Input
            value={mode === "pickup" ? "" : carrier}
            maxLength={140}
            disabled={
              data.status === "shipped" ||
              data.measurements_locked ||
              mode === "pickup"
            }
            required={mode === "carrier" && data.status !== "shipped"}
            onChange={(e) => setCarrier(e.target.value)}
          />
        </Campo>
        <Campo nome="Código de rastreio">
          <Input
            value={tracking}
            maxLength={160}
            onChange={(e) => setTracking(e.target.value)}
          />
        </Campo>
        <div className="flex flex-wrap gap-2">
          <Button type="submit">
            {ocupado ? "Salvando…" : "Salvar transporte"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setMode(data.mode ?? "");
              setCarrier(data.carrier ?? "");
              setTracking(data.tracking_code ?? "");
              setEditing(false);
            }}
          >
            Cancelar edição
          </Button>
        </div>
      </fieldset>
    </form>
  );
}

function Financeiro({
  data,
  editavel,
  editing,
  setEditing,
  ocupado,
  salvar,
}: {
  editing: boolean;
  setEditing: (value: boolean) => void;
  data: NonNullable<FreteDoPedido["finance"]>;
  editavel: boolean;
  ocupado: boolean;
  salvar: (value: Alteracao) => void;
}) {
  const covered = apuradoNoWms(data);
  const [basis, setBasis] = useState<BaseFrete>(
    covered ? "wms_supply" : data.billing_basis,
  );
  const [quote, setQuote] = useState(valorEditado(data.quoted_cost_cents));
  const [cost, setCost] = useState(valorEditado(data.actual_cost_cents));
  const [charge, setCharge] = useState(
    valorEditado(data.customer_charge_cents),
  );
  const [accepted, setAccepted] = useState<TarifaAceita | null>(
    data.accepted_quote ?? null,
  );
  const proposal = data.quote;
  const usable =
    proposal?.status === "calculated" &&
    proposal.source === "table" &&
    proposal.rate_id &&
    proposal.table_version != null &&
    proposal.amount_cents != null
      ? {
          rate_id: proposal.rate_id,
          table_version: proposal.table_version,
          amount_cents: proposal.amount_cents,
        }
      : null;
  function useSuggestion() {
    if (covered || !usable) return;
    setAccepted(usable);
    setCharge(valorEditado(usable.amount_cents));
    setBasis("separate");
    setEditing(true);
  }
  const [error, setError] = useState("");
  function submit(e: FormEvent) {
    e.preventDefault();
    try {
      const finance = {
        billing_basis: basis,
        ...(accepted &&
        basis === "separate" &&
        accepted.amount_cents === centavosDoFrete(charge)
          ? {
              accepted_quote: {
                rate_id: accepted.rate_id,
                table_version: accepted.table_version,
                amount_cents: accepted.amount_cents,
              },
            }
          : {}),
        quoted_cost_cents: centavosDoFrete(quote),
        actual_cost_cents: centavosDoFrete(cost),
        customer_charge_cents:
          basis === "separate" ? centavosDoFrete(charge) : null,
      };
      setError("");
      salvar({ finance });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Confira os valores.");
    }
  }
  if (editing && editavel)
    return (
      <form onSubmit={submit} className="space-y-3 border-t pt-4">
        <h3 className="font-semibold">Conferência financeira</h3>
        {proposal && <TarifaDoPedido quote={proposal} />}
        {usable && !covered && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={ocupado}
            onClick={useSuggestion}
          >
            Usar valor sugerido
          </Button>
        )}
        <fieldset disabled={ocupado} className="grid min-w-0 gap-3">
          <Campo nome="Cobrança do frete">
            <select
              className={selectCss}
              value={basis}
              disabled={Boolean(covered)}
              onChange={(e) => setBasis(e.target.value as BaseFrete)}
            >
              {Object.entries(baseFrete).map(([v, label]) => (
                <option
                  value={v}
                  key={v}
                  disabled={
                    v === "wms_supply" &&
                    !covered &&
                    data.billing_basis !== "wms_supply"
                  }
                >
                  {label}
                </option>
              ))}
            </select>
          </Campo>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <Campo nome="Custo cotado (R$)">
              <Input
                inputMode="decimal"
                value={quote}
                onChange={(e) => setQuote(e.target.value)}
              />
            </Campo>
            <Campo nome="Custo realizado (R$)">
              <Input
                inputMode="decimal"
                value={cost}
                onChange={(e) => setCost(e.target.value)}
              />
            </Campo>
          </div>
          {basis === "separate" && (
            <Campo nome="Valor ao cliente (R$)">
              <Input
                inputMode="decimal"
                value={charge}
                onChange={(e) => {
                  setAccepted(null);
                  setCharge(e.target.value);
                }}
              />
            </Campo>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit">
              {ocupado ? "Salvando…" : "Salvar valores"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setQuote(valorEditado(data.quoted_cost_cents));
                setCost(valorEditado(data.actual_cost_cents));
                setCharge(valorEditado(data.customer_charge_cents));
                setBasis(covered ? "wms_supply" : data.billing_basis);
                setAccepted(data.accepted_quote ?? null);
                setError("");
                setEditing(false);
              }}
            >
              Cancelar edição
            </Button>
          </div>
        </fieldset>
      </form>
    );
  return (
    <section className="space-y-2 border-t pt-4">
      <h3 className="font-semibold">Conferência financeira</h3>
      {proposal && <TarifaDoPedido quote={proposal} />}
      {data.locked && (
        <p className="text-sm text-muted-foreground">
          {data.locked_reason || "Valores já vinculados ao fechamento."}
        </p>
      )}
      {data.accepted_quote && (
        <p className="text-sm text-muted-foreground">
          Tarifa aceita · versão {data.accepted_quote.table_version} ·{" "}
          {formatarReais(data.accepted_quote.amount_cents)}
        </p>
      )}

      {editavel &&
        !covered &&
        data.review_status !== "approved" &&
        (data.actual_cost_cents === null ||
          (data.billing_basis === "separate" &&
            data.customer_charge_cents === null)) && (
          <p className="text-sm text-muted-foreground">
            {data.billing_basis === "separate"
              ? "Informe o custo realizado e o valor ao cliente para validar."
              : "Informe o custo realizado para validar."}
          </p>
        )}
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <Dado
          nome="Cobrança"
          valor={baseFrete[covered ? "wms_supply" : data.billing_basis]}
        />
        <Dado nome="Revisão" valor={situacaoFinanceira(data)} />
        <Dado nome="Custo cotado" valor={valorLido(data.quoted_cost_cents)} />
        <Dado
          nome="Custo realizado"
          valor={valorLido(data.actual_cost_cents)}
        />
        {!covered && data.billing_basis === "separate" && (
          <Dado
            nome="Valor ao cliente"
            valor={valorLido(data.customer_charge_cents)}
          />
        )}
      </dl>
      {editavel && (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={ocupado}
            onClick={() => setEditing(true)}
          >
            Editar valores
          </Button>
          {usable && !covered && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={ocupado}
              onClick={useSuggestion}
            >
              Usar valor sugerido
            </Button>
          )}

          {!covered && data.review_status !== "approved" && (
            <Button
              type="button"
              size="sm"
              disabled={
                ocupado ||
                data.actual_cost_cents === null ||
                (data.billing_basis === "separate" &&
                  data.customer_charge_cents === null)
              }
              onClick={() => salvar({ review: "approve" })}
            >
              Validar frete
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

function Ficha({
  aoGravar,
  orderId,
  customer,
  role,
  uid,
}: {
  orderId: string;
  customer: string;
  role: string;
  uid: string;
  aoGravar: (busy: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const key = ["frete-do-pedido", uid, role, customer, orderId];
  const query = useQuery({
    queryKey: key,
    queryFn: async () => {
      const data = await lerFrete(orderId);
      if (
        data.freight.order_id !== orderId ||
        data.freight.customer_code !== customer
      )
        throw new Error("O frete não pertence ao pedido aberto.");
      return data;
    },
    refetchOnWindowFocus: false,
  });
  const [section, setSection] = useState<
    "transport" | "finance" | "measures" | null
  >(null);
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const changed = useMutation({
    onMutate: () => aoGravar(true),
    onSettled: () => aoGravar(false),
    mutationFn: ({
      version,
      change,
    }: {
      version: number;
      change: Alteracao;
    }) => {
      const signature = JSON.stringify([version, change]);
      if (attempt.current?.signature !== signature)
        attempt.current = { signature, key: crypto.randomUUID() };
      return salvarFrete(orderId, version, attempt.current.key, change);
    },
    onSuccess: (updated) => {
      setSection(null);
      queryClient.setQueryData(key, updated);
      // Aprovar ou reabrir uma cobrança pode alterar a prévia do mês.
      void queryClient.invalidateQueries({
        predicate: ({ queryKey }) =>
          queryKey[1] === customer &&
          typeof queryKey[0] === "string" &&
          /^\/api\/billing\/periods(?:\/|$)/.test(queryKey[0]),
      });
      void queryClient.invalidateQueries({
        queryKey: [listaKey, uid, role, customer],
      });
    },
  });
  if (!query.data)
    return query.isError ? (
      <div>
        <p role="alert">Não foi possível consultar o frete.</p>
        <Button variant="outline" onClick={() => void query.refetch()}>
          Tentar de novo
        </Button>
      </div>
    ) : (
      <p>Consultando o frete…</p>
    );
  const { freight, finance } = query.data;
  const salvar = (change: Alteracao) =>
    changed.mutate({ version: freight.version, change });
  return (
    <div className="space-y-4" key={freight.version}>
      <p className="text-sm text-muted-foreground">
        Pedido {freight.order_number} · Estoque de origem {estoque(freight)}
      </p>
      <Operacao
        data={freight}
        editing={section === "transport"}
        setEditing={(on) => setSection(on ? "transport" : null)}
        ocupado={
          changed.isPending || (section !== null && section !== "transport")
        }
        editavel={freight.status !== "cancelled" && podeOperarFrete(role)}
        salvar={salvar}
      />
      {freight.measurements && (
        <MedidasDoPedido
          efetivas={freight.measurements}
          manuais={freight.manual_measurements ?? freight.measurements}
          automaticas={freight.package_measurements ?? {}}
          editar={
            podeOperarFrete(role) &&
            freight.status !== "cancelled" &&
            !freight.measurements_locked &&
            !finance?.locked
          }
          open={section === "measures"}
          setOpen={(on) => setSection(on ? "measures" : null)}
          ocupado={
            changed.isPending || (section !== null && section !== "measures")
          }
          salvar={(measurements) => salvar({ measurements })}
        />
      )}
      {finance && podeRevisarFrete(role) && (
        <Financeiro
          data={finance}
          editing={section === "finance"}
          setEditing={(on) => setSection(on ? "finance" : null)}
          ocupado={
            changed.isPending || (section !== null && section !== "finance")
          }
          editavel={freight.status !== "cancelled" && !finance.locked}
          salvar={salvar}
        />
      )}
      {changed.isError && (
        <div role="alert" className="space-y-2 text-sm text-destructive">
          <p>{changed.error.message}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setSection(null);
              changed.reset();
              void query.refetch();
            }}
          >
            Reler frete
          </Button>
        </div>
      )}
    </div>
  );
}

export function AbrirFrete({
  orderId,
  customer,
  label = "Entrega e frete",
}: {
  orderId: string;
  customer: string;
  label?: string;
}) {
  const { user } = useAppUser();
  const role = user?.publicMetadata.role;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!user || !role || !(podeOperarFrete(role) || podeRevisarFrete(role)))
    return null;
  return (
    <Dialog open={open} onOpenChange={setOpen} ocupado={busy}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline">
          <Truck className="size-4" aria-hidden="true" />
          {label}
        </Button>
      </DialogTrigger>
      {open && (
        <DialogContent
          className="max-h-[90dvh] w-full overflow-y-auto sm:max-w-lg"
          aria-describedby={undefined}
        >
          <DialogHeader>
            <DialogTitle>Entrega e frete</DialogTitle>
          </DialogHeader>
          <Ficha
            aoGravar={setBusy}
            key={JSON.stringify([user.uid, role, customer, orderId])}
            uid={user.uid}
            role={role}
            customer={customer}
            orderId={orderId}
          />
        </DialogContent>
      )}
    </Dialog>
  );
}

export function FretesDaCompetencia({
  customer,
  competencia,
}: {
  customer: string;
  competencia: string;
}) {
  const { user } = useAppUser();
  const role = user?.publicMetadata.role;
  const [open, setOpen] = useState(false);
  const id = useId();
  const enabled = Boolean(role && podeRevisarFrete(role));
  const list = useInfiniteQuery({
    queryKey: [listaKey, user?.uid, role, customer, competencia],
    queryFn: ({ pageParam }) => listarFretes(customer, competencia, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next_cursor ?? undefined,
    enabled: open && enabled,
  });
  if (!enabled) return null;
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <section className="rounded-lg border border-border bg-card">
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          onClick={() => setOpen(!open)}
          className="group flex min-h-11 w-full items-center gap-3 rounded-lg px-4 py-3 text-left text-base font-semibold hover:bg-surface-hover focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-foco sm:px-5"
        >
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-info-soft text-info-soft-foreground">
            <Truck className="size-5" aria-hidden="true" />
          </span>
          Fretes dos pedidos da competência
          <ChevronDown className="ml-auto size-4 shrink-0 text-muted-foreground group-aria-expanded:rotate-180" aria-hidden="true" />
        </button>
      </h2>
      {open && (
        <div id={id} className="space-y-3 border-t border-border p-4 text-sm sm:px-5">
          {list.isLoading && <p>Consultando fretes…</p>}
          {list.isError && (
            <div role="alert">
              Não foi possível carregar os fretes.{" "}
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  if (list.isFetchNextPageError) void list.fetchNextPage();
                  else void list.refetch();
                }}
              >
                Tentar de novo
              </Button>
            </div>
          )}
          {list.data && !rows.length && <p>Nenhum pedido nesta competência.</p>}
          <ul className="divide-y">
            {rows.map(({ freight, finance }) => (
              <li
                key={freight.order_id}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
              >
                <div className="min-w-0 break-words">
                  <strong>{freight.order_number}</strong> · {estoque(freight)}
                  <p className="text-muted-foreground">
                    {statusFrete[freight.status]}
                    {finance && (
                      <>
                        {" "}
                        · {baseFrete[finance.billing_basis]} ·{" "}
                        {situacaoFinanceira(finance)}
                      </>
                    )}
                  </p>
                </div>
                <AbrirFrete
                  orderId={freight.order_id}
                  customer={customer}
                  label={`Ver frete do pedido ${freight.order_number}`}
                />
              </li>
            ))}
          </ul>
          {list.hasNextPage && !list.isFetchNextPageError && (
            <Button
              variant="outline"
              disabled={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              {list.isFetchingNextPage ? "Carregando…" : "Ver mais pedidos"}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
