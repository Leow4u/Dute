import { AbrirFrete, FretesDaCompetencia } from "@/features/warehouse-ops/order-freight";
import { formatarDataInterna } from "@/lib/data-interna";
import { useId, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  getBillingPeriod,
  useGetBillingPeriod,
  type PeriodResult,
  getGetBillingPeriodQueryKey,
  getListBillingPeriodsQueryKey,
  useSaveBillingManual,
  useEmitBillingInvoice,
  usePayBillingInvoice,
  useListBillingPeriods,
} from "@workspace/api-client-react";
import { keepPreviousData, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { CalendarDays, CheckCircle2, Clock3, FileText, Save, Send } from "lucide-react";
import { Link } from "wouter";

import { BotaoDeAcao } from "@/components/ui/botao-de-acao";
import { Button } from "@/components/ui/button";
import { Esqueleto } from "@/components/ui/esqueleto";
import { edicaoSalva, revisarLinha, RevisaoDosServicos, type EdicaoDeLinha } from "@/components/billing/revisao-dos-servicos";
import { Confirmacao } from "@/components/ui/confirmacao";
import { AjusteManual } from "@/components/billing/ajuste-manual";
import { AJUSTE_MANUAL_LIBERADO } from "@/lib/liberacao";
import type { AjusteManual as LinhaDeAjuste } from "@/lib/wms/ajuste-manual";
import { FalhaDoClienteAtivo } from "@/components/layout/falha-do-cliente-ativo";
import { FalhaNaLeitura } from "@/components/ui/erro-na-leitura";
import { LinhaDeEstado } from "@/components/ui/linha-de-estado";
import { useToast } from "@/hooks/use-toast";
import { CABECALHO_DO_CLIENTE } from "@/lib/active-customer";
import { useActiveCustomer } from "@/lib/active-customer-context";
import { useAppUser } from "@/lib/auth";
import { useContagemLembrada } from "@/lib/carregando/contagem-lembrada";
import { useAcaoNaLinha } from "@/lib/carregando/use-acao-na-linha";
import type { LeituraDaLista } from "@/lib/carregando/use-atualizar-lista";
import { useChegada } from "@/lib/carregando/use-chegada";
import { useEspera } from "@/lib/carregando/use-espera";
import { useLeituraComFalha } from "@/lib/carregando/use-leitura-com-falha";
import { SaiComOFoco } from "@/lib/carregando/use-foco-que-segue";
import { BarraDaLista, useListaComFiltro, useListaEmTroca } from "@/lib/carregando/use-lista-em-troca";
import { acaoDaArmazenagem } from "@/lib/financeiro/armazenagem";
import { humanApiError } from "@/lib/permissions";
import {
  STATUS_META,
  competenciaLabel,
  currentCompetencia,
  fmtBRL,
} from "@/lib/billing-format";
import { cn } from "@/lib/utils";

const LIMITE_DE_AJUSTES = 200;

type Rascunho = { versao: string; linhas: Record<string, EdicaoDeLinha> };

function previousCompetencia(competencia: string) {
  const [year, month] = competencia.split("-").map(Number);
  return month === 1
    ? `${year - 1}-12`
    : `${year}-${String(month - 1).padStart(2, "0")}`;
}

function competenciaFromUrl() {
  if (typeof window === "undefined") return null;
  const value = new URLSearchParams(window.location.search).get("competencia");
  return value && /^\d{4}-\d{2}$/.test(value) ? value : null;
}

const STATUS_DOT: Record<string, string> = {
  aberto: "bg-amber-500",
  emitido: "bg-blue-500",
  pago: "bg-green-600",
};

export default function Billing() {
  // Abre no mês a fechar (o anterior); o mês corrente fica ao lado.
  const [competencia, setCompetencia] = useState(
    () => competenciaFromUrl() ?? previousCompetencia(currentCompetencia()),
  );
  const qc = useQueryClient();
  const { toast } = useToast();
  const { user } = useAppUser();
  // O mês na tela e o que se grava são do cliente ativo desta aba: a chave
  // da leitura leva o cliente, e cada chamada o diz no cabeçalho.
  const { code: cliente, isLoading: carregandoCliente, falhou: clienteFalhou, erro: erroDoCliente, codeProvavel, tentar: lerOsClientes } =
    useActiveCustomer();
  // Sem o cliente ativo confirmado (a lista dos clientes lendo, ou a que falhou, também na nova tentativa), o `code` é
  // o do cliente padrão: nada dele é lido nem gravado (o customer_code é a fronteira; junção das partes 10 e 13).
  const semCliente = carregandoCliente || clienteFalhou;
  const doCliente = useMemo(() => ({ headers: { [CABECALHO_DO_CLIENTE]: cliente } }), [cliente]);

  // Trocar o mês ou o cliente lê no servidor: o mês anterior fica, a 50% e inert, até o novo chegar (carregamento
  // v2, momento 7, caso 4); a releitura que falha não o apaga (a faixa diz), e a troca que falha mostra o aviso.
  const leitura = useGetBillingPeriod(competencia, {
    query: { queryKey: [...getGetBillingPeriodQueryKey(competencia), cliente], enabled: !semCliente, placeholderData: keepPreviousData },
    request: doCliente,
  });
  const { data: raw, isLoading } = leitura;
  // Enquanto o cliente ativo lê, o `code` ainda é o do cliente padrão: nenhum mês dele entra na tela, nem as ações que
  // gravariam nele (o customer_code é a fronteira).
  const data = semCliente ? undefined : raw;
  const lista = useListaComFiltro(leitura);
  const troca = useListaEmTroca(lista.trocando);
  // O mês do que está na tela: na troca, ainda o anterior, que a tela continua dizendo qual é.
  const mesNaTela = useRef(competencia);
  if (!lista.trocando) mesNaTela.current = competencia;
  const idDaLinha = useId();
  const idDaFatura = useId();
  const idDasAcoes = useId();
  // Com o cliente ativo ainda lendo, a leitura do mês ainda não começou: para a linha de estado ela já lê, e a espera
  // é uma só, do toque até o mês chegar (carregamento v2, parte 13d; antes, "Calculando Outubro de 2026..."). O
  // "Tentar de novo" da demora lê de novo a lista dos clientes, nunca o mês: o mês lido agora seria o do cliente padrão.
  // Com a lista dos clientes que falhou, a falha do cliente ativo está no lugar do mês, e a linha fica vazia.
  const leituraDaLinha: LeituraDaLista = clienteFalhou
    ? { ...leitura, isLoading: false, isError: true, error: erroDoCliente as Error, dataUpdatedAt: 0 }
    : carregandoCliente && data === undefined
      ? {
          ...leitura,
          isLoading: true,
          isError: false,
          error: null,
          refetch: (() => lerOsClientes().then(() => ({ isError: false, error: null }))) as unknown as UseQueryResult<unknown>["refetch"],
        }
      : leitura;
  // O esqueleto do mês entra aos 300 ms, como a linha (momento 2); a leitura rápida não pisca nada.
  const lendoOMes = data === undefined && !lista.falhou && !clienteFalhou;
  const fantasmas = useEspera(lendoOMes);
  // Na chegada, o mês entra no lugar do esqueleto por opacidade, subindo 4 px, em cascata (momento 2).
  const chegando = useChegada(lendoOMes);
  const periodos = useListBillingPeriods({
    query: { queryKey: [...getListBillingPeriodsQueryKey(), cliente], enabled: !semCliente },
    request: doCliente,
  });
  const periodsData = periodos.data;
  // Sem a lista dos meses, o estado de cada mês é desconhecido: nunca "Em aberto" antes de ler, nem na falha. A falha
  // fica na tela enquanto a pessoa tenta de novo (a cópia), com o aviso sob os meses: o "—" nunca fica calado.
  const meses = useLeituraComFalha(periodos);
  const periodosFalharam = meses.isError && periodsData === undefined;
  // Sem o cliente ativo, os meses também não foram lidos: "—", nunca o bloco de quem ainda lê.
  const mesesSemLeitura = periodosFalharam || clienteFalhou;
  const fantasmasDosMeses = useEspera(periodsData === undefined && !mesesSemLeitura);

  const escopo = JSON.stringify([user?.uid, cliente, competencia]);
  const [rascunhos, setRascunhos] = useState<Record<string, Rascunho>>({});
  const [filtro, setFiltro] = useState<string | null>(null);
  const [confirmacao, setConfirmacao] = useState<{ escopo: string; versao: string } | null>(null);
  const acoes = useAcaoNaLinha<string>();
  const versoesGravadas = useRef(new Map<string, string>());
  const aberto = !data || data.status === "aberto";
  const revisao = data?.review_version ?? null;
  const atual = !semCliente && !lista.trocando && data?.competencia === competencia;
  const rascunho = atual && aberto ? rascunhos[escopo] : undefined;
  const dirty = Boolean(rascunho);
  const mudouNoServidor = dirty && rascunho?.versao !== revisao;
  const role = user?.publicMetadata.role;
  const publica = role === "owner" || role === "admin";
  const prepara = publica || role === "financeiro";
  const lines = useMemo(() => data?.grupos.flatMap((group) => group.itens) ?? [], [data]);
  const autoLines = lines.filter((line) => line.auto);
  const manualLines = useMemo(
    () => lines.filter((line) => !line.auto && line.price_list_id != null),
    [lines],
  );
  // O esqueleto do mês tem as linhas que o último mês lido deste cliente teve (de 1 a 5; sem lembrança, 2).
  // O cliente que a tela vai operar: enquanto o ativo lê, o escolhido neste aparelho (só para a altura do esqueleto).
  const clienteProvavel = codeProvavel ?? cliente;
  const contagem = useContagemLembrada(
    "fechamento",
    clienteProvavel,
    data && !lista.trocando ? { automaticos: autoLines.length, servicos: manualLines.length } : null,
  );
  const revisoes = new Map((data?.review_items ?? []).map((r) => [String(r.price_list_id), r]));
  const itens = lines.map((linha) => {
    const id = String(linha.price_list_id);
    return revisarLinha(linha, revisoes.get(id), data?.evidence?.[linha.auto_source ?? ""], rascunho?.linhas[id]);
  });
  const pendencias = itens.filter((i) => i.pendencia).length;
  const ajustes = itens.filter((i) => i.revisada).length;
  const excedeuAjustes = ajustes > LIMITE_DE_AJUSTES;
  const quantidadesInvalidas = itens.some((i) => i.campoInvalido !== null);

  function alterarLinha(id: string, edicao: EdicaoDeLinha) {
    if (!atual || !aberto || !prepara || !revisao || !revisoes.has(id)) return;
    const salva = edicaoSalva(revisoes.get(id));
    setRascunhos((anteriores) => {
      const anterior = anteriores[escopo];
      const linhas = { ...anterior?.linhas };
      if (!acoes.ocupada(escopo) && edicao.quantidade === salva.quantidade && edicao.motivo === salva.motivo && edicao.palletsDeMoveis === salva.palletsDeMoveis) delete linhas[id];
      else linhas[id] = edicao;
      const proximos = { ...anteriores };
      if (Object.keys(linhas).length) proximos[escopo] = { versao: anterior?.versao ?? revisao, linhas };
      else delete proximos[escopo];
      return proximos;
    });
  }

  const months = useMemo(() => {
    const known = new Map<string, { status: string; total: number }>();
    for (const period of periodsData?.items ?? []) {
      known.set(period.competencia, { status: period.status, total: period.total });
    }
    const current = currentCompetencia();
    const list = new Set([...known.keys(), current, previousCompetencia(current), competencia]);
    // O mês que a lista lida não traz ainda está aberto; sem a lista, o estado fica nulo (o bloco, ou "—" na falha).
    return [...list]
      .filter((value) => value <= current)
      .sort()
      .slice(-4)
      .map((value): { competencia: string; status: string | null; total: number } => ({
        competencia: value,
        ...(known.get(value) ?? (periodsData ? { status: "aberto", total: 0 } : { status: null, total: 0 })),
      }));
  }, [periodsData, competencia]);
  // A faixa dos meses na forma final: antes da lista, só o mês corrente e o anterior são conhecidos; os que a última
  // lista deste cliente trouxe a mais entram como cartões-fantasma à esquerda, até ela chegar (sem lembrança, a faixa
  // cheia, com quatro).
  const contagemDosMeses = useContagemLembrada("fechamento-meses", clienteProvavel, periodsData ? { meses: months.length } : null);
  const mesesFantasma =
    periodsData === undefined && !mesesSemLeitura
      ? Math.max(0, Math.min(4, contagemDosMeses.lembrada("meses") ?? 4) - months.length)
      : 0;

  const [ajusteAberto, setAjusteAberto] = useState(false);
  const save = useSaveBillingManual({ request: doCliente });
  const emit = useEmitBillingInvoice({ request: doCliente });
  const pay = usePayBillingInvoice({ request: doCliente });

  const chaveDoMes = [...getGetBillingPeriodQueryKey(competencia), cliente];
  // A releitura conserva o cliente e a competência do clique quando se muda de mês durante a gravação.
  const mesRelido = () => qc.fetchQuery({
    queryKey: chaveDoMes,
    queryFn: ({ signal }) => getBillingPeriod(competencia, { ...doCliente, signal }),
    staleTime: 0,
  });
  const atualizarMeses = () => qc.invalidateQueries({ queryKey: [...getListBillingPeriodsQueryKey(), cliente] });
  const refetch = () => Promise.all([mesRelido(), atualizarMeses()]);
  const failure = (title: string) => (err: unknown) =>
    toast({ title, description: humanApiError(err, "Tente novamente em instantes."), variant: "destructive" });

  const handleSave = () => {
    if (!atual || !prepara || !aberto || !revisao || !rascunho || mudouNoServidor || excedeuAjustes || quantidadesInvalidas) return;
    const revisaoCompleta = (data?.review_items ?? []).map((rev) => {
      const edit = rascunho.linhas[String(rev.price_list_id)] ?? edicaoSalva(rev);
      return {
        price_list_id: rev.price_list_id,
        override_qty: edit.quantidade === null ? null : Number(edit.quantidade),
        internal_note: edit.motivo.trim() || null,
        ...(rev.furniture_pallet_qty === undefined ? {} : {
          furniture_pallet_qty: edit.palletsDeMoveis === null ? null : Number(edit.palletsDeMoveis),
        }),
      };
    });
    // O servidor substitui os ajustes do mês. Inclui lançamentos anteriores e notas legadas,
    // omite as linhas que seguem a apuração e conserva zero como ajuste explícito.
    const review_items = revisaoCompleta.filter((item) => {
      if (item.override_qty !== null || item.internal_note !== null || item.furniture_pallet_qty != null) return true;
      // Uma limpeza explícita distingue este cliente de versões antigas do painel, que desconhecem o campo.
      return item.furniture_pallet_qty === null && revisoes.get(String(item.price_list_id))?.furniture_pallet_qty != null;
    });
    const reconhecer = (lido: PeriodResult) => {
      const gravada = versoesGravadas.current.get(escopo);
      if (gravada && lido.review_version !== gravada) return false;
      const atuais = new Map((lido.review_items ?? []).map((r) => [String(r.price_list_id), r]));
      const conferido = revisaoCompleta.every((rev) => {
        const r = atuais.get(String(rev.price_list_id));
        return r && r.override_qty === rev.override_qty && r.internal_note === rev.internal_note && r.furniture_pallet_qty === rev.furniture_pallet_qty;
      });
      if (!conferido || !lido.review_version) return false;
      const versao = lido.review_version;
      setRascunhos((anteriores) => {
        const vigente = anteriores[escopo];
        if (!vigente) return anteriores;
        const linhas = { ...vigente.linhas };
        for (const [id, enviada] of Object.entries(rascunho.linhas)) {
          if (linhas[id] === enviada) delete linhas[id];
        }
        const proximos = { ...anteriores };
        if (Object.keys(linhas).length) proximos[escopo] = { linhas, versao };
        else delete proximos[escopo];
        return proximos;
      });
      return true;
    };
    void acoes.executar(escopo, "salvar", async () => {
      try {
        versoesGravadas.current.delete(escopo);
        const salva = await save.mutateAsync({ competencia, data: { expected_review_version: rascunho.versao, review_items } });
        if (salva.review_version) versoesGravadas.current.set(escopo, salva.review_version);
        toast({ title: "Quantidades salvas" });
      } catch (erro) {
        failure("Quantidades não salvas")(erro);
        void mesRelido().catch(() => undefined);
        throw erro;
      }
    }, {
      releitura: async () => {
        // Uma consulta iniciada antes do save pode ainda estar trazendo a revisão anterior.
        await qc.cancelQueries({ queryKey: chaveDoMes, exact: true });
        await Promise.all([mesRelido().then(reconhecer), atualizarMeses()]);
      },
      conferir: async () => reconhecer(await mesRelido()),
    });
  };

  const dataLiberada = Boolean(data?.emission?.available_from && competencia < currentCompetencia());
  const canEmit = atual && publica && aberto && data?.emission?.can_emit === true && Boolean(revisao) && !pendencias && !dirty;
  const confirmaEstaRevisao = Boolean(confirmacao && confirmacao.escopo === escopo && confirmacao.versao === revisao && canEmit);
  const handleEmit = () => {
    if (!confirmaEstaRevisao || !canEmit || !revisao) return;
    emit.mutate({ competencia, data: { expected_review_version: revisao } }, {
      onSuccess: () => {
        setConfirmacao(null);
        toast({ title: "Fatura publicada", description: "A fatura está disponível para o cliente em Faturas." });
        void refetch();
      },
      onError: (erro) => {
        failure("Fatura não publicada")(erro);
        void refetch();
      },
    });
  };

  const handlePay = () => {
    if (!atual || acao?.tipo !== "pagar_no_wms") return;
    void acoes.executar(
      escopo,
      "pagar",
      () =>
        pay.mutateAsync({ competencia }).then(
          () => toast({ title: "Fatura marcada como paga" }),
          (erro: unknown) => {
            failure("Não foi possível marcar como paga")(erro);
            throw erro;
          },
        ),
      { releitura: refetch, conferir: async () => (await mesRelido())?.status === "pago" },
    );
  };
  const estadoDoSalvar = acoes.estado(escopo, "salvar");
  const estadoDoPagar = acoes.estado(escopo, "pagar");

  const status = data?.status ?? "aberto";
  // Onde o Financeiro está ligado, a emitida se fatura e se recebe lá (parte 7.2c).
  const acao = acaoDaArmazenagem(status, data?.fatura_id, user?.publicMetadata.role);
  const statusMeta = STATUS_META[status] ?? STATUS_META.aberto;
  const parametrosDaPrevia = new URLSearchParams({ competencia: mesNaTela.current, customer_code: cliente });
  if (aberto && revisao) parametrosDaPrevia.set("review_version", revisao);
  const podeAbrirPrevia = atual && (!aberto || Boolean(revisao)) && !dirty;

  return (
    <div className="space-y-2 md:space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {Array.from({ length: mesesFantasma }, (_, ordem) => (
          // O mês que a lista ainda vai trazer: o cartão na forma do real, fora da árvore, que entra aos 300 ms.
          <span
            key={`fantasma-${ordem}`}
            aria-hidden="true"
            data-fantasmas=""
            data-visivel={fantasmasDosMeses.visivel ? "" : undefined}
            className="hidden min-w-0 flex-col md:inline-flex rounded-2xl border border-border bg-card px-4 py-2"
          >
            <span className="flex h-5 items-center">
              <Esqueleto forma="texto" className="w-28" />
            </span>
            <span className="flex h-4 items-center">
              <Esqueleto forma="texto" className="h-2.5 w-20" />
            </span>
          </span>
        ))}
        {months.map((month) => {
          const meta = month.status === null ? null : (STATUS_META[month.status] ?? STATUS_META.aberto);
          return (
            <button
              key={month.competencia}
              type="button"
              aria-pressed={month.competencia === competencia}
              onClick={() => { setConfirmacao(null); setCompetencia(month.competencia); }}
              className={cn(
                "hidden min-w-0 min-h-11 md:block rounded-md border bg-card px-3 py-1.5 text-left transition-colors",
                month.competencia === competencia
                  ? "border-2 border-primary bg-info-soft/40"
                  : "border-border hover:bg-muted/40",
              )}
            >
              <span className="block text-sm font-semibold">{competenciaLabel(month.competencia)}</span>
              <span className="flex min-h-4 items-center gap-1.5 text-xs text-muted-foreground">
                {meta === null ? (
                  // Antes da lista dos meses, o bloco no lugar do estado; na falha, "—": a tela não afirma o que não leu.
                  mesesSemLeitura ? "—" : <Esqueleto forma="texto" className="h-2.5 w-20" />
                ) : (
                  <>
                    <span className={cn("h-1.5 w-1.5 rounded-full", STATUS_DOT[month.status ?? "aberto"] ?? "bg-amber-500")} />
                    {meta.label}
                    {month.status !== "aberto" && month.total ? ` · ${fmtBRL(month.total)}` : ""}
                  </>
                )}
              </span>
            </button>
          );
        })}
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-border bg-card px-3 text-sm text-muted-foreground hover:bg-surface-hover focus-within:outline-hidden focus-within:ring-2 focus-within:ring-foco">
          <CalendarDays className="size-4" aria-hidden="true" />
          Competência
          <input
            type="month"
            aria-label="Competência"
            value={competencia}
            max={currentCompetencia()}
            onChange={(event) => { if (event.target.value) { setConfirmacao(null); setCompetencia(event.target.value); } }}
            className="w-32 bg-transparent text-sm text-foreground focus-visible:outline-hidden"
          />
        </label>
      </div>

      {periodosFalharam ? (
        // A lista dos meses que não veio: o "—" nos cartões e o aviso, com "Tentar de novo"; o mês na tela segue.
        <FalhaNaLeitura leitura={periodos} erro={meses.error} mensagem="Não consegui carregar os meses." focoAoSair={idDaLinha} />
      ) : null}

      {/* A casa do estado do mês, logo abaixo dos meses, sempre reservada: "Carregando outubro de 2026…" na primeira
          leitura, com o esqueleto do mês no lugar dele; "Atualizado às", a troca que passa de 5 s, a releitura que falha
          e a falta de conexão, sem empurrar o mês (carregamento v2, parte 13d). */}
      <LinhaDeEstado id={idDaLinha} leitura={leituraDaLinha} objeto={competenciaLabel(competencia).toLowerCase()} />

      {clienteFalhou ? (
        // A lista dos clientes que falhou: a falha no lugar do mês, e "Tentar de novo" lê a lista dos clientes.
        <FalhaDoClienteAtivo focoAoSair={idDaLinha} />
      ) : lista.falhou ? (
        <FalhaNaLeitura leitura={leitura} erro={lista.erro} mensagem={humanApiError(lista.erro, "Não consegui calcular a competência.")} focoAoSair={idDaLinha} />
      ) : isLoading || !data ? (
        <EsqueletoDoMes
          visivel={fantasmas.visivel}
          idDaLinha={idDaLinha}
          automaticos={contagem.linhas("automaticos")}
          servicos={contagem.linhas("servicos")}
        />
      ) : (
        <div className="grid grid-cols-1 gap-2 md:gap-4 lg:grid-cols-[minmax(0,1fr)_340px] lg:grid-rows-[auto_1fr] lg:items-start" {...troca.props} {...(chegando ? { "data-chegada": "" } : {})}>
          <aside className="min-w-0 rounded-lg border border-border bg-card px-3 py-2 md:p-4 lg:col-start-2 lg:row-start-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="min-w-0 break-words text-sm font-semibold">{data.customer_name || cliente} · {competenciaLabel(mesNaTela.current)}</h2>
                <span className={cn("rounded-full border px-2 py-0.5 text-xs font-semibold", statusMeta.className)}>{statusMeta.label}</span>
              </div>
              <div className="mt-1 flex flex-wrap items-baseline md:mt-3 justify-between gap-x-3 gap-y-1">
                <span className="text-sm text-muted-foreground">{aberto ? "Total previsto salvo" : "Total publicado"}</span>
                <strong className="break-all text-2xl tabular-nums">{fmtBRL(data.total)}</strong>
              </div>
              {aberto ? <>
                <div className="flex flex-wrap items-baseline justify-between gap-x-2"><p className="text-sm">{pendencias} {pendencias === 1 ? "pendência" : "pendências"} · {ajustes} {ajustes === 1 ? "ajuste" : "ajustes"}</p>
                  {itens.length > 4 && <a href={`#${idDasAcoes}`} className="inline-flex min-h-11 items-center rounded-sm px-1 text-sm underline underline-offset-2 focus-visible:outline-2 lg:hidden">Ir para ações</a>}
                </div>
                {dirty && <p className="mt-2 text-sm font-medium text-warning-soft-foreground">Salve as alterações para atualizar a prévia.</p>}
                {mudouNoServidor && <div className="mt-2 space-y-1 text-sm">
                  <p>Os dados salvos mudaram. Confira as quantidades atuais antes de salvar seus ajustes.</p>
                  {rascunho && Object.keys(rascunho.linhas).some((id) => !revisoes.has(id)) && <p>Os ajustes em serviços removidos da tabela serão descartados ao usar a revisão atual.</p>}
                  <Button variant="outline" className="min-h-11" onClick={() => {
                    if (!revisao || !rascunho) return;
                    setRascunhos((anteriores) => {
                      const proximos = { ...anteriores };
                      const linhas = Object.fromEntries(Object.entries(rascunho.linhas).filter(([id]) => revisoes.has(id)));
                      if (Object.keys(linhas).length) proximos[escopo] = { linhas, versao: revisao };
                      else delete proximos[escopo];
                      return proximos;
                    });
                  }}>Usar a revisão atual</Button>
                </div>}
                {!dataLiberada && data.emission?.available_from && <p className="mt-1 text-xs text-muted-foreground">
                  Emissão liberada a partir de {formatarDataInterna(data.emission.available_from)}.
                </p>}
              </> : <ul className="mt-2 space-y-1 text-sm">
                <Check tone="ok" title={`Emitida${data.emitido_em ? ` em ${formatarDataInterna(data.emitido_em) ?? ""}` : ""}`} />
                <Check tone={status === "pago" ? "ok" : "wait"} title={status === "pago" ? `Paga${data.pago_em ? ` em ${formatarDataInterna(data.pago_em) ?? ""}` : ""}` : "Aguardando pagamento"} />
              </ul>}
          </aside>
          <div className="min-w-0 space-y-2 md:space-y-4 lg:col-start-1 lg:row-start-1 lg:row-span-2">
            {atual && prepara && cliente && (
              <FretesDaCompetencia key={escopo} customer={cliente} competencia={competencia} />
            )}
            <section className="relative min-w-0 overflow-hidden rounded-lg border border-border bg-card">
              <BarraDaLista ativa={lista.trocando} />
              <RevisaoDosServicos key={escopo} itens={itens}
                fichaDoFrete={atual && prepara && cliente ? (id) => <AbrirFrete orderId={id} customer={cliente} label="Consultar frete do pedido" /> : undefined} editavel={atual && aberto && prepara && Boolean(revisao)}
                alterar={alterarLinha} somenteExcecoes={filtro === escopo} filtrar={(ativo) => setFiltro(ativo ? escopo : null)} />
            </section>
          </div>
          <section aria-labelledby={idDasAcoes} className="min-w-0 space-y-2 rounded-lg border border-border bg-card p-3 md:p-4 lg:sticky lg:top-0 lg:col-start-2 lg:row-start-2">
            <h2 id={idDasAcoes} tabIndex={-1} className="scroll-mt-4 rounded-sm text-sm font-semibold focus-visible:outline-2">Ações do fechamento</h2>
            {dirty && excedeuAjustes && <p className="text-sm text-warning-soft-foreground">
              O máximo é de {LIMITE_DE_AJUSTES} serviços com ajustes ou notas por competência. Restaure lançamentos para salvar as alterações.
            </p>}
            <div className="flex flex-col gap-2">
                {aberto && prepara && (dirty || estadoDoSalvar !== "repouso") && <SaiComOFoco alvo={idDaFatura}>
                  <BotaoDeAcao estado={estadoDoSalvar} icone={<Save aria-hidden="true" />} className="min-h-11"
                    bloqueado={Boolean(excedeuAjustes || mudouNoServidor || quantidadesInvalidas)}
                    rotulo="Salvar quantidades" andamento="Salvando…" sucesso="Quantidades salvas" erro="Quantidades não salvas" onClick={handleSave} />
                </SaiComOFoco>}
                {podeAbrirPrevia ? <Button asChild variant="outline" className="min-h-11">
                  <Link id={idDaFatura} href={`/faturamento/fatura?${parametrosDaPrevia}`}>
                    <FileText className="mr-1 size-4" aria-hidden="true" />{aberto ? "Ver prévia da fatura (PDF)" : "Ver fatura (PDF)"}
                  </Link>
                </Button> : aberto ? <Button variant="outline" className="min-h-11" disabled>Ver prévia da fatura (PDF)</Button> : null}
                {aberto && prepara && AJUSTE_MANUAL_LIBERADO && atual && cliente && <>
                  <Button variant="outline" className="min-h-11" onClick={() => setAjusteAberto(true)}>Ajuste manual</Button>
                  <AjusteManual
                    aberto={ajusteAberto}
                    ajustes={((data as { ajustes?: LinhaDeAjuste[] } | undefined)?.ajustes ?? [])}
                    totalCents={Math.round(Number(data?.total ?? 0) * 100)}
                    competencia={competencia}
                    cliente={cliente}
                    versao={revisao ?? undefined}
                    aoFechar={() => setAjusteAberto(false)}
                    aoSalvar={() => { void refetch(); }}
                  />
                </>}
                {aberto && publica && <>
                  <Button disabled={!canEmit} className="min-h-11" onClick={() => revisao && canEmit && setConfirmacao({ escopo, versao: revisao })}>
                    <Send className="mr-1 size-4" aria-hidden="true" />Validar e publicar
                  </Button>
                  <Confirmacao aberta={confirmaEstaRevisao} ocupada={emit.isPending}
                    titulo={`Publicar a fatura de ${competenciaLabel(competencia)}?`}
                    descricao={<>{data.customer_name || cliente} receberá a fatura de <strong>{fmtBRL(data.total)}</strong> no portal. A publicação congela os valores desta revisão.</>}
                    confirmar="Validar e publicar" confirmando="Publicando…" onConfirmar={handleEmit} onFechar={() => setConfirmacao(null)}
                    focoAoFechar={() => document.getElementById(idDaFatura)} />
                </>}
                {acao?.tipo === "pagar_no_wms" || estadoDoPagar !== "repouso" ? (
                  <SaiComOFoco alvo={idDaFatura}>
                    <BotaoDeAcao
                      variant="outline"
                      estado={estadoDoPagar}
                      icone={<CheckCircle2 aria-hidden="true" />}
                      rotulo="Marcar como paga"
                      andamento="Marcando como paga…"
                      sucesso="Marcada como paga"
                      erro="Não marcada como paga"
                      onClick={handlePay}
                    />
                  </SaiComOFoco>
                ) : null}
                {acao?.tipo === "abrir_no_financeiro" ? (
                  <Button asChild variant="outline">
                    <Link href={acao.href}>
                      <CheckCircle2 className="mr-2 h-4 w-4" />
                      {acao.rotulo}
                    </Link>
                  </Button>
                ) : null}
                {acao?.tipo === "nf_vinculada" ? (
                  <p className="text-sm text-muted-foreground">
                    Esta competência já está vinculada a uma nota fiscal. O pagamento precisa ser conciliado com essa nota antes de registrar a baixa.
                  </p>
                ) : null}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

/**
 * O mês ainda lendo (carregamento v2, parte 13d; momento 2): a forma final, com
 * os títulos reais e os blocos no lugar das linhas, do total e das ações. Os
 * blocos entram aos 300 ms, com o brilho de dois ciclos; quem diz o que lê é a
 * linha de estado ("Carregando outubro de 2026…"), que descreve a região
 * ocupada. Os blocos ficam fora da árvore de acessibilidade.
 */
function EsqueletoDoMes({
  visivel,
  idDaLinha,
  automaticos,
  servicos,
}: {
  visivel: boolean;
  idDaLinha: string;
  automaticos: number;
  servicos: number;
}) {
  const fantasmas = { "aria-hidden": true, "data-fantasmas": "", "data-visivel": visivel ? "" : undefined } as const;
  // Um brilho por cartão, nunca um por bloco (seção 5.2): as linhas automáticas, os serviços e o total, a 120 ms um do
  // outro; só depois dos 300 ms, para os dois ciclos caberem nos 5 s do movimento.
  const cartao = (ordem: number, classes: string) => ({
    ...fantasmas,
    className: cn(classes, visivel && "carregando-com-brilho"),
    style: visivel ? ({ "--ordem": String(ordem) } as CSSProperties) : undefined,
  });
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_340px]" aria-busy="true" aria-describedby={idDaLinha}>
      <aside className="min-w-0 lg:col-start-2 lg:row-start-1 lg:self-start">
        <div {...cartao(0, "space-y-3 rounded-lg border border-border bg-card p-4")}>
          <div className="flex justify-between gap-2"><Esqueleto forma="texto" className="w-32"/><Esqueleto forma="bloco" className="h-5 w-16 rounded-full"/></div>
          <div className="flex items-baseline justify-between gap-2"><Esqueleto forma="texto" className="w-20"/><Esqueleto forma="bloco" className="h-7 w-28"/></div>
          <Esqueleto forma="texto" className="w-40 max-w-full"/>
          <div className="hidden space-y-2 lg:block"><Esqueleto forma="botao" className="h-11 w-full"/><Esqueleto forma="botao" className="h-11 w-full"/></div>
        </div>
      </aside>
      <section className="min-w-0 overflow-hidden rounded-lg border border-border bg-card lg:col-start-1 lg:row-start-1">
        <h2 className="px-4 py-4 text-base font-semibold">Serviços do mês</h2>
        {[automaticos, servicos].map((quantidade, grupo) => (
          <div key={grupo} {...cartao(grupo + 1, "divide-y divide-border border-t border-border px-4")}>
            {Array.from({ length: quantidade }, (_, ordem) => <div key={ordem} className="space-y-2 py-3">
              <div className="flex justify-between gap-2"><Esqueleto forma="texto" className="w-32"/><Esqueleto forma="texto" className="w-20"/></div>
              <Esqueleto forma="texto" className="w-40 max-w-full"/>
              <Esqueleto forma="texto" className="w-28 max-w-full"/>
              <Esqueleto forma="botao" className="h-10 w-24"/>
            </div>)}
          </div>
        ))}
      </section>
    </div>
  );
}

function Check({ tone, title }: { tone: "ok" | "wait"; title: string }) {
  const Icon = tone === "ok" ? CheckCircle2 : Clock3;
  return (
    <li className="flex gap-2">
      <Icon aria-hidden="true" className={cn("mt-0.5 size-4 shrink-0", tone === "ok" ? "text-success-soft-foreground" : "text-info-soft-foreground")}/>
      <span>{title}</span>
    </li>
  );
}
