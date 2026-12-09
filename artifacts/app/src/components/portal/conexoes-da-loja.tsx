import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  ArrowRight,
  Cable,
  CheckCircle2,
  CircleMinus,
  Clock3,
  Link2,
} from "lucide-react";
import { BotaoDeAcao } from "@/components/ui/botao-de-acao";
import { Button } from "@/components/ui/button";
import { CarregandoNaRegiao } from "@/components/ui/carregando-na-regiao";
import { ErroNaLeitura } from "@/components/ui/erro-na-leitura";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useAnuncio } from "@/lib/carregando/anunciador";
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
import { usePortalStock, type PortalStock } from "@/lib/portal/stock-context";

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
    stock.stockConnectionEnabled === true
  );
}

type Aviso = {
  kind: "info" | "error" | "loading";
  text: string;
  onPresented?: () => void;
};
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
  return useMemo(
    () =>
      notice && notice.uid === uid && notice.customer === customer
        ? {
            ...notice,
            onPresented: () =>
              setNotice((current) => (current === notice ? null : current)),
          }
        : null,
    [notice, uid, customer],
  );
}

type ProdutoDeTeste = { sku: string; label: string };
type Props = SessaoBling & {
  accessKey: string;
  products: ProdutoDeTeste[];
  notice?: Aviso | null;
};
type Acao = "conectar" | "vincular" | "desconectar";

