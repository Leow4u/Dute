import { useEffect, useId, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { ArrowRight, Link2 } from "lucide-react";
import { BotaoDeAcao } from "@/components/ui/botao-de-acao";
import { Button } from "@/components/ui/button";
import { CarregandoNaRegiao } from "@/components/ui/carregando-na-regiao";
import { ErroNaLeitura } from "@/components/ui/erro-na-leitura";
import { LEGACY_CUSTOMER_CODE } from "@/lib/active-customer";
import { relerDoZero } from "@/lib/carregando/reler-do-zero";
import { EMULADORES_LIGADOS } from "@/lib/emuladores";
import {
  chaveDasConexoes,
  disconnectStoreConnection,
  finishStoreConnection,
  getStoreConnection,
  linkStoreConnectionDeposit,
  listStoreConnectionDeposits,
  startStoreConnection,
  type ConexaoDaLoja,
  type EscopoDaConexao,
} from "@/lib/portal/conexoes-da-loja";
import {
  consumirRetornoBling,
  iniciarAutorizacao,
  temRetornoBling,
  type SessaoBling,
} from "@/lib/portal/retorno-bling";
import type { PortalStock } from "@/lib/portal/stock-context";

const habilitado =
  import.meta.env.VITE_FIREBASE_PROJECT_ID === "dute-homolog" ||
  EMULADORES_LIGADOS;

export function permiteConexaoDaLoja(
  customer: string | undefined,
  stock?: PortalStock | null,
) {
  return (
    habilitado &&
    customer === LEGACY_CUSTOMER_CODE &&
    stock?.id === "store" &&
    stock.localDepotEnabled === true
  );
}

type Aviso = { kind: "info" | "error" | "loading"; text: string };
type AvisoDaSessao = Aviso & SessaoBling;

export function useRetornoDaConexao(
  uid: string | undefined,
  customer: string | undefined,
  selection: {
    loading: boolean;
    error: Error | null;
    stocks: PortalStock[];
    stock: PortalStock | null;
    select: (id: string) => void;
    accessKey?: string;
  },
) {
  const cache = useQueryClient();
  const [notice, setNotice] = useState<AvisoDaSessao | null>(null);
  // A troca do código acontece assim que o acesso ao estoque chega, sem esperar o catálogo de produtos.
  useEffect(() => {
    if (!uid || !temRetornoBling() || selection.loading || selection.error)
      return;
    const session = { uid, customer: customer || "", stockId: "store" };
    const hasAccess = selection.stocks.some((stock) =>
      permiteConexaoDaLoja(customer, stock),
    );
    const back = consumirRetornoBling(session, hasAccess);
    if (!back) return;
    if (
      hasAccess &&
      back.kind !== "invalid" &&
      selection.stock?.id !== session.stockId
    )
      selection.select(session.stockId);
    if (back.kind === "canceled") {
      setNotice({
        ...session,
        kind: "info",
        text: "Você cancelou a autorização no Bling.",
      });
      return;
    }
    if (back.kind === "invalid") {
      setNotice({
        ...session,
        kind: "error",
        text: "Esta autorização não está disponível nesta sessão. Inicie uma nova conexão.",
      });
      return;
    }
    setNotice({
      ...session,
      kind: "loading",
      text: "Confirmando a autorização do Bling…",
    });
    const scope = {
      customer_code: session.customer,
      stock_id: session.stockId,
    };
    const key = chaveDasConexoes(scope, uid, selection.accessKey || "");
    void finishStoreConnection({ code: back.code, state: back.state })
      .then(async (status) => {
        if (
          status.customer_code !== scope.customer_code ||
          status.stock_id !== scope.stock_id ||
          status.provider !== "bling" ||
          !status.can_manage
        )
          throw new Error("Escopo diferente da autorização.");
        await cache.cancelQueries({ queryKey: key, exact: true });
        cache.setQueryData(key, status);
        setNotice({
          ...session,
          kind: "info",
          text: "Conta autorizada. Escolha o depósito para consultar.",
        });
      })
      .catch(() => {
        setNotice({
          ...session,
          kind: "error",
          text: "Não foi possível confirmar a autorização no Bling. Inicie uma nova conexão.",
        });
        void cache.invalidateQueries({ queryKey: key });
      });
  }, [uid, customer, selection, cache]);
  return notice?.uid === uid && notice?.customer === customer ? notice : null;
}

type ProdutoDeTeste = { sku: string; label: string };
type Props = SessaoBling & {
  accessKey: string;
  products: ProdutoDeTeste[];
  notice?: Aviso | null;
};
type Acao = "conectar" | "vincular" | "desconectar";

export function ConexoesDaLoja(props: Props) {
  const title = useId();
  return (
    <section
      aria-labelledby={title}
      className="min-w-0 rounded-xl border border-border bg-card px-4 py-3.5 sm:px-5"
    >
      <h2 id={title} className="mb-3 text-sm font-bold text-foreground">
        Conexões da loja
      </h2>
      <ConexaoBling {...props} />
    </section>
  );
}

function ConexaoBling({
  uid,
  customer,
  stockId,
  accessKey,
  products,
  notice,
}: Props) {
  const client = useQueryClient();
  const [manage, setManage] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [deposit, setDeposit] = useState("");
  const [sku, setSku] = useState("");
  const [running, setRunning] = useState<Acao | null>(null);
  const [feedback, setFeedback] = useState<Aviso | null>(null);
  const lock = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const scope: EscopoDaConexao = { customer_code: customer, stock_id: stockId };
  const key = chaveDasConexoes(scope, uid, accessKey);
  const connection = useQuery({
    queryKey: key,
    queryFn: () => getStoreConnection(scope),
    staleTime: 10_000,
    refetchInterval: 30_000,
    retry: false,
  });
  const data =
    !connection.isError &&
    connection.data?.customer_code === customer &&
    connection.data.stock_id === stockId &&
    connection.data.provider === "bling"
      ? connection.data
      : null;
  const manager = data?.can_manage === true;
  const canStillManage = useRef(manager);
  canStillManage.current = manager;
  const awaiting = data?.status === "awaiting_deposit";
  const linked = !!data?.deposit;
  const showPicker = manager && !confirm && (awaiting || manage);
  const depositsKey = [...key, "depositos", data?.status];
  const choices = useQuery({
    queryKey: depositsKey,
    queryFn: () => listStoreConnectionDeposits(scope),
    enabled: showPicker,
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
  const selectedSku =
    products.find((p) => p.sku === sku)?.sku || products[0]?.sku || "";
  const deposits = !choices.isError ? choices.data?.deposits || [] : [];
  const selectedDeposit =
    deposits.find((d) => d.id === deposit)?.id ||
    deposits.find((d) => d.id === data?.deposit?.id)?.id ||
    "";
  const message = feedback || notice;
  const selectStyle =
    "min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-foco";

  async function updated(next: ConexaoDaLoja) {
    if (
      next.customer_code !== customer ||
      next.stock_id !== stockId ||
      next.provider !== "bling"
    )
      throw new Error("Conexão de outro estoque.");
    await client.cancelQueries({ queryKey: key, exact: true });
    client.setQueryData(key, next);
    client.removeQueries({ queryKey: [...key, "depositos"], type: "inactive" });
    void client.invalidateQueries({
      queryKey: ["local-shop-balances", customer, stockId],
    });
    if (alive.current) {
      setManage(false);
      setConfirm(false);
      setDeposit("");
    }
  }

  async function run(action: Acao) {
    if (lock.current || !manager) return;
    lock.current = true;
    setRunning(action);
    setFeedback(null);
    try {
      if (action === "conectar") {
        const start = await startStoreConnection(scope);
        if (alive.current && canStillManage.current)
          iniciarAutorizacao(
            { uid, customer, stockId },
            start.authorization_url,
            start.expires_at,
          );
      } else if (action === "vincular") {
        if (!selectedDeposit || !selectedSku) return;
        const next = await linkStoreConnectionDeposit(scope, {
          deposit_id: selectedDeposit,
          sku_code: selectedSku,
        });
        await updated(next);
        if (!alive.current) return;
        setFeedback({
          kind: "info",
          text: "Leitura confirmada. O depósito está vinculado.",
        });
      } else if (confirm) {
        const next = await disconnectStoreConnection(scope);
        await updated(next);
        if (!alive.current) return;
        setFeedback({
          kind: "info",
          text: "Bling desconectado deste estoque.",
        });
      }
    } catch (error) {
      const errors: Record<Acao, string> = {
        conectar:
          typeof error === "object" &&
          error !== null &&
          "code" in error &&
          error.code === "functions/failed-precondition"
            ? "Peça à administração da Dutelog para configurar a integração com o Bling. Depois, volte aqui para conectar."
            : "Não foi possível abrir a autorização do Bling. Tente conectar novamente.",
        vincular:
          "Não foi possível validar a leitura. Confira o depósito e o item escolhido, e tente novamente.",
        desconectar:
          "Não foi possível confirmar a desconexão. Confira o estado da conexão e tente novamente.",
      };
      if (alive.current) setFeedback({ kind: "error", text: errors[action] });
      void client.invalidateQueries({ queryKey: key, exact: true });
    } finally {
      lock.current = false;
      if (alive.current) setRunning(null);
    }
  }

  return (
    <>
      {connection.isError || (!connection.isPending && !data) ? (
        <ErroNaLeitura
          mensagem="Não foi possível consultar a conexão da loja."
          tentando={connection.isFetching}
          onTentar={() => void relerDoZero(client, [key])}
        />
      ) : !data ? (
        <CarregandoNaRegiao
          rotulo="Consultando a conexão da loja…"
          onTentar={() => relerDoZero(client, [key])}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <img
                src={import.meta.env.BASE_URL + "bling.png"}
                width={40}
                height={40}
                alt=""
                className="size-10 shrink-0 rounded-lg border border-border object-contain"
              />
              <div className="min-w-0">
                <p className="font-semibold">Bling</p>
                <p className="break-words text-sm text-muted-foreground">
                  {awaiting
                    ? "Autorizado · selecione o depósito"
                    : linked
                      ? "Conectado · " + data.deposit!.name
                      : "Desconectado · consulta de saldo da loja física"}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {linked && (
                <Button asChild variant="outline" size="sm">
                  <Link href="/portal/estoque/loja">
                    Ver saldo <ArrowRight aria-hidden="true" />
                  </Link>
                </Button>
              )}
              {manager && !linked && !awaiting && (
                <BotaoDeAcao
                  rotulo="Conectar"
                  andamento="Conectando…"
                  icone={<Link2 aria-hidden="true" />}
                  estado={running === "conectar" ? "andamento" : "repouso"}
                  bloqueado={notice?.kind === "loading"}
                  onClick={() => void run("conectar")}
                />
              )}
              {manager && linked && !manage && !awaiting && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setManage(true);
                    setFeedback(null);
                  }}
                >
                  Gerenciar
                </Button>
              )}
            </div>
          </div>
          {message &&
            (message.kind === "loading" ? (
              <CarregandoNaRegiao className="mt-3" rotulo={message.text} />
            ) : (
              <p
                role={message.kind === "error" ? "alert" : undefined}
                className={
                  "mt-3 text-sm " +
                  (message.kind === "error"
                    ? "text-destructive"
                    : "text-muted-foreground")
                }
              >
                {message.text}
              </p>
            ))}
          {showPicker && (
            <div className="mt-4 space-y-3 border-t border-border pt-4">
              {choices.isError ? (
                <ErroNaLeitura
                  mensagem="Não foi possível listar os depósitos do Bling."
                  tentando={choices.isFetching}
                  onTentar={() => void relerDoZero(client, [depositsKey])}
                />
              ) : !choices.data ? (
                <CarregandoNaRegiao
                  rotulo="Carregando depósitos do Bling…"
                  onTentar={() => relerDoZero(client, [depositsKey])}
                />
              ) : !deposits.length ? (
                <p className="text-sm">
                  Nenhum depósito disponível nesta conta Bling.
                </p>
              ) : (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="space-y-1 text-sm font-medium">
                      <span>Depósito do Bling</span>
                      <select
                        className={selectStyle}
                        value={selectedDeposit}
                        onChange={(e) => setDeposit(e.target.value)}
                        disabled={running !== null}
                      >
                        <option value="">Selecione o depósito</option>
                        {deposits.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1 text-sm font-medium">
                      <span>Item para testar a leitura</span>
                      <select
                        className={selectStyle}
                        value={selectedSku}
                        onChange={(e) => setSku(e.target.value)}
                        disabled={running !== null || !products.length}
                      >
                        {!products.length && (
                          <option value="">
                            Nenhum item disponível neste estoque
                          </option>
                        )}
                        {products.map((p) => (
                          <option key={p.sku} value={p.sku}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <BotaoDeAcao
                    rotulo="Testar e vincular"
                    andamento="Testando a leitura…"
                    estado={running === "vincular" ? "andamento" : "repouso"}
                    bloqueado={
                      !selectedSku ||
                      !selectedDeposit ||
                      (running !== null && running !== "vincular")
                    }
                    onClick={() => void run("vincular")}
                  />
                </>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <BotaoDeAcao
                  variant="outline"
                  size="sm"
                  rotulo="Reconectar"
                  andamento="Conectando…"
                  estado={running === "conectar" ? "andamento" : "repouso"}
                  bloqueado={running !== null && running !== "conectar"}
                  onClick={() => void run("conectar")}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  aria-disabled={running !== null}
                  onClick={() => {
                    if (!lock.current) setConfirm(true);
                  }}
                >
                  Desconectar
                </Button>
                {!awaiting && (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-disabled={running !== null}
                    onClick={() => {
                      if (!lock.current) setManage(false);
                    }}
                  >
                    Fechar
                  </Button>
                )}
              </div>
            </div>
          )}
          {manager && confirm && (
            <div className="mt-4 space-y-3 border-t border-border pt-4">
              <p className="text-sm font-medium">
                Desconectar o Bling deste estoque?
              </p>
              <p className="text-sm text-muted-foreground">
                A consulta de saldo da loja ficará indisponível até uma nova
                conexão.
              </p>
              <div className="flex flex-wrap gap-2">
                <BotaoDeAcao
                  perigo
                  rotulo="Confirmar desconexão"
                  andamento="Desconectando…"
                  estado={running === "desconectar" ? "andamento" : "repouso"}
                  onClick={() => void run("desconectar")}
                />
                <Button
                  variant="outline"
                  aria-disabled={running !== null}
                  onClick={() => {
                    if (!lock.current) setConfirm(false);
                  }}
                >
                  Cancelar
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </>
  );
}