export function ConexoesDaLoja(props: Props) {
  const { customer, stockId, uid, accessKey, notice } = props;
  const scope = { customer_code: customer, stock_id: stockId };
  const key = chaveDasConexoes(scope, uid, accessKey);
  const client = useQueryClient();
  const { toast } = useToast();
  const trigger = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const handledNotice = useRef<Aviso | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [panelNotice, setPanelNotice] = useState<Aviso | null>(null);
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
  const { stock, stocks, select } = usePortalStock();
  const destinationId = stock?.id === stockId ? stock.shopDepotStockId : undefined;
  const canViewBalance = destinationId !== undefined &&
    stocks.some((item) => item.id === destinationId && item.localDepotEnabled);
  const viewerWithoutConnection = !!data && !data.can_manage && (!data.deposit || !canViewBalance);

  useEffect(() => {
    if (viewerWithoutConnection) {
      setOpen(false);
      setBusy(false);
      setPanelNotice(null);
    }
    if (!notice || notice === handledNotice.current || connection.isPending)
      return;
    handledNotice.current = notice;
    notice.onPresented?.();
    if (viewerWithoutConnection) {
      if (notice.kind !== "loading")
        toast({
          title: notice.text,
          variant: notice.kind === "error" ? "destructive" : "default",
        });
      return;
    }
    setPanelNotice(notice);
    setOpen(true);
  }, [notice, viewerWithoutConnection, connection.isPending, toast]);

  function changeOpen(next: boolean) {
    setOpen(next);
    if (!next) {
      setPanelNotice(null);
      setBusy(false);
    }
  }
  if (viewerWithoutConnection || (connection.isPending && !notice && !open))
    return null;
  return (
    <Dialog open={open} onOpenChange={changeOpen} ocupado={busy}>
      <DialogTrigger asChild>
        <Button
          ref={trigger}
          type="button"
          variant="outline"
          aria-label="Conexões da loja"
          className="h-11 shrink-0 gap-2 rounded-lg px-3 text-sm font-semibold text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-foco focus-visible:ring-offset-0 forced-colors:focus-visible:-outline-offset-3"
        >
          <Cable aria-hidden="true" className="size-4" />
          Conexões
        </Button>
      </DialogTrigger>
      <DialogContent
        aria-describedby={undefined}
        rotuloDoFechar="Fechar conexões da loja"
        focoAoFechar={() => trigger.current}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          title.current?.focus({ preventScroll: true });
        }}
        className="w-[calc(100%-2rem)] max-w-lg max-h-[calc(100dvh-2rem)] gap-4 p-5 text-foreground sm:p-6 motion-reduce:data-[state=open]:animate-none motion-reduce:data-[state=closed]:animate-none [&_button]:min-h-11 [&_button]:min-w-11 [&_a]:min-h-11 [&>[data-fechar-painel]]:text-foreground"
      >
        <DialogHeader className="text-left">
          <DialogTitle
            ref={title}
            tabIndex={-1}
            className="pr-10 text-left text-xl font-bold max-sm:pl-0"
          >
            Conexões da loja
          </DialogTitle>
        </DialogHeader>
        {!data ? (
          connection.isPending ? (
            <CarregandoNaRegiao
              rotulo="Consultando a conexão da loja…"
              onTentar={() => relerDoZero(client, [key])}
            />
          ) : (
            <ErroNaLeitura
              mensagem="Não foi possível consultar a conexão da loja."
              tentando={connection.isFetching}
              onTentar={() => void relerDoZero(client, [key])}
            />
          )
        ) : (
          <ConexaoBling
            {...props}
            notice={panelNotice}
            data={data}
            selectBalanceDepot={canViewBalance ? () => select(destinationId) : undefined}
            onBusy={setBusy}
            onComplete={(text) => {
              changeOpen(false);
              toast({ title: text });
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ConexaoBling({
  uid,
  customer,
  stockId,
  accessKey,
  products,
  notice,
  data,
  selectBalanceDepot,
  onBusy,
  onComplete,
}: Props & {
  data: ConexaoDaLoja;
  selectBalanceDepot?: () => void;
  onBusy: (busy: boolean) => void;
  onComplete: (message: string) => void;
}) {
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
  const manager = data.can_manage;
  const canStillManage = useRef(manager);
  canStillManage.current = manager;
  const awaiting = data?.status === "awaiting_deposit";
  const linked = !!data.deposit;
  const StateIcon = awaiting ? Clock3 : linked ? CheckCircle2 : CircleMinus;
  const keep = useRef<HTMLButtonElement>(null);
  const disconnect = useRef<HTMLButtonElement>(null);
  const previouslyConfirming = useRef(false);
  useLayoutEffect(() => {
    if (confirm) keep.current?.focus();
    else if (previouslyConfirming.current) disconnect.current?.focus();
    previouslyConfirming.current = confirm;
  }, [confirm]);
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
  const announce = useAnuncio();
  useEffect(() => {
    if (message?.kind === "info") return announce(message.text);
    return undefined;
  }, [announce, message]);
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
    onBusy(true);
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
        onComplete("Depósito vinculado ao Bling");
      } else if (confirm) {
        const next = await disconnectStoreConnection(scope);
        await updated(next);
        if (!alive.current) return;
        onComplete("Bling desconectado deste estoque");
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
      if (alive.current) {
        setRunning(null);
        onBusy(false);
      }
    }
  }

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <img
            src={import.meta.env.BASE_URL + "bling.png"}
            width={40}
            height={40}
            alt=""
            className="size-10 shrink-0 rounded-lg border border-border object-contain"
          />
          <div>
            <h3 className="font-bold">Bling</h3>
            <p className="text-sm text-foreground">Saldo da loja física</p>
          </div>
        </div>
        <span
          className={
            "inline-flex min-h-7 items-center gap-1.5 rounded-full border px-2.5 py-1 text-sm font-semibold " +
            (linked && !awaiting
                ? "border-success-soft-border bg-success-soft text-success-soft-foreground"
              : "border-border bg-muted text-foreground")
          }
        >
          <StateIcon aria-hidden="true" className="size-4" />
          {awaiting
            ? "Aguardando depósito"
            : linked
              ? "Conectado"
              : "Desconectado"}
        </span>
      </div>
      {linked && (
        <p className="break-words text-sm text-foreground">
          <span className="font-semibold">Depósito vinculado</span> ·{" "}
          {data.deposit!.name}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {linked && selectBalanceDepot && (
          <Button asChild variant="outline" size="sm">
            <Link href="/portal/estoque/loja" onClick={selectBalanceDepot}>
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
              ref={disconnect}
              variant="outline"
              size="sm"
              aria-disabled={running !== null}
              onClick={() => {
                if (!lock.current) setConfirm(true);
              }}
            >
              Desconectar
            </Button>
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
              ref={keep}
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
    </div>
  );
}
