import { ehFaltaDeConexao } from "@/lib/conexao";
import { prazoDoPedidoEmIso, problemaDoPrazoDoPedido } from "@/lib/portal/data-do-campo";
import { CampoData } from "@/components/portal/campo-data";
import { ConexoesDaLoja, permiteConexaoDaLoja, useRetornoDaConexao } from "@/components/portal/conexoes-da-loja";
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type Ref, type RefObject } from "react";
import { flushSync } from "react-dom";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useSearch } from "wouter";
import { BRAZIL_STATES, explicitDestination, hojeNoPortal, isOrderPurpose, LIMITES, ordemDoTamanho, tamanhoDoCodigo, type OrderPurpose } from "@workspace/dominio";
import {
  AlertTriangle,
  ArrowDownWideNarrow,
  Archive,
  Box,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Grid2X2,
  List,
  Package,
  PackageCheck,
  PackageOpen,
  PackagePlus,
  Plus,
  Search,
  ShoppingCart,
  SlidersHorizontal,
  TrendingDown,
  Truck,
  X,
  type LucideIcon,
} from "lucide-react";

import { BotaoDeAcao } from "@/components/ui/botao-de-acao";
import { Button } from "@/components/ui/button";
import { CarregandoNaRegiao } from "@/components/ui/carregando-na-regiao";
import { Dialog, useConteudoEmAcao } from "@/components/ui/dialog";
import { Chip as UiChip } from "@/components/ui/chip";
import { FalhaAoVivo } from "@/components/ui/erro-na-leitura";
import { FilterGroup, FilterSheet } from "@/components/ui/filter-panel";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { useAnuncio } from "@/lib/carregando/anunciador";
import { relerDoZero } from "@/lib/carregando/reler-do-zero";
import { useAcaoNaLinha, type AcaoNaLinha } from "@/lib/carregando/use-acao-na-linha";
import { useLeituraComFalha } from "@/lib/carregando/use-leitura-com-falha";
import { cartFromDraft, draftScope, dueAtFromDraft, takeDraft } from "@/lib/agent-draft";
import { PortalStoreEventBoundary, usePortalStock, type PortalStock } from "@/lib/portal/stock-context";
import { useAppUser } from "@/lib/auth";
import {
  browserCartStorage,
  cartStorageKey,
  cartPurpose,
  usesLegacyOrderFields,
  type OrderCartFields,
  consumirEnvioGuardado,
  envioDoPedido,
  isStoredCartSaved,
  patchStoredCart,
  readStoredCart,
  subscribeCartWrites,
  watchStoredCart,
  type EnvioDoPedido,
  type StoredCart,
} from "@/lib/client-cart";
import { consultaDoRascunho, RESERVA_POR_PERIODO } from "@/lib/eventos/reserva";
import { DisponibilidadeNoPeriodo, SaldoNoPeriodo } from "@/features/eventos/disponibilidade-no-periodo";
import { comQuantidade, resumoDosItens } from "@/lib/eventos/itens";
import { itensComProduto, limiteDosItensAtingido, quantidadesNoEvento } from "@/lib/eventos/itens-do-estoque";
import { eventoDaBusca, hrefDaEdicao } from "@/lib/eventos/navegacao";
import type { EdicaoView } from "@/lib/eventos/tipos";
import { useEdicaoDoEvento } from "@/lib/eventos/use-eventos";
import { focarSemRolar, lugarPadraoDoFoco, podeReceberFoco, segurarOFocoQueSai, vigiarFocoDeVolta } from "@/lib/foco-de-volta";
import { EVENTOS_LIBERADO } from "@/lib/liberacao";
import {
  overviewLine,
  productGender,
  productTitle,
  productTitleWithSize,
  productType,
  stockOverview,
  typeOptions,
  typeValue,
  type ProductGender,
} from "@/lib/portal-stock";
import { cn } from "@/lib/utils";
import { displayName, groupFamilies, variantLabel, type Family } from "@/lib/stock-variants";
import type { ErroDaCallable } from "@/lib/wms/erro-da-callable";

import { atualizarHistorico, cancelarLeiturasDoPedido, confirmarEnvio, invalidarLeiturasDoPedido, pedidoEmEnvio } from "./cache-do-pedido";
import { DatasDeEntrada, buscarDatasDeEntrada, type DataDeEntrada, type LeituraDasDatas } from "./datas-de-entrada";
import { FaixaDoEvento, PainelDoEvento, useFecharTravado, useGravacaoDosItens } from "./estoque-evento";
import { ItensDoEventoDialogo } from "./evento-itens-dialogo";
import { QuantityStepper, clampQuantity } from "./quantity-stepper";
import { StockTypeFilter } from "./stock-type-filter";
import { groupInventoryProducts, type StockProduct } from "./produtos-do-estoque";

import {
  ClientDataBoundary,
  ClientModuleLoading,
  ClientModuleError,
  useClientOverview,
  ClientModuleShell,
  EmptyModuleState,
  createClientRequest,
  firstText,
  formatNumber,
  getInventoryItems,
  inventoryItemAvailable,
  normalizeSlug,
  type CreateClientRequestItem,
  type CreateClientRequestPayload,
} from "./shared";

export { groupInventoryProducts };

type StockViewMode = "lista" | "cards";
type StockFilter = "todos" | "disponiveis" | "baixo" | "zerado" | "arquivados" | "no_evento" | "fora_do_evento";
type StockSort = "maior-saldo" | "menor-saldo" | "nome";
type ProductAction = "restock" | "archive" | "restore";

type CartLine = {
  product: StockProduct;
  quantity: number;
};

type ProductActionCommand = {
  action: ProductAction;
  product: StockProduct;
};

const stockFilterOptions: Array<{
  value: StockFilter;
  label: string;
  icon: LucideIcon;
}> = [
  { value: "todos", label: "Todos", icon: Package },
  { value: "disponiveis", label: "Com saldo", icon: PackageCheck },
  { value: "baixo", label: "Abaixo do mínimo", icon: AlertTriangle },
  { value: "zerado", label: "Sem saldo", icon: Archive },
  { value: "arquivados", label: "Arquivados", icon: Archive },
  { value: "no_evento", label: "No evento", icon: CalendarDays },
  { value: "fora_do_evento", label: "Fora do evento", icon: Package },
];

/** O saldo do select, fora do modo do evento: Arquivados é do Cadastro, e o evento só existe no modo. */
const OPCOES_DE_SALDO: readonly StockFilter[] = ["todos", "disponiveis", "baixo", "zerado"];

/** O saldo do select no Estoque montando o evento (docs/mockups/EventosPortalEstoque.dc.html). */
const OPCOES_DE_SALDO_DO_EVENTO: readonly StockFilter[] = ["todos", "disponiveis", "no_evento", "fora_do_evento"];

/**
 * O id de toda edição (o ID_DA_EDICAO do servidor, functions/wms/src/domain/eventos/arquivos.ts): só ele vai à
 * leitura do modo. O `?evento=` de outro formato (o `cev_` do "Usar no pedido" antigo, num link guardado) não é lido.
 */
const ID_DA_EDICAO = /^ced_[a-f0-9]{16}$/;

/** A recusa da gravação porque outra aba mudou a edição (o CAS do saveEventEdition), como no formulário da parte 4. */
const CONFLITO_DA_EDICAO = /mudou em outra aba/;

function ehConflitoDaEdicao(erro: ErroDaCallable) {
  return erro.code === "failed-precondition" && CONFLITO_DA_EDICAO.test(erro.message);
}

/**
 * A frase com que o servidor recusa a 101ª linha (o `itens` do PatchDaEdicaoSchema, functions/wms/src/domain/eventos/
 * edicao.ts): a tela recusa o SKU novo da edição cheia antes de gravar, com a mesma frase.
 */
const FRASE_DO_LIMITE_DE_ITENS = `A edição leva até ${LIMITES.itens} itens`;

/**
 * O Estoque montando o evento (docs/mockups/EventosPortalEstoque.dc.html), nos cartões, na lista e no detalhe: a
 * edição aberta e a quantidade de cada SKU na lista em vigor dela. Sem ele, o Estoque do pedido avulso, como sempre.
 */
export type ModoEvento = { idDaEdicao: string; noEvento: Readonly<Record<string, number>> };

/**
 * A chave da ação do evento de um produto (`AcoesDosProdutos`), por edição: a espera, o sucesso e a recusa da gravação
 * de uma ficam com ela, e a outra que abre com o Estoque montado (o voltar do navegador) tem o produto livre. A
 * reposição e o arquivo do zerado seguem pela chave do produto.
 */
function chaveDaAcaoDoEvento(idDaEdicao: string, product: Pick<StockProduct, "key">) {
  return `${idDaEdicao}:${product.key}`;
}

/**
 * A gaveta "Itens do evento": abaixo do xl, pelo cabeçalho ou pela barra do celular; no xl, na Grade, pela "Tela
 * cheia" da coluna, e na Lista, que não tem a coluna, pelo cabeçalho.
 */
type GavetaDoEvento = { cheia: boolean; daColuna: boolean };

const STOCK_PAGE_SIZE = 48;
const GROUP_STORAGE_KEY = "dute.portal.agrupar-tamanhos";

const stockSortOptions: Array<{
  value: StockSort;
  label: string;
}> = [
  { value: "maior-saldo", label: "Maior saldo" },
  { value: "menor-saldo", label: "Menor saldo" },
  { value: "nome", label: "Nome: A-Z" },
];

/**
 * A ação de cada produto zerado (Avisar reposição, Arquivar, Devolver à
 * vitrine), no card, na lista e no detalhe (carregamento v2, parte 13f): cada
 * produto tem a própria espera (`useAcaoNaLinha`), com o gerúndio no botão,
 * e os outros produtos ficam livres. No lugar do `isPending` compartilhado,
 * que apagava os dois botões do detalhe juntos e não chegava ao card.
 */
const AcoesDosProdutos = createContext<AcaoNaLinha<string> | null>(null);

export function ClienteEstoque() {
  const search = useSearch();
  return <PortalStoreEventBoundary active={Boolean(EVENTOS_LIBERADO && eventoDaBusca(search))}><EstoqueSelecionado /></PortalStoreEventBoundary>;
}

function EstoqueSelecionado() {
  const selection = usePortalStock();
  const { user } = useAppUser();
  const customer = user?.publicMetadata?.role === "cliente" ? user.publicMetadata.customer_code : undefined;
  const connectionNotice = useRetornoDaConexao(user?.uid, customer, selection);
  if (selection.loading) return <ClientModuleLoading titulo="Estoque" rotulo="Consultando os estoques liberados…" />;
  if (selection.error) return <ClientModuleError semConexao={ehFaltaDeConexao(selection.error)} tentando={false} onTentar={selection.retry} />;
  if (!selection.stock) return <ClientModuleShell title="Estoque" overview={{}} icon={Box}>
    <EmptyModuleState icon={PackageOpen} title="Nenhum estoque liberado" description="Entre em contato com o responsável pelo seu acesso para solicitar a liberação de um estoque." />
  </ClientModuleShell>;
  return <CatalogoDoEstoque key={selection.stock.id} stock={selection.stock} connectionNotice={connectionNotice} />;
}

function CatalogoDoEstoque({ stock, connectionNotice }: { stock: PortalStock; connectionNotice: ReturnType<typeof useRetornoDaConexao> }) {
  const { accessKey, managed } = usePortalStock();
  const overviewQuery = useClientOverview(stock.id);
  const { user } = useAppUser();
  const cartKey = cartStorageKey(overviewQuery.data?.customer?.code || "", user?.uid || "", stock.id);
  const [searchTerm, setSearchTerm] = useState("");
  const [viewMode, setViewMode] = useState<StockViewMode>("cards");
  const [stockFilter, setStockFilter] = useState<StockFilter>("todos");
  const [categoryFilters, setCategoryFilters] = useState<string[]>([]);
  const [filterResetKey, setFilterResetKey] = useState(0);
  const [sortMode, setSortMode] = useState<StockSort>("maior-saldo");
  const [visibleProductLimit, setVisibleProductLimit] =
    useState(STOCK_PAGE_SIZE);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [cartLoadedKey, setCartLoadedKey] = useState("");
  const [cartSeed, setCartSeed] = useState(0);
  const [draftQuantities, setDraftQuantities] = useState<
    Record<string, number>
  >({});
  const [cartOpen, setCartOpen] = useState(false);
  const [selectedProductKey, setSelectedProductKey] = useState<string | null>(
    null,
  );
  // O que o detalhe acabou de pôr no pedido: o painel fica aberto e confirma
  // (docs/mockups/PortalDetalheAdicionado.dc.html), para pedir outro tamanho
  // sem reabrir. Vale só para o produto que está aberto, e no destino de onde
  // veio: a edição em que gravou (montando o evento) ou o pedido (null).
  const [adicionadoNoDetalhe, setAdicionadoNoDetalhe] = useState<{
    key: string;
    quantidade: number;
    destino: string | null;
  } | null>(null);
  // Agrupar tamanhos é preferência de quem usa: fica salva neste navegador.
  const [groupVariants, setGroupVariantsState] = useState(() => {
    try {
      return window.localStorage.getItem(GROUP_STORAGE_KEY) !== "nao";
    } catch {
      return true;
    }
  });
  const setGroupVariants = (value: boolean) => {
    setGroupVariantsState(value);
    try {
      window.localStorage.setItem(GROUP_STORAGE_KEY, value ? "sim" : "nao");
    } catch {
      // Sem storage (aba privada): vale só nesta visita.
    }
  };
  const [cartExpanded, setCartExpanded] = useState(false);
  // Sem storage, o envio em andamento vale enquanto a tela estiver aberta.
  const envioDaVisita = useRef<EnvioDoPedido | null>(null);
  const linhasEmEnvio = useRef<CartLine[]>([]);
  // O aviso de reposição de cada produto que ainda não deu certo: a nova
  // tentativa repete a chave, e o servidor não abre um segundo aviso.
  const reposicoesNaVisita = useRef(new Map<string, EnvioDoPedido>());
  useEffect(() => {
    if (!cartKey || cartLoadedKey === cartKey) return;
    setCart(readStoredCart(browserCartStorage(), cartKey).cart);
    setCartLoadedKey(cartKey);
  }, [cartKey, cartLoadedKey]);
  useEffect(() => {
    if (!cartKey || cartLoadedKey !== cartKey) return;
    patchStoredCart(browserCartStorage(), cartKey, { cart });
  }, [cart, cartLoadedKey, cartKey]);
  // Outra aba enviou ou mudou o pedido: esta aba passa a mostrar o que está guardado.
  useEffect(
    () =>
      watchStoredCart(window, browserCartStorage(), cartKey, (next) => {
        // Igual ao desta aba: não grava de volta.
        setCart((current) => (JSON.stringify(current) === JSON.stringify(next.cart) ? current : next.cart));
        setCartSeed((current) => current + 1);
      }),
    [cartKey],
  );
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const search = useSearch();
  const wantsDraft = new URLSearchParams(search).get("rascunho") === "1";

  // Antes do modo, que espera o envio a caminho (abaixo).
  const chaveDoEnvio = ["envio-do-carrinho", cartKey];
  const envioAtivo = useIsMutating({ mutationKey: chaveDoEnvio }) > 0;
  const chaveDaTela = useRef(cartKey);
  chaveDaTela.current = cartKey;
  const estavaEnviando = useRef(false);
  useEffect(() => {
    // Se a pessoa saiu e voltou durante o POST, a instância anterior pode ter esvaziado o pedido.
    if (estavaEnviando.current && !envioAtivo && cartKey) {
      setCart(readStoredCart(browserCartStorage(), cartKey).cart);
      setCartSeed((atual) => atual + 1);
    }
    estavaEnviando.current = envioAtivo;
  }, [envioAtivo, cartKey]);
  const requestMutation = useMutation({
    mutationKey: chaveDoEnvio,
    mutationFn: ({ pedido }: { pedido: CreateClientRequestPayload; enviado: StoredCart }) => createClientRequest(pedido),
    onMutate: async ({ pedido }) => {
      const cliente = overviewQuery.data?.customer?.code;
      const provisoria = pedidoEmEnvio(pedido);
      await cancelarLeiturasDoPedido(queryClient);
      atualizarHistorico(queryClient, cliente, (pedidos) => [provisoria, ...pedidos.filter((p) => p.id !== provisoria.id)], accessKey, stock.id);
      return { provisoria, cliente };
    },
    onSuccess: (resposta, { enviado }, contexto) => {
      if (contexto) atualizarHistorico(queryClient, contexto.cliente, (pedidos) => confirmarEnvio(pedidos, contexto.provisoria, resposta), accessKey, stock.id);
      void invalidateClientData(queryClient);
      const restante = consumirEnvioGuardado(browserCartStorage(), cartKey, enviado);
      if (!montado.current || chaveDaTela.current !== cartKey) return;
      toast({ title: "Pedido enviado para a Dutelog", description: "Acompanhe a separação e a entrega em Pedidos." });
      envioDaVisita.current = null;
      // Outra aba pode ter começado outro pedido enquanto este aguardava resposta.
      setCart(restante.cart);
      setCartSeed((atual) => atual + 1);
      if (!Object.keys(restante.cart).length && !restante.orderName && !restante.destination && !restante.destinationState && !restante.destinationPostalCode && !restante.orderPurpose && !restante.dueAt && !restante.notes) {
        setCartOpen(false);
        navigate("/portal/pedidos");
      }
    },
    onError: (error, _payload, contexto) => {
      if (contexto) atualizarHistorico(queryClient, contexto.cliente, (pedidos) => pedidos.filter((p) => p.id !== contexto.provisoria.id), accessKey, stock.id);
      void invalidarLeiturasDoPedido(queryClient);
      toast({
        title: "Não foi possível enviar o pedido",
        description:
          error instanceof Error
            ? error.message
            : "Revise os itens selecionados e tente novamente.",
        variant: "destructive",
      });
    },
  });

  // O Estoque montando o evento (parte 5 dos Eventos; docs/mockups/EventosPortalEstoque.dc.html): o ?evento=
  // da edição, lida ao vivo, abre o modo enquanto ela está em rascunho. Só o formato da edição vai à leitura.
  const idNaBusca = EVENTOS_LIBERADO ? eventoDaBusca(search) : null;
  const idDaEdicao = idNaBusca && ID_DA_EDICAO.test(idNaBusca) ? idNaBusca : null;
  // O invólucro do catálogo (abaixo) liga no primeiro ?evento= de uma edição desta visita e só sai com a tela: o
  // replace que tira o ?evento= ("Edição não encontrada") não monta o catálogo de novo. Montada sem ele, a tela segue
  // sem invólucro; sem a liberação, sempre.
  const [comInvolucro, setComInvolucro] = useState(idDaEdicao !== null);
  if (idDaEdicao !== null && !comInvolucro) setComInvolucro(true);
  const leituraDaEdicao = useEdicaoDoEvento(idDaEdicao);
  const edicaoLida = idDaEdicao ? leituraDaEdicao.edicao : undefined;
  const edicaoEmRascunho = edicaoLida?.status === "rascunho" ? edicaoLida : null;
  // O envio do pedido avulso a caminho, com a gaveta "Seu pedido" aberta, segura o modo: a gaveta que grava não fecha
  // no meio (parte 13a). No sucesso a tela vai a Pedidos; na recusa, o modo abre depois do toast.
  const esperandoOEnvio = edicaoEmRascunho !== null && cartOpen && requestMutation.isPending;
  const edicaoAberta = esperandoOEnvio ? null : edicaoEmRascunho;
  const modoEvento = edicaoAberta !== null;
  // A edição apagada, a de outro cliente e a leitura que falha chegam como falha (a regra lê o documento): a falha
  // fica na região antes da barra, com a nova tentativa, sem toast; o catálogo segue sem o modo.
  const lendoAEdicao = idDaEdicao !== null && edicaoLida === undefined && !leituraDaEdicao.erro;
  const falhouAEdicao = idDaEdicao !== null && edicaoLida === undefined && leituraDaEdicao.erro;
  // O que responde depois do toque (a gravação, o "Voltar ao evento") confere se a pessoa ainda está no Estoque, no
  // modo da mesma edição: a resposta que chega depois de ela sair, com o modo fechado ou com outra edição aberta (o
  // voltar do navegador) não fala da tela de agora nem mexe nela.
  const montado = useRef(true);
  useEffect(() => {
    montado.current = true;
    return () => {
      montado.current = false;
    };
  }, []);
  const idAberto = useRef<string | null>(null);
  idAberto.current = edicaoAberta?.id ?? null;
  // Os contadores de agora, para a gravação que responde não trocar pelo gravado o número mudado durante a espera.
  const rascunhos = useRef(draftQuantities);
  rascunhos.current = draftQuantities;
  /** O Estoque está na tela, no modo da edição dada. */
  function naEdicaoAberta(id: string | null) {
    return montado.current && id !== null && idAberto.current === id;
  }
  // As edições que outra aba enviou com o Estoque aberto (o "A edição já foi enviada" abaixo). O envio não volta atrás.
  const enviadas = useRef(new Set<string>());
  /**
   * A recusa da gravação vira toast. No modo da edição recusada, o conflito diz que a tela já mostra a outra aba (a
   * escuta trouxe o documento); fora dele (outra tela, o modo fechado, outra edição aberta), o toast diz o que não foi
   * gravado. A da edição que outra aba enviou, que ainda estava a caminho, não avisa: o toast é um por vez, e fica o
   * "A edição já foi enviada", que diz por quê.
   */
  function avisarFalhaDaGravacao(erro: ErroDaCallable, idDaGravacao: string | null) {
    if (idDaGravacao !== null && enviadas.current.has(idDaGravacao)) return;
    const descricao = !naEdicaoAberta(idDaGravacao)
      ? "A mudança nos itens do evento não foi gravada."
      : ehConflitoDaEdicao(erro)
        ? "Os itens na tela já são os gravados: confira e tente de novo."
        : null;
    toast({
      title: erro.message || "Não foi possível gravar no evento",
      ...(descricao ? { description: descricao } : {}),
      variant: "destructive",
    });
  }
  const gravacao = useGravacaoDosItens(edicaoAberta, avisarFalhaDaGravacao);
  const [gaveta, setGaveta] = useState<GavetaDoEvento | null>(null);
  const [vendoItensDoEvento, setVendoItensDoEvento] = useState(false);
  // Os "Voltar ao evento" que esperam, pela edição de cada toque: o da outra que abre com o Estoque montado (o voltar do
  // navegador) fica livre, e o de cada uma fica em andamento até a espera dela acabar, também na volta a ela pelo
  // histórico. O toque no que espera não começa outra espera, que navegaria de novo para a mesma edição.
  const [voltandoAoEvento, setVoltandoAoEvento] = useState<ReadonlySet<string>>(() => new Set());
  const botaoDaColuna = useRef<HTMLButtonElement>(null);
  const botaoDaGaveta = useRef<HTMLButtonElement>(null);
  // O "Ver pedido" do cabeçalho, aonde vai o foco dos "Itens do evento" que saem com o modo.
  const botaoDoPedido = useRef<HTMLButtonElement>(null);
  const coluna = useRef<HTMLDivElement>(null);
  const buscaDaColuna = useRef<HTMLInputElement>(null);
  // A busca da barra do catálogo, aonde vai o foco da coluna que sai com ele, e o "Filtrar por saldo" dela, aonde vai o
  // do último produto que sai da lista.
  const buscaDaBarra = useRef<HTMLInputElement>(null);
  const saldoDaBarra = useRef<HTMLSelectElement>(null);
  // O detalhe fechou pelo "Ver itens do evento" com a coluna à vista: o foco vai a ela, e não volta ao cartão.
  const focoNaColuna = useRef(false);
  // O lugar do foco quando o detalhe fecha com o cartão ou a linha que o abriu fora da lista (montando o evento, o que
  // o detalhe pôs no evento sai de "Fora do evento"): o lugarDoProdutoQueSai, lido na abertura. Sem ele, os vizinhos na
  // ordem do Tab, também lidos na abertura, eram o chip do saldo, escondido do md para cima, ou a ação do evento do
  // cartão de antes, que grava.
  const lugarDoDetalhe = useRef<(() => HTMLElement | null) | null>(null);

  // A edição aberta que muda com a tela aberta: o modo que abre ou fecha (a leitura que falha, o envio por outra aba)
  // e o ?evento= que troca de uma edição a outra (o voltar do navegador, com a leitura no meio ou não). O filtro que o
  // select do outro lado não oferece volta a "Todos"; o modo que abre fecha o pedido avulso, e a edição que sai leva a
  // gaveta e o diálogo. Os contadores dos cartões recomeçam: o número digitado para o pedido não vira o do evento, nem
  // o do evento o do pedido, nem o de uma edição o da outra. A confirmação do detalhe sai: é do toque, na edição de
  // antes, e não volta a ser dita. A gravação a caminho termina sozinha. Na renderização, como o React pede para o
  // estado que segue outro.
  const idNaTela = edicaoAberta?.id ?? null;
  const [edicaoDaTela, setEdicaoDaTela] = useState(idNaTela);
  if (edicaoDaTela !== idNaTela) {
    setEdicaoDaTela(idNaTela);
    setDraftQuantities({});
    setAdicionadoNoDetalhe(null);
    const semOpcao: readonly StockFilter[] = modoEvento ? ["baixo", "zerado"] : ["no_evento", "fora_do_evento"];
    if (semOpcao.includes(stockFilter)) {
      setStockFilter("todos");
      setVisibleProductLimit(STOCK_PAGE_SIZE);
    }
    if (modoEvento) setCartOpen(false);
    if (edicaoDaTela !== null) {
      setGaveta(null);
      setVendoItensDoEvento(false);
    }
  }

  // O ?evento= que não abre o modo: o id que não é de edição e a edição sem documento lido avisam e voltam ao
  // Estoque; a já enviada vai à página dela (até a parte 11, a lista). O aviso é um por ?evento=. A lista da enviada
  // que esperava o segundo do painel não vai: o servidor a recusaria, e o aviso do envio já diz por quê. A que já
  // estava a caminho volta recusada sem outro toast (`enviadas`).
  const recusaDoEvento: "nao-encontrada" | "enviada" | null =
    idNaBusca === null
      ? null
      : idDaEdicao === null || edicaoLida === null
        ? "nao-encontrada"
        : edicaoLida && edicaoLida.status !== "rascunho"
          ? "enviada"
          : null;
  useEffect(() => {
    if (!recusaDoEvento || !idNaBusca) return;
    if (recusaDoEvento === "enviada") {
      // Com o modo fechado, a edição já não chega aberta à gravação: o id é o da busca.
      enviadas.current.add(idNaBusca);
      gravacao.descartar(idNaBusca);
      toast({ title: "A edição já foi enviada", description: "Os itens não mudam depois do envio." });
      navigate(hrefDaEdicao(idNaBusca), { replace: true });
      return;
    }
    toast({ title: "Edição não encontrada", description: "Ela pode ter sido excluída. Veja a lista em Eventos.", variant: "destructive" });
    navigate("/portal/estoque", { replace: true });
    // O aviso segue a recusa e o id; o toast e o navigate não mudam o que se avisa.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recusaDoEvento, idNaBusca]);

  /**
   * "Voltar ao evento": a lista que espera vai na hora, e a tela navega quando tudo chegou ao servidor (sem replace).
   * Quem saiu do Estoque durante a espera (o menu, o voltar do navegador), ou abriu outra edição nele, não é puxado
   * de volta. A espera é da edição do toque, uma por edição: a que acaba solta só a dela, e a da outra, tocada depois,
   * continua; de volta à edição que ainda espera, o toque não começa a segunda, e a edição entra uma vez no histórico.
   */
  function voltarAoEvento() {
    if (!edicaoAberta || voltandoAoEvento.has(edicaoAberta.id)) return;
    const { id } = edicaoAberta;
    setVoltandoAoEvento((atual) => new Set(atual).add(id));
    const soltar = () =>
      setVoltandoAoEvento((atual) => {
        if (!atual.has(id)) return atual;
        const resto = new Set(atual);
        resto.delete(id);
        return resto;
      });
    gravacao.terminar().then(
      () => {
        soltar();
        if (naEdicaoAberta(id)) navigate(hrefDaEdicao(id));
      },
      // A recusa já saiu no toast: a pessoa fica no Estoque, com a lista do servidor.
      soltar,
    );
  }

  /** O "Itens do evento" do cabeçalho que está à vista: o de baixo do xl (o da gaveta) ou o do xl (o da coluna). */
  function botaoDoCabecalhoAVista(): HTMLElement | null {
    for (const botao of [botaoDaGaveta.current, botaoDaColuna.current]) {
      if (botao?.isConnected && window.getComputedStyle(botao).display !== "none") return botao;
    }
    return null;
  }

  /** O "Itens do evento" do xl: a coluna já está à vista, e o foco vai à busca dela (sem a busca, ao título). */
  function irParaAColuna() {
    const alvo = buscaDaColuna.current ?? coluna.current?.querySelector<HTMLElement>("h2") ?? null;
    if (alvo) focarSemRolar(alvo);
  }

  /** A coluna "Itens do evento" está na tela e à vista: na Grade, no xl. */
  function colunaAVista() {
    const elemento = coluna.current;
    return Boolean(elemento?.isConnected && window.getComputedStyle(elemento).display !== "none");
  }

  /**
   * O lugar do foco quando o último produto da lista sai com o botão (lugarDoProdutoQueSai): o "Filtrar por saldo" da
   * barra, do md para cima; abaixo do md, onde ele fica escondido, o "Filtros" do celular, que abre o mesmo filtro no
   * painel de baixo (um botão: o campo da busca abriria o teclado do celular); sem a barra, o título da página. Sempre
   * um lugar desenhado: os vizinhos do botão podem estar na coluna escondida abaixo do xl, e o foco num elemento sem
   * caixa fica no body.
   */
  function lugarNaBarra(): HTMLElement | null {
    const saldo = saldoDaBarra.current;
    const filtros = saldo?.closest("section")?.querySelectorAll<HTMLElement>('button[aria-label^="Filtros"]') ?? [];
    return [saldo, ...filtros].find(estaAVista) ?? lugarPadraoDoFoco();
  }

  /** Rascunho do Agent Dute: preenche o pedido; quem envia é a pessoa. */
  function applyDraft(products: StockProduct[]) {
    navigate("/portal/estoque", { replace: true });
    const draft = takeDraft("pedido", undefined, draftScope(accessKey, stock.id));
    if (!draft) return;
    const { cart: draftCart, missing } = cartFromDraft(products, draft);
    const next = {
      cart: draftCart,
      orderName: draft.nome ?? "",
      destination: draft.destino ?? "",
      destinationState: undefined,
      destinationPostalCode: undefined,
      orderPurpose: undefined,
      envio: undefined,
      dueAt: dueAtFromDraft(draft.prazo, draft.hora),
      notes: draft.observacoes ?? "",
      // O pedido fica ligado ao cartão de onde saiu: enviado aqui, o cartão mostra Enviado.
      mensagemDoAgente: draft.mensagem,
    };
    setCart(draftCart);
    if (cartKey) patchStoredCart(browserCartStorage(), cartKey, next);
    setCartSeed((current) => current + 1);
    setCartOpen(true);
    toast({
      title: "Rascunho do Agent Dute no pedido",
      description: missing.length
        ? `Confira e envie. Sem saldo agora: ${missing.join(", ")}.`
        : "Confira os itens, o destino e a data, e envie quando estiver certo.",
    });
  }

  const acoesDosProdutos = useAcaoNaLinha<string>();
  const productActionMutation = useMutation({
    mutationFn: async (command: ProductActionCommand) => {
      if (command.action === "restock") {
        const aviso = { ...buildReplenishmentRequest(command.product), stock_id: stock.id };
        const envio = envioDoPedido(
          reposicoesNaVisita.current.get(command.product.key),
          JSON.stringify(aviso),
          () => crypto.randomUUID(),
        );
        reposicoesNaVisita.current.set(command.product.key, envio);
        await createClientRequest({ ...aviso, idempotency_key: envio.chave });
        reposicoesNaVisita.current.delete(command.product.key);
        return command;
      }
      // Arquivar é do servidor (setClientItemArchived): valida saldo zero e
      // o cliente, grava quem arquivou e registra o evento.
      for (const id of archiveIds(command.product)) {
        await setItemArchived(id, command.action === "archive", stock.id);
      }
      return command;
    },
    onSuccess: ({ action }) => {
      if (action !== "restock") setSelectedProductKey(null);

      toast({
        title:
          action === "restock"
            ? "Reposição avisada para a Dutelog"
            : action === "archive"
              ? "Produto arquivado"
              : "Produto de volta à vitrine",
        description:
          action === "restock"
            ? "A Dutelog recebeu o aviso e vai acompanhar com o fornecedor."
            : action === "archive"
              ? "Some da vitrine e fica em Arquivados. Se o saldo voltar, ele reaparece."
              : "O produto aparece de novo na vitrine.",
      });
      // A releitura é a do `useAcaoNaLinha` (`releitura`), uma só: aqui ela leria o portal duas vezes.
    },
    onError: (error) => {
      toast({
        title: "Não foi possível registrar a ação",
        description:
          error instanceof Error
            ? error.message
            : "Tente novamente em alguns instantes.",
        variant: "destructive",
      });
    },
  });

  return (
    <AcoesDosProdutos.Provider value={acoesDosProdutos}>
    <ClientDataBoundary titulo="Estoque" stockId={stock.id}>
      {(overview) => {
        const rawItems = getInventoryItems(overview);
        const products = groupInventoryProducts(rawItems);
        const productByKey = new Map(
          products.map((product) => [product.key, product]),
        );
        // Os dois modos não se misturam na mesma visita: montando o evento, o pedido avulso não aparece nem muda
        // (o guardado no aparelho fica como estava).
        const cartDaTela = modoEvento ? {} : cart;
        // A lista em vigor só no modo: a que esperava o relógio quando o modo fechou fica com a gravação.
        const itensDoEvento = modoEvento ? gravacao.itens : [];
        const noEvento = quantidadesNoEvento(itensDoEvento);
        // Os cartões, a lista e o detalhe no modo: o contador, a linha do disponível, o selo e a ação do evento, a da
        // edição aberta.
        const modoDoEvento: ModoEvento | undefined = edicaoAberta
          ? { idDaEdicao: edicaoAberta.id, noEvento }
          : undefined;
        const cartLines = requestMutation.isPending && cartOpen ? linhasEmEnvio.current : getCartLines(cartDaTela, productByKey);
        const draftLoader = wantsDraft ? (
          <DraftLoader products={products} onLoad={applyDraft} />
        ) : null;
        const cartQuantity = cartLines.reduce(
          (sum, line) => sum + line.quantity,
          0,
        );
        const selectedProduct = selectedProductKey
          ? (productByKey.get(selectedProductKey) ?? null)
          : null;
        const categories = typeOptions(products);
        const summary = stockOverview(products);
        // "No evento": os produtos ativos com quantidade na lista em vigor; "Fora do evento", os outros ativos.
        // Sem o modo, a lista é vazia (e as duas opções nem aparecem).
        const ativosNoEvento = products.filter((product) => !product.archived && (noEvento[product.sku] ?? 0) > 0).length;
        const filterCounts: Record<StockFilter, number> = {
          todos: summary.items,
          disponiveis: summary.withStock,
          baixo: summary.low,
          zerado: summary.zero,
          arquivados: summary.archived,
          no_evento: ativosNoEvento,
          fora_do_evento: summary.items - ativosNoEvento,
        };
        const filtroDoCatalogo = {
          products,
          cart: cartDaTela,
          searchTerm,
          categoryFilters,
          stockFilter,
          noEvento,
        };
        // O resultado ("2 itens fora do evento") conta pela lista em vigor.
        const resultadoDoFiltro = filterProducts(filtroDoCatalogo);
        // Em "Fora do evento", o produto tocado fica na tela até a ação do evento dele, nesta edição, voltar ao
        // repouso: o "Gravando no evento…" e o "No evento" ficam à vista, e o segundo clique não cai no cartão que
        // subiria para o lugar dele.
        const filteredProducts =
          modoDoEvento && stockFilter === "fora_do_evento"
            ? filterProducts({
                ...filtroDoCatalogo,
                naEspera: (product) =>
                  acoesDosProdutos.estado(chaveDaAcaoDoEvento(modoDoEvento.idDaEdicao, product), "evento") !== "repouso",
              })
            : resultadoDoFiltro;
        const sortedProducts = sortProducts(filteredProducts, cartDaTela, sortMode);
        const visibleProducts = sortedProducts.slice(0, visibleProductLimit);
        const families = groupFamilies(
          sortedProducts,
          (product) => product.clientItemCode ?? product.clientCode,
          (product) => product.key,
          groupVariants,
        );
        const visibleFamilies = families.slice(0, visibleProductLimit);
        // Ao consumir o saldo, o tamanho aberto sai dos filtros "Com saldo"
        // e "Abaixo do mínimo". Mantenha-o só no detalhe, junto dos tamanhos
        // que ainda atendem ao filtro, para continuar o pedido sem reabrir.
        const detailFamilies =
          selectedProduct && !sortedProducts.some((product) => product.key === selectedProduct.key)
            ? groupFamilies(
                [...sortedProducts, selectedProduct],
                (product) => product.clientItemCode ?? product.clientCode,
                (product) => product.key,
                groupVariants,
              )
            : families;
        const selectedFamily = selectedProduct
          ? detailFamilies.find((family) =>
              family.variants.some((entry) => entry.item.key === selectedProduct.key),
            ) ?? null
          : null;
        const hasMoreProducts =
          viewMode === "cards"
            ? visibleFamilies.length < families.length
            : visibleProducts.length < sortedProducts.length;
        const hasActiveFilters =
          Boolean(searchTerm.trim()) ||
          stockFilter !== "todos" ||
          categoryFilters.length > 0;
        const activeFilters = activeCatalogFilters({
          stockFilter,
          categoryFilters,
          categories,
        });

        function resetVisibleProducts() {
          setVisibleProductLimit(STOCK_PAGE_SIZE);
        }

        function updateSearch(value: string) {
          setSearchTerm(value);
          resetVisibleProducts();
        }

        function updateStockFilter(value: StockFilter) {
          setStockFilter(value);
          resetVisibleProducts();
        }

        function updateCategoryFilters(values: string[]) {
          setCategoryFilters(values);
          resetVisibleProducts();
        }

        function updateSortMode(value: StockSort) {
          setSortMode(value);
          resetVisibleProducts();
        }

        function clearCatalogFilters() {
          setSearchTerm("");
          setStockFilter("todos");
          setCategoryFilters([]);
          setFilterResetKey((current) => current + 1);
          resetVisibleProducts();
        }

        function removeCatalogFilter(key: CatalogFilterKey) {
          if (key === "situacao" || key === "cadastro") updateStockFilter("todos");
          if (key.startsWith("tipo:")) updateCategoryFilters(categoryFilters.filter((value) => value !== key.slice(5)));
        }
        function getDraftQuantity(product: StockProduct) {
          return draftQuantityForProduct(product, cartDaTela, draftQuantities, modoDoEvento);
        }

        function updateDraftQuantity(product: StockProduct, quantity: number) {
          // No evento, de 1 a LIMITES.quantidade, sem o corte pelo saldo: a falta aparece no painel e no envio.
          if (modoEvento) {
            setDraftQuantities((current) => ({ ...current, [product.key]: quantidadeDoContadorNoEvento(quantity) }));
            return;
          }
          const max = liveAvailableForProduct(product, cartDaTela);
          setDraftQuantities((current) => ({
            ...current,
            [product.key]: max <= 0 ? 0 : clampQuantity(quantity, max),
          }));
        }

        /** O contador volta ao que está no evento (o rascunho gravado, ou o da lista que a recusa descartou). */
        function tirarORascunho(key: string) {
          setDraftQuantities((current) => {
            if (!(key in current)) return current;
            const { [key]: _gravado, ...rest } = current;
            return rest;
          });
        }

        /**
         * "Adicionar ao evento" e "Alterar no evento" (o cartão, a lista e o detalhe): a lista em vigor com a
         * quantidade do contador, pela gravação dos itens, com a espera no botão do produto. O SKU novo da edição
         * cheia recusa antes, com a frase do servidor, sem gravar. "Alterar no evento" com o número que já está no
         * evento fica ativo, como na prancha, e não vai ao servidor: a edição não sobe nem nasce conflito com outra
         * aba, e o botão diz "No evento", como depois de gravar. O rascunho sai quando grava e na recusa por
         * conflito (a lista na tela já é a do servidor); nas outras recusas, fica para a nova tentativa. A resposta
         * que chega com a pessoa fora do Estoque, com o modo fechado ou com outra edição aberta não mexe no contador
         * nem confirma: os dois modos, e duas edições, não se misturam. O número que a pessoa mudou no contador
         * durante a gravação fica para o próximo toque, sem a confirmação do número gravado. A espera do botão é a do
         * produto nesta edição: com outra aberta, o produto dela está livre.
         */
        function gravarNoEvento(product: StockProduct, aoGravar?: (quantidade: number) => void) {
          if (!modoDoEvento) return;
          const quantidade = getDraftQuantity(product);
          const idDaGravacao = modoDoEvento.idDaEdicao;
          const chave = chaveDaAcaoDoEvento(idDaGravacao, product);
          // O produto que sai da lista depois da ação ("Fora do evento", e "No evento" na recusa por conflito) leva o
          // botão com o foco: ele vai ao cartão ou à linha que fica no lugar e, sem nenhum, à barra do catálogo, nunca ao
          // body (WCAG 2.4.3). No painel do detalhe, quem cuida é o fechar dele, pelo mesmo lugar (lugarDoDetalhe).
          const tocado = document.activeElement;
          if (tocado instanceof HTMLElement && tocado !== document.body && !tocado.closest('[role="dialog"]')) {
            vigiarFocoDeVolta(tocado, lugarDoProdutoQueSai(tocado, lugarNaBarra));
          }
          if (limiteDosItensAtingido(itensDoEvento, product.sku)) {
            const recusa: ErroDaCallable = Object.assign(new Error(FRASE_DO_LIMITE_DE_ITENS), { code: "invalid-argument" });
            void acoesDosProdutos.executar(chave, "evento", () => {
              avisarFalhaDaGravacao(recusa, idDaGravacao);
              return Promise.reject(recusa);
            });
            return;
          }
          // O mesmo número da lista em vigor: nada a gravar.
          const gravar =
            quantidade === (noEvento[product.sku] ?? 0)
              ? () => Promise.resolve()
              : () => gravacao.gravarAgora(itensComProduto(itensDoEvento, product, quantidade));
          void acoesDosProdutos.executar(chave, "evento", () =>
            gravar().then(
              () => {
                if (!naEdicaoAberta(idDaGravacao)) return;
                const agora = rascunhos.current[product.key];
                if (agora !== undefined && agora !== quantidade) return;
                tirarORascunho(product.key);
                aoGravar?.(quantidade);
              },
              (erro: unknown) => {
                if (naEdicaoAberta(idDaGravacao) && ehConflitoDaEdicao(erro as ErroDaCallable)) tirarORascunho(product.key);
                throw erro;
              },
            ),
          );
        }

        /** Põe no pedido a quantidade do contador e devolve quantas peças entraram (0 quando nenhuma). */
        function addDraftToCart(product: StockProduct): number {
          const liveAvailable = liveAvailableForProduct(product, cart);
          const quantity = Math.min(getDraftQuantity(product), liveAvailable);

          if (quantity <= 0) {
            toast({
              title: "Informe a quantidade",
              description: "Use +/− ou digite quantas peças deseja pedir.",
              variant: "destructive",
            });
            return 0;
          }

          setCart((current) => {
            const currentQuantity = current[product.key] ?? 0;
            return {
              ...current,
              [product.key]: Math.min(
                product.available,
                currentQuantity + quantity,
              ),
            };
          });
          // Volta para 1: o próximo "Adicionar" já sai com uma peça.
          setDraftQuantities((current) => {
            const { [product.key]: _added, ...rest } = current;
            return rest;
          });
          return quantity;
        }

        function openDetails(product: StockProduct) {
          focoNaColuna.current = false;
          // Com o foco no controle do cartão ou da linha que abriu o detalhe: o lugar dele, para quando ele sair da lista.
          const abridor = document.activeElement;
          lugarDoDetalhe.current =
            abridor instanceof HTMLElement && abridor.closest('[data-testid="stock-card"], tr')
              ? lugarDoProdutoQueSai(abridor, lugarNaBarra)
              : null;
          setSelectedProductKey(product.key);
          setAdicionadoNoDetalhe(null);
          setCartOpen(false);
          setGaveta(null);
        }

        function closeDetails() {
          setSelectedProductKey(null);
          setAdicionadoNoDetalhe(null);
        }

        function openCart() {
          setCartOpen(true);
          closeDetails();
        }

        /**
         * A gaveta "Itens do evento": abaixo do xl, pelo cabeçalho e pela barra do celular; no xl, na Grade, pela "Tela
         * cheia" da coluna, e na Lista, pelo cabeçalho.
         */
        function abrirAGaveta(daColuna = false) {
          closeDetails();
          setGaveta({ cheia: daColuna, daColuna });
        }

        /**
         * "Ver itens do evento" do detalhe. Na Grade, no xl, a coluna já mostra o painel: o detalhe fecha e o foco vai à
         * busca dela (sem a busca, ao título), como no "Itens do evento" do xl, sem voltar ao cartão que abriu o
         * detalhe. Na Lista e abaixo do xl, o painel abre na gaveta, no lugar do detalhe.
         */
        function verItensDoEventoDoDetalhe() {
          if (colunaAVista()) {
            focoNaColuna.current = true;
            closeDetails();
            return;
          }
          abrirAGaveta();
        }

        /** "Ver os N itens": o diálogo da parte 4 com a lista inteira. */
        function verItensDoEvento() {
          setVendoItensDoEvento(true);
        }

        /**
         * "Ver os N itens" da gaveta: ela fecha antes de o diálogo abrir, e o foco vai ao "Itens do evento" do
         * cabeçalho, a quem o diálogo o devolve ao fechar (da coluna e da faixa, o botão tocado fica na tela).
         */
        function verItensDoEventoDaGaveta() {
          flushSync(() => setGaveta(null));
          botaoDoCabecalhoAVista()?.focus();
          setVendoItensDoEvento(true);
        }

        // O painel grava pela gravação dos itens, sempre a lista inteira montada sobre a lista em vigor: o contador
        // junta as mudanças de um segundo; o X grava na hora (a recusa já saiu no toast).
        function mudarNoPainel(item: { sku_code: string }, quantidade: number) {
          gravacao.gravarDepois(comQuantidade(itensDoEvento, item.sku_code, quantidade));
        }

        function tirarDoPainel(item: { sku_code: string }) {
          void gravacao.gravarAgora(comQuantidade(itensDoEvento, item.sku_code, 0)).catch(() => undefined);
        }

        function addSingleToCart(product: StockProduct) {
          updateDraftQuantity(product, 1);
          const liveAvailable = liveAvailableForProduct(product, cart);
          if (liveAvailable <= 0) return;
          setCart((current) => ({
            ...current,
            [product.key]: Math.min(
              product.available,
              (current[product.key] ?? 0) + 1,
            ),
          }));
          setSelectedProductKey(null);
        }

        function setCartQuantity(product: StockProduct, quantity: number) {
          setCart((current) => {
            const nextQuantity = Math.min(
              product.available,
              Math.max(0, Math.floor(quantity || 0)),
            );
            if (nextQuantity <= 0) {
              const { [product.key]: _removed, ...rest } = current;
              return rest;
            }
            return { ...current, [product.key]: nextQuantity };
          });
        }

        function removeFromCart(product: StockProduct) {
          setCart((current) => {
            const { [product.key]: _removed, ...rest } = current;
            return rest;
          });
        }

        // A mesma mutação e a mesma chave de idempotência de sempre (reposicoesNaVisita); a espera é por produto.
        // A releitura depois do sucesso é uma só, a do `useAcaoNaLinha`: o "Avisado" fica até ela chegar.
        function requestReplenishment(product: StockProduct) {
          void acoesDosProdutos.executar(product.key, "restock", () => productActionMutation.mutateAsync({ action: "restock", product }), {
            releitura: () => invalidateClientData(queryClient),
          });
        }

        function requestArchive(product: StockProduct) {
          const action = product.archived ? "restore" : "archive";
          // O produto que sai da vitrine leva o botão com o foco: ele vai ao vizinho, nunca ao body (WCAG 2.4.3).
          // No painel do detalhe, quem cuida é o painel, que devolve o foco a quem o abriu.
          const tocado = document.activeElement;
          if (tocado instanceof HTMLElement && tocado !== document.body && !tocado.closest('[role="dialog"]')) {
            vigiarFocoDeVolta(tocado);
          }
          void acoesDosProdutos.executar(product.key, "archive", () => productActionMutation.mutateAsync({ action, product }), {
            releitura: () => invalidateClientData(queryClient),
          });
        }

        function submitCart(fields: OrderCartFields) {
          if (queryClient.isMutating({ mutationKey: chaveDoEnvio })) return;
          if (overview.inventory?.outbound_blocked === true) {
            toast({
              title: "Inventário inicial em andamento",
              description: "A abertura do estoque ainda não terminou.",
              variant: "destructive",
            });
            return;
          }
          if (cartLines.length === 0) {
            toast({
              title: "Nenhum item selecionado",
              description: "Selecione ao menos um item para montar o pedido.",
              variant: "destructive",
            });
            return;
          }

          const prazo = problemaDoPrazoDoPedido(fields.dueAt, new Date());
          if (prazo) {
            toast({ title: "Confira o prazo do pedido", description: prazo, variant: "destructive" });
            return;
          }

          if (!fields.destination.trim()) {
            toast({
              title: "Informe onde entregar",
              description:
                "Informe o local que deve receber o pedido.",
              variant: "destructive",
            });
            return;
          }

          const postal = fields.destinationPostalCode?.trim();
          if (postal && !/^\d{5}-?\d{3}$/.test(postal)) {
            toast({ title: "Confira o CEP", description: "Informe os oito dígitos do CEP.", variant: "destructive" });
            document.getElementById("cart-postal")?.focus();
            return;
          }
          const requestItems = buildCartRequestItems(cartLines);
          if (requestItems.length === 0) {
            toast({
              title: "Estoque indisponível",
              description: "Revise os itens selecionados e tente novamente.",
              variant: "destructive",
            });
            return;
          }
          const tamanho = problemaDoTamanhoDoPedido(requestItems.length);
          if (tamanho) {
            toast({ title: "Pedido grande demais", description: tamanho, variant: "destructive" });
            return;
          }

          // O pedido que saiu de um cartão do Agent Dute vai ligado a ele: o
          // servidor o cria uma vez só por mensagem e marca o cartão enviado.
          const guardado = cartKey ? readStoredCart(browserCartStorage(), cartKey) : null;
          const mensagemDoAgente = guardado?.mensagemDoAgente;
          const original: CreateClientRequestPayload = {
            ...(mensagemDoAgente ? { agent_message_id: mensagemDoAgente } : {}),
            type: "retirada",
            priority: "normal",
            // Sem nome, o Início mostra "Pedido de dd/mm".
            title: fields.orderName.trim() || undefined,
            description: [
              `Pedido montado no estoque para ${fields.destination.trim()}`,
              fields.notes.trim(),
            ]
              .filter(Boolean)
              .join(" | "),
            destination: fields.destination.trim(),
            due_at: prazoDoPedidoEmIso(fields.dueAt),
            items: requestItems,
          };
          // A nova tentativa do mesmo pedido, depois da resposta perdida ou de
          // recarregar a tela, repete a chave do envio: o servidor devolve o
          // pedido que já gravou em vez de criar outro e reservar de novo.
          const anterior = guardado?.envio ?? envioDaVisita.current;
          // Reenvios feitos antes de existir a finalidade ou o estoque preservam o pedido original.
          const comEstoque = { ...original, stock_id: stock.id };
          const purpose = fields.orderPurpose ?? (stock.id === "store" ? "store_replenishment" : "other_delivery");
          const antigoComFinalidade: CreateClientRequestPayload = { ...comEstoque, order_purpose: "store_replenishment" };
          let pedido: CreateClientRequestPayload = {
            ...comEstoque, order_purpose: purpose,
            ...(fields.destinationState ? { destination_state: fields.destinationState } : {}),
            ...(postal ? { destination_postal_code: postal.replace("-", "") } : {}),
          };
          if (anterior && usesLegacyOrderFields(fields)) {
            for (const legacy of [antigoComFinalidade, comEstoque, ...(stock.id === "store" ? [original] : [])]) {
              if (anterior.conteudo === JSON.stringify(legacy)) { pedido = legacy; break; }
            }
          }
          const envio = envioDoPedido(
            anterior,
            JSON.stringify(pedido),
            () => crypto.randomUUID(),
          );
          envioDaVisita.current = envio;
          if (cartKey) patchStoredCart(browserCartStorage(), cartKey, { envio });
          linhasEmEnvio.current = cartLines;
          requestMutation.mutate({
            pedido: { ...pedido, idempotency_key: envio.chave },
            enviado: {
              ...fields, envio, mensagemDoAgente,
              cart: Object.fromEntries(cartLines.map(({ product, quantity }) => [product.key, quantity])),
            },
          });
        }

        // A coluna "Itens do evento" fica ao lado do catálogo no xl só na Grade: a tabela da Lista precisa da largura
        // inteira (com a coluna, a célula "Evento" ficava fora da tela até rolar a tabela de lado), e o painel abre na
        // gaveta em toda largura.
        const comColuna = edicaoAberta !== null && viewMode === "cards";
        // O "Itens do evento" do cabeçalho, no lugar do "Ver pedido": na Grade, no xl, a coluna está à vista e o botão
        // leva o foco a ela; na Lista e abaixo do xl, ele abre a gaveta (o celular tem a barra fixa).
        const itensNoRotulo = `${formatNumber(itensDoEvento.length)} ${itensDoEvento.length === 1 ? "item" : "itens"}`;
        const conteudoDoBotaoDoEvento = (
          <>
            <CalendarDays aria-hidden="true" />
            Itens do evento
            {/* O número no branco do botão, direto no primário (4,5:1 ou mais nos dois temas; o véu claro de 20% o
                deixava abaixo, com 4,0 e 3,5:1): a borda clara marca a pílula. */}
            <span
              aria-hidden="true"
              className="flex h-5 min-w-5 items-center justify-center rounded-full border border-primary-foreground/70 px-1.5 text-xs font-semibold tabular-nums"
            >
              {formatNumber(itensDoEvento.length)}
            </span>
          </>
        );
        const botoesDoEvento = modoEvento ? (
          <>
            {comColuna ? (
              <Button
                ref={botaoDaColuna}
                type="button"
                className="hidden h-10 shrink-0 gap-2 rounded-lg px-3 font-semibold xl:inline-flex"
                aria-label={`Abrir os itens do evento, ${itensNoRotulo}`}
                onClick={irParaAColuna}
              >
                {conteudoDoBotaoDoEvento}
              </Button>
            ) : null}
            <Button
              ref={botaoDaGaveta}
              type="button"
              className={cn("hidden h-10 shrink-0 gap-2 rounded-lg px-3 font-semibold md:inline-flex", comColuna && "xl:hidden")}
              aria-expanded={gaveta !== null}
              aria-label={`Abrir os itens do evento, ${itensNoRotulo}`}
              onClick={() => abrirAGaveta()}
            >
              {conteudoDoBotaoDoEvento}
            </Button>
          </>
        ) : null;
        const estadoDoVoltar = modoDoEvento && voltandoAoEvento.has(modoDoEvento.idDaEdicao) ? "andamento" : "repouso";

        // A barra e o catálogo: sozinhos fora do modo; montando o evento, ao lado da coluna "Itens do evento".
        const catalogo = (
          <>
            {products.length > 0 ? (
              <MarketplaceToolbar
                searchTerm={searchTerm}
                stockFilter={stockFilter}
                categoryFilters={categoryFilters}
                filterResetKey={filterResetKey}
                categories={categories}
                sortMode={sortMode}
                viewMode={viewMode}
                groupVariants={groupVariants}
                onGroupVariantsChange={setGroupVariants}
                resultCount={resultadoDoFiltro.length}
                filterCounts={filterCounts}
                activeFilterCount={activeFilters.length}
                hasActiveFilters={hasActiveFilters}
                modoEvento={modoEvento}
                refDaBusca={buscaDaBarra}
                refDoSaldo={saldoDaBarra}
                onSearchChange={updateSearch}
                onStockFilterChange={updateStockFilter}
                onCategoryFiltersChange={updateCategoryFilters}
                onSortModeChange={updateSortMode}
                onViewModeChange={setViewMode}
                onClearFilters={clearCatalogFilters}
              />
            ) : null}

            <section className="min-h-0 flex-1 overflow-x-hidden">
              <div className="min-w-0 space-y-4 overflow-x-hidden">
                {products.length > 0 ? (
                  <ActiveFilterChips filters={activeFilters} onRemove={removeCatalogFilter} />
                ) : null}
                {products.length > 0 ? (
                  filteredProducts.length > 0 ? (
                    viewMode === "lista" ? (
                      <StockList
                        products={visibleProducts}
                        cart={cartDaTela}
                        draftQuantities={draftQuantities}
                        evento={modoDoEvento}
                        onDraftQuantityChange={updateDraftQuantity}
                        onAdd={modoEvento ? (product) => gravarNoEvento(product) : addDraftToCart}
                        onDetails={openDetails}
                        onReplenish={requestReplenishment}
                        onArchive={requestArchive}
                      />
                    ) : (
                      <FamilyGrid
                        families={visibleFamilies}
                        cart={cartDaTela}
                        draftQuantities={draftQuantities}
                        evento={modoDoEvento}
                        onDraftQuantityChange={updateDraftQuantity}
                        onAdd={modoEvento ? (product) => gravarNoEvento(product) : addDraftToCart}
                        onDetails={openDetails}
                        onReplenish={requestReplenishment}
                        onArchive={requestArchive}
                      />
                    )
                  ) : (
                    <EmptyModuleState
                      title="Nenhum produto encontrado"
                      description="Ajuste a busca ou os filtros de estoque e tipo de produto."
                      icon={Search}
                    />
                  )
                ) : (
                  <EmptyStockState
                    opening={overview.inventory?.outbound_blocked === true}
                    stockName={stock.name}
                    onNotifyDelivery={() => navigate("/portal/recebimentos")}
                  />
                )}
                {sortedProducts.length > 0 ? (
                  <CatalogProgress
                    displayedCount={
                      viewMode === "cards" ? visibleFamilies.length : visibleProducts.length
                    }
                    totalCount={viewMode === "cards" ? families.length : sortedProducts.length}
                    canLoadMore={hasMoreProducts}
                    onLoadMore={() =>
                      setVisibleProductLimit(
                        (current) => current + STOCK_PAGE_SIZE,
                      )
                    }
                  />
                ) : null}
              </div>
            </section>
          </>
        );

        const verPedido = products.length > 0 ? (
          <Button
            ref={botaoDoPedido}
            type="button"
            variant="outline"
            className={cn(
              "hidden h-10 shrink-0 gap-2 rounded-lg px-3 font-medium md:inline-flex",
              cartQuantity > 0 && "border-primary/20 bg-info-soft text-primary-texto hover:bg-primary/10 active:bg-primary/15 dark:text-info-soft-foreground",
            )}
            aria-expanded={cartOpen}
            aria-label={`Abrir pedido com ${formatNumber(cartQuantity)} ${cartQuantity === 1 ? "peça" : "peças"}`}
            title={cartQuantity > 0 ? `${formatNumber(cartQuantity)} ${cartQuantity === 1 ? "peça" : "peças"} no carrinho` : "Pedido vazio"}
            onClick={() => {
              setCartOpen((current) => !current);
              closeDetails();
            }}
          >
            <ShoppingCart aria-hidden="true" />
            Ver pedido
            <span aria-hidden="true" className={cn("border-l border-border pl-2", cartQuantity > 0 && "border-primary/15")}>
              <span className={cn(
                "flex h-5 min-w-5 items-center justify-center rounded-full bg-muted px-1 text-xs font-semibold tabular-nums",
                cartQuantity > 0 && "bg-primary text-primary-foreground dark:bg-primary-hover",
              )}>
                {formatNumber(cartQuantity)}
              </span>
            </span>
          </Button>
        ) : undefined;

        // Celular: o pedido sempre à vista, sem subir até a barra; montando o evento, os itens do evento. O "Pedido ·" e o
        // "Evento ·" são o mesmo botão: na troca, o foco fica nele.
        const barraDoCelular = modoEvento ? (
          itensDoEvento.length > 0 && !gaveta ? (
            <button
              type="button"
              onClick={() => abrirAGaveta()}
              className="fixed inset-x-4 z-40 flex min-h-11 touch-manipulation items-center justify-between rounded-2xl bg-foreground px-4 py-3 text-sm font-semibold text-background shadow-lg active:brightness-90 md:hidden bottom-[calc(var(--altura-da-barra-de-baixo)+env(safe-area-inset-bottom)+0.5rem)]"
            >
              <span>{`Evento · ${resumoDosItens(itensDoEvento)}`}</span>
              <span>Ver ›</span>
            </button>
          ) : null
        ) : cartQuantity > 0 && !cartOpen ? (
          <button
            type="button"
            onClick={openCart}
            className="fixed inset-x-4 z-40 flex min-h-11 touch-manipulation items-center justify-between rounded-2xl bg-foreground px-4 py-3 text-sm font-semibold text-background shadow-lg active:brightness-90 md:hidden bottom-[calc(var(--altura-da-barra-de-baixo)+env(safe-area-inset-bottom)+0.5rem)]"
          >
            <span>
              Pedido · {formatNumber(cartLines.length)} {cartLines.length === 1 ? "item" : "itens"} · {formatNumber(cartQuantity)}{" "}
              {cartQuantity === 1 ? "peça" : "peças"}
            </span>
            <span>Ver ›</span>
          </button>
        ) : null;

        const produtosDoPeriodo = RESERVA_POR_PERIODO && modoDoEvento ? [
          ...(viewMode === "cards" ? visibleFamilies.flatMap((familia) => familia.variants.map(({ item }) => item)) : visibleProducts),
          ...(selectedFamily?.variants.map(({ item }) => item) ?? (selectedProduct ? [selectedProduct] : [])),
        ].map((produto) => ({ sku_code: produto.sku, quantity: getDraftQuantity(produto) })) : [];
        return (
          <DisponibilidadeNoPeriodo consulta={edicaoAberta && RESERVA_POR_PERIODO ? consultaDoRascunho(
            edicaoAberta.cronograma.map((momento) => ({ tipo: momento.tipo, ...momento.previsto })),
            produtosDoPeriodo, edicaoAberta.customer_code,
          ) : undefined}>
          <ClientModuleShell
            overview={overview}
            title={managed ? `Estoque · ${stock.name}` : "Estoque"}
            titleAction={!modoEvento && user?.uid && user.publicMetadata?.role === "cliente" &&
              overview.customer?.code === user.publicMetadata.customer_code && permiteConexaoDaLoja(overview.customer?.code, stock) && (
                <ConexoesDaLoja key={JSON.stringify([user.uid, stock.id, accessKey])}
                  uid={user.uid} customer={overview.customer!.code!} stockId={stock.id} accessKey={accessKey || ""}
                  products={products.filter((p) => !p.archived).map((p) => ({ sku: p.sku, label: productTitleWithSize(p) + " · " + p.clientCode }))}
                  notice={connectionNotice} />
              )}
            description={products.length ? overviewLine(summary, !modoEvento) : undefined}
            icon={Box}
            headerAction={
              botoesDoEvento ? (
                // O modo que fecha com o foco num dos "Itens do evento" o leva ao "Ver pedido" que entra no lugar deles.
                <SaiDoModoComOFoco key="evento" focoAoSair={() => (estaAVista(botaoDoPedido.current) ? botaoDoPedido.current : null)}>
                  {botoesDoEvento}
                </SaiDoModoComOFoco>
              ) : verPedido && EVENTOS_LIBERADO ? (
                // O modo que abre com o foco no "Ver pedido" o leva ao "Itens do evento" à vista. Sem a liberação, o botão
                // de sempre, sem o invólucro.
                <SaiDoModoComOFoco key="pedido" focoAoSair={botaoDoCabecalhoAVista}>
                  {verPedido}
                </SaiDoModoComOFoco>
              ) : (
                verPedido
              )
            }
          >
            {edicaoAberta ? (
              // A faixa que sai com o foco (o modo que fecha) o leva ao "Tentar de novo" da falha que entra no lugar dela
              // e, sem a falha (a troca de edição, com a leitura no meio), à busca da barra.
              <SaiDoModoComOFoco focoAoSair={(lugar) => falhaNoLugar(lugar) ?? buscaDaBarra.current}>
                <FaixaDoEvento
                  edicao={edicaoAberta}
                  itens={itensDoEvento}
                  estadoDoVoltar={estadoDoVoltar}
                  onVerTodos={verItensDoEvento}
                  onVoltar={voltarAoEvento}
                />
              </SaiDoModoComOFoco>
            ) : lendoAEdicao ? (
              // O ?evento= espera a edição: aos 300 ms, a caixa e o rótulo; o catálogo segue sem o modo.
              <CarregandoNaRegiao rotulo="Abrindo o evento…" continuaARota onTentar={leituraDaEdicao.tentar} />
            ) : falhouAEdicao ? (
              <FalhaAoVivo
                leitura={leituraDaEdicao}
                mensagem="Não foi possível carregar a edição."
                className="rounded-lg border border-destructive-soft-border bg-destructive-soft px-5 py-3"
              />
            ) : null}
            {draftLoader}
            {comInvolucro ? (
              // Desde o ?evento= de uma edição, a mesma árvore antes e depois de o modo abrir ou fechar (a edição que
              // chega depois do catálogo, a leitura que falha, a edição sem documento que volta ao Estoque com o
              // replace) e da troca entre a Grade e a Lista: a busca, os cartões e o tamanho escolhido não nascem de
              // novo, e o foco não cai no body. A prancha: no modo, na Grade, o catálogo e, ao lado dele no xl, a coluna
              // "Itens do evento", presa no topo, sem o X; na Lista e abaixo do xl, o mesmo painel abre na gaveta.
              <div
                className={cn(
                  "flex min-w-0 flex-col gap-5",
                  comColuna && "xl:grid xl:grid-cols-[minmax(0,1fr)_380px] xl:items-start xl:gap-4",
                )}
              >
                <div className="flex min-w-0 flex-col gap-5">{catalogo}</div>
                {edicaoAberta && comColuna ? (
                  <ColunaDoEvento refDaColuna={coluna} focoAoSair={() => buscaDaBarra.current}>
                    <PainelDoEvento
                      edicao={edicaoAberta}
                      itens={itensDoEvento}
                      produtos={products}
                      expanded={false}
                      onToggleExpanded={() => abrirAGaveta(true)}
                      onQuantidade={mudarNoPainel}
                      onTirar={tirarDoPainel}
                      onVerTodos={verItensDoEvento}
                      onVoltar={voltarAoEvento}
                      estadoDoVoltar={estadoDoVoltar}
                      refDaBusca={buscaDaColuna}
                      className="h-auto max-h-[calc(100dvh-9rem)] border border-border"
                    />
                  </ColunaDoEvento>
                ) : null}
              </div>
            ) : (
              // Sem o ?evento= de uma edição nesta visita (e sempre, sem a liberação dos Eventos), a barra e o catálogo
              // direto no conteúdo, como sempre.
              catalogo
            )}

            {cartOpen ? (
              <SideDrawer
                title="Seu pedido"
                onClose={() => setCartOpen(false)}
                wide={cartExpanded}
                ocupado={envioAtivo}
                // O pedido enviado esvazia o pedido, e o "Pedido ·" do celular sai da tela: o foco vai ao título.
                focoAoFechar={() => document.querySelector<HTMLElement>("main h1")}
              >
                <CartPanel
                  stockId={stock.id}
                  stockName={managed ? stock.name : undefined}
                  cartKey={cartKey}
                  seed={cartSeed}
                  expanded={cartExpanded}
                  onToggleExpanded={() => setCartExpanded((current) => !current)}
                  lines={cartLines}
                  isSubmitting={envioAtivo}
                  submitError={requestMutation.error?.message}
                  outboundBlocked={overview.inventory?.outbound_blocked === true}
                  // Com os Eventos liberados, o pedido não vira evento: a edição se monta no Estoque, pelo ?evento=.
                  onClose={() => setCartOpen(false)}
                  onIncrement={(product) => addSingleToCart(product)}
                  onDecrement={(product) =>
                    setCartQuantity(product, (cart[product.key] ?? 0) - 1)
                  }
                  onQuantityChange={setCartQuantity}
                  onRemove={removeFromCart}
                  onSubmit={submitCart}
                />
              </SideDrawer>
            ) : gaveta && edicaoAberta ? (
              <SideDrawer
                title="Itens do evento"
                onClose={() => setGaveta(null)}
                wide={gaveta.cheia}
                // A gravação a caminho segura a gaveta: o X, o Esc e o clique fora não fecham (parte 13a).
                ocupado={gravacao.pendente}
                // Aberta pela barra do celular, que sai com a gaveta: o foco vai ao botão do cabeçalho à vista, ou ao título.
                focoAoFechar={() => botaoDoCabecalhoAVista() ?? document.querySelector<HTMLElement>("main h1")}
              >
                <PainelDoEvento
                  edicao={edicaoAberta}
                  itens={itensDoEvento}
                  produtos={products}
                  expanded={gaveta.cheia}
                  onToggleExpanded={() => setGaveta((atual) => (atual ? { ...atual, cheia: !atual.cheia } : atual))}
                  onClose={() => setGaveta(null)}
                  recolherFecha={gaveta.daColuna}
                  onQuantidade={mudarNoPainel}
                  onTirar={tirarDoPainel}
                  onVerTodos={verItensDoEventoDaGaveta}
                  onVoltar={voltarAoEvento}
                  // O "Voltar ao evento" tem o próprio estado, como na faixa e na coluna: tocado durante a gravação do
                  // painel, espera a fila e navega (item 9). A gaveta que a gravação segura diz por quê na linha
                  // "Gravando no evento…" do rodapé, com os avisos dos 10 s e dos 70 s (o diálogo em ação, parte 13a),
                  // até o toque no botão, que daí diz a espera no lugar da linha.
                  estadoDoVoltar={estadoDoVoltar}
                  gravando={gravacao.pendente}
                />
              </SideDrawer>
            ) : selectedProduct ? (
              <SideDrawer
                title={tituloDaFamilia(selectedProduct, selectedFamily?.variants)}
                onClose={closeDetails}
                bottomSheetOnMobile
                // No modo, o detalhe grava no evento: a gravação dele, nesta edição, o segura, como a gaveta
                // (parte 13a).
                ocupado={
                  modoDoEvento !== undefined &&
                  acoesDosProdutos.estado(chaveDaAcaoDoEvento(modoDoEvento.idDaEdicao, selectedProduct), "evento") ===
                    "andamento"
                }
                // No modo, o produto que o detalhe pôs no evento sai de "Fora do evento", às vezes com o detalhe aberto: o
                // foco que volta ao cartão que saiu vai ao cartão ou à linha que ficou no lugar e, sem nenhum, à barra
                // do catálogo; o mesmo lugar segue na vigia da volta, quando o cartão sai logo depois de o detalhe
                // fechar. Fora do modo, os vizinhos lidos na abertura, como sempre.
                focoAoFechar={modoEvento ? () => lugarDoDetalhe.current?.() : undefined}
                // O "Ver itens do evento" com a coluna à vista (no xl) leva o foco a ela, sem a volta ao cartão.
                onCloseAutoFocus={(evento) => {
                  if (!focoNaColuna.current) return;
                  focoNaColuna.current = false;
                  evento.preventDefault();
                  irParaAColuna();
                }}
              >
                <ProductDetailWithDates
                  product={selectedProduct}
                  family={selectedFamily}
                  cart={cartDaTela}
                  evento={modoDoEvento}
                  draftQuantity={getDraftQuantity(selectedProduct)}
                  // A confirmação só no destino dela: a do pedido fora do modo, a do evento no modo da mesma edição.
                  adicionado={
                    adicionadoNoDetalhe?.key === selectedProduct.key &&
                    adicionadoNoDetalhe.destino === (edicaoAberta?.id ?? null)
                      ? adicionadoNoDetalhe.quantidade
                      : null
                  }
                  onClose={closeDetails}
                  onDraftQuantityChange={(quantity) => {
                    updateDraftQuantity(selectedProduct, quantity);
                    setAdicionadoNoDetalhe(null);
                  }}
                  onAdd={() => {
                    if (edicaoAberta) {
                      // A confirmação só entra quando a gravação dá certo, na edição do toque.
                      const { key } = selectedProduct;
                      const destino = edicaoAberta.id;
                      setAdicionadoNoDetalhe(null);
                      gravarNoEvento(selectedProduct, (quantidade) => setAdicionadoNoDetalhe({ key, quantidade, destino }));
                      return;
                    }
                    const quantidade = addDraftToCart(selectedProduct);
                    setAdicionadoNoDetalhe(
                      quantidade > 0 ? { key: selectedProduct.key, quantidade, destino: null } : null,
                    );
                  }}
                  onSelectVariant={(product) => {
                    setSelectedProductKey(product.key);
                    setAdicionadoNoDetalhe(null);
                  }}
                  // No modo, "Ver itens do evento": no xl, na Grade, a coluna; na Lista e abaixo do xl, o painel abre no
                  // lugar do detalhe, como o pedido no "Ver pedido".
                  onOpenCart={modoEvento ? verItensDoEventoDoDetalhe : openCart}
                  onReplenish={() => requestReplenishment(selectedProduct)}
                  onArchive={() => requestArchive(selectedProduct)}
                />
              </SideDrawer>
            ) : null}

            {vendoItensDoEvento && edicaoAberta ? (
              <ItensDoEventoDialogo
                // A lista em vigor (a que espera ou está a caminho) sobre a edição lida, como no formulário da parte 4.
                edicao={{ ...edicaoAberta, itens: itensDoEvento as EdicaoView["itens"] }}
                produtos={products}
                // O diálogo não espera a gravação; a recusa já sai no toast.
                onMudar={(itens) => void gravacao.gravarAgora(itens).catch(() => undefined)}
                onFechar={() => setVendoItensDoEvento(false)}
                // A pessoa já está no Estoque: "Escolher mais" só fecha.
                onEscolherMais={() => setVendoItensDoEvento(false)}
              />
            ) : null}

            {barraDoCelular ? <div aria-hidden="true" className="h-24 shrink-0 md:hidden" /> : null}
            {EVENTOS_LIBERADO ? (
              // A barra que sai com o foco sem outra no lugar (o modo que fecha com o pedido vazio, ou que abre sem itens
              // no evento) leva o foco ao título da página. O invólucro fica enquanto há o que mostrar nela, também com
              // ela atrás do painel que abriu (a gaveta, o pedido): o foco é do painel. Sem a liberação, a barra de sempre.
              (modoEvento ? itensDoEvento.length > 0 : cartQuantity > 0) ? (
                <SaiDoModoComOFoco focoAoSair={() => lugarPadraoDoFoco()}>{barraDoCelular}</SaiDoModoComOFoco>
              ) : null
            ) : (
              barraDoCelular
            )}
          </ClientModuleShell>
          </DisponibilidadeNoPeriodo>
        );
      }}
    </ClientDataBoundary>
    </AcoesDosProdutos.Provider>
  );
}

/**
 * O pedaço do modo do evento que sai da tela com o foco dentro dele (a coluna "Itens do evento", a faixa, os botões do
 * cabeçalho, a barra do celular, com o modo que fecha ou abre): o foco vai ao `focoAoSair`, lido depois da saída, com o
 * lugar de onde o pedaço saiu (o pai dele, lido antes), e, sem ele, ao título da página; nunca ao body (WCAG 2.4.3). O
 * foco que não estava nele fica onde está. A limpeza do useLayoutEffect roda antes de o pedaço sair do DOM, com o foco
 * ainda dentro dele.
 */
function useFocoQueSaiDoModo(
  raiz: RefObject<HTMLElement | null>,
  focoAoSair: (lugar: HTMLElement | null) => HTMLElement | null | undefined,
) {
  const destino = useRef(focoAoSair);
  destino.current = focoAoSair;
  useLayoutEffect(() => {
    const elemento = raiz.current;
    return () => {
      if (!elemento) return;
      const lugar = elemento.parentElement;
      segurarOFocoQueSai(elemento, () => destino.current(lugar));
    };
  }, [raiz]);
}

/** O `useFocoQueSaiDoModo` em volta de um pedaço do modo, sem mudar o desenho (`display: contents`). */
function SaiDoModoComOFoco({
  focoAoSair,
  children,
}: {
  focoAoSair: (lugar: HTMLElement | null) => HTMLElement | null | undefined;
  children: ReactNode;
}) {
  const raiz = useRef<HTMLDivElement>(null);
  useFocoQueSaiDoModo(raiz, focoAoSair);
  return (
    <div ref={raiz} className="contents">
      {children}
    </div>
  );
}

/** O "Tentar de novo" da falha que entra no lugar de quem saiu (o do useFocoAoSair de components/ui/erro-na-leitura.tsx). */
const FALHA_NO_LUGAR = ":scope > [data-falha-na-leitura] button, :scope > [data-falha-na-secao] button";

function falhaNoLugar(lugar: HTMLElement | null): HTMLElement | null {
  return lugar?.isConnected ? lugar.querySelector<HTMLElement>(FALHA_NO_LUGAR) : null;
}

/**
 * O invólucro da coluna "Itens do evento", ao lado do catálogo no xl (abaixo dele, escondido: o painel abre na
 * gaveta). A coluna sai da tela com o modo (a leitura que falha, a edição apagada ou enviada noutra aba) e com a troca
 * para a Lista: o foco que estava nela (a busca, o contador, o X de uma linha) vai ao `focoAoSair`, a busca da barra
 * do catálogo, e, sem ela, ao título da página; nunca ao body (WCAG 2.4.3). O foco que não estava nela fica onde está.
 */
function ColunaDoEvento({
  refDaColuna,
  focoAoSair,
  children,
}: {
  refDaColuna: RefObject<HTMLDivElement | null>;
  focoAoSair: () => HTMLElement | null;
  children: ReactNode;
}) {
  useFocoQueSaiDoModo(refDaColuna, focoAoSair);
  return (
    <div ref={refDaColuna} className="sticky top-0 hidden xl:block">
      {children}
    </div>
  );
}

export function EmptyStockState({
  opening,
  stockName,
  onNotifyDelivery,
}: {
  opening: boolean;
  stockName: string;
  onNotifyDelivery: () => void;
}) {
  return (
    <div className="flex min-h-[360px] flex-col items-center justify-center rounded-lg border border-dashed border-border bg-card px-6 py-12 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-lg border border-border bg-card text-primary-texto">
        <Package className="h-6 w-6" aria-hidden="true" />
      </span>
      <h2 className="mt-5 text-lg font-semibold text-foreground">
        {opening ? "Inventário inicial em andamento" : `O estoque ${stockName} ainda está vazio`}
      </h2>
      <p className="mt-2 max-w-xl text-sm leading-6 text-muted-foreground">
        {opening
          ? "A Dutelog está contando e cadastrando os produtos. Os saldos aparecerão aqui somente depois da conferência física."
          : "Os itens aparecerão aqui conforme a Dutelog confirmar os recebimentos deste estoque."}
      </p>
      <Button
        type="button"
        variant="secondary"
        className="mt-6 rounded-2xl"
        onClick={onNotifyDelivery}
      >
        <PackagePlus className="h-4 w-4" />
        Avisar uma entrega
      </Button>
    </div>
  );
}

type CatalogFilterKey = "situacao" | "cadastro" | `tipo:${string}`;
type CatalogFilter = { key: CatalogFilterKey; label: string };
type StockTypeOption = { value: string; label: string; count: number };

/** Ordenação e formato não restringem o catálogo e não contam como filtros. */
export function activeCatalogFilters({
  stockFilter,
  categoryFilters,
  categories,
}: {
  stockFilter: StockFilter;
  categoryFilters: string[];
  categories: Array<{ value: string; label: string }>;
}): CatalogFilter[] {
  const active: CatalogFilter[] = [];
  if (stockFilter !== "todos") {
    const option = stockFilterOptions.find((item) => item.value === stockFilter);
    active.push({ key: stockFilter === "arquivados" ? "cadastro" : "situacao", label: option?.label ?? stockFilter });
  }
  for (const value of categoryFilters) {
    const category = categories.find((item) => item.value === value);
    active.push({ key: `tipo:${value}`, label: category?.label ?? value });
  }
  return active;
}

export function MarketplaceToolbar({
  searchTerm,
  stockFilter,
  categoryFilters,
  categories,
  filterResetKey,
  sortMode,
  viewMode,
  groupVariants,
  onGroupVariantsChange,
  resultCount,
  filterCounts,
  activeFilterCount,
  hasActiveFilters,
  modoEvento = false,
  refDaBusca,
  refDoSaldo,
  onSearchChange,
  onStockFilterChange,
  onCategoryFiltersChange,
  onSortModeChange,
  onViewModeChange,
  onClearFilters,
}: {
  searchTerm: string;
  stockFilter: StockFilter;
  categoryFilters: string[];
  categories: StockTypeOption[];
  filterResetKey?: number;
  sortMode: StockSort;
  viewMode: StockViewMode;
  groupVariants: boolean;
  onGroupVariantsChange: (value: boolean) => void;
  resultCount: number;
  filterCounts: Record<StockFilter, number>;
  activeFilterCount: number;
  hasActiveFilters: boolean;
  /** O Estoque montando o evento: o saldo oferece No evento e Fora do evento no lugar de Abaixo do mínimo e Sem saldo. */
  modoEvento?: boolean;
  /** O campo da busca, à vista em toda largura: o lugar do foco que a tela devolve (a coluna "Itens do evento" que sai). */
  refDaBusca?: Ref<HTMLInputElement>;
  /** O "Filtrar por saldo" da barra, do md para cima: o lugar do foco quando o último produto sai da lista. */
  refDoSaldo?: Ref<HTMLSelectElement>;
  onSearchChange: (value: string) => void;
  onStockFilterChange: (value: StockFilter) => void;
  onCategoryFiltersChange: (values: string[]) => void;
  onSortModeChange: (value: StockSort) => void;
  onViewModeChange: (value: StockViewMode) => void;
  onClearFilters: () => void;
}) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const panelTitleId = useId();
  // Ao passar para o celular, o popover cede lugar ao painel inferior.
  useEffect(() => {
    const media = window.matchMedia?.("(min-width: 768px)");
    const onResize = () => { if (!media?.matches) setFiltersOpen(false); };
    media?.addEventListener("change", onResize);
    return () => media?.removeEventListener("change", onResize);
  }, []);
  const refinements = {
    stockFilter, filterCounts, categoryFilters, categories, filterResetKey, modoEvento,
    onStockFilterChange, onCategoryFiltersChange,
  };
  const resultSuffix = stockFilter === "disponiveis" ? "com saldo"
    : stockFilter === "zerado" ? "sem saldo"
      : stockFilter === "baixo" ? "abaixo do mínimo"
        : stockFilter === "arquivados" ? (resultCount === 1 ? "arquivado" : "arquivados")
          : stockFilter === "no_evento" ? "no evento"
            : stockFilter === "fora_do_evento" ? "fora do evento"
              : (resultCount === 1 ? "encontrado" : "encontrados");
  const textoDoResultado = `${formatNumber(resultCount)} ${resultCount === 1 ? "item" : "itens"} ${resultSuffix}`;
  // O resultado da busca e dos filtros, dito pelo Anunciador quando a pessoa muda a busca ou um filtro; a
  // releitura do estoque, que também muda a contagem, não fala (momento 7). Antes, uma região viva solta.
  const anunciar = useAnuncio();
  const consulta = `${searchTerm}|${stockFilter}|${categoryFilters.join(",")}`;
  const ultimaConsulta = useRef(consulta);
  useEffect(() => {
    if (ultimaConsulta.current === consulta) return undefined;
    ultimaConsulta.current = consulta;
    return anunciar(textoDoResultado);
    // Só a consulta da pessoa fala; a contagem que muda sozinha, não.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [consulta, anunciar]);

  return (
    <>
      <section
        data-testid="stock-toolbar"
        aria-label="Buscar e filtrar estoque"
        className="sticky top-0 z-20 shrink-0 border-b border-border bg-background py-2 md:rounded-lg md:border md:bg-card md:p-4"
      >
        <div className="flex min-w-0 items-center gap-3">
          <div className="relative min-w-0 flex-1">
            <Search aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={refDaBusca}
              value={searchTerm}
              onChange={(event) => onSearchChange(event.target.value)}
              placeholder="Buscar por nome ou código"
              aria-label="Buscar por nome ou código"
              className="h-11 border-border bg-card pl-11"
            />
          </div>
          <div className="hidden shrink-0 md:block">
            <StockStatusSelect stockFilter={stockFilter} filterCounts={filterCounts} modoEvento={modoEvento} refDoSelect={refDoSaldo} onChange={onStockFilterChange} />
          </div>
          <Popover open={filtersOpen} onOpenChange={setFiltersOpen}>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                aria-label={activeFilterCount ? `Filtros, ${activeFilterCount} ${activeFilterCount === 1 ? "ativo" : "ativos"}` : "Filtros"}
                className={cn("hidden h-11 shrink-0 gap-2 md:inline-flex", (filtersOpen || activeFilterCount > 0) && "border-primary bg-info-soft text-primary-texto")}
              >
                <SlidersHorizontal aria-hidden="true" />
                Filtros
                {activeFilterCount > 0 ? <span aria-hidden="true" className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold">{activeFilterCount}</span> : null}
              </Button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              side="bottom"
              sideOffset={8}
              collisionPadding={16}
              aria-labelledby={panelTitleId}
              className="flex max-h-[var(--radix-popover-content-available-height)] w-96 max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-lg p-0"
            >
              <div className="flex shrink-0 items-center justify-between border-b border-border px-5 py-3">
                <h2 id={panelTitleId} className="text-base font-semibold">Filtrar estoque</h2>
                <Button type="button" variant="ghost" size="icon" aria-label="Fechar filtros" onClick={() => setFiltersOpen(false)}>
                  <X aria-hidden="true" />
                </Button>
              </div>
              <div className="min-h-0 overflow-y-auto overscroll-contain px-5 py-4">
                <CatalogRefinements {...refinements} />
              </div>
              <div className="shrink-0 space-y-2 border-t border-border px-5 py-3">
                <Button type="button" variant="ghost" size="sm" className="-ml-3 text-primary-texto" disabled={!hasActiveFilters} onClick={onClearFilters}>
                  Limpar filtros
                </Button>
              </div>
            </PopoverContent>
          </Popover>
          <FilterSheet
            className="md:hidden"
            count={activeFilterCount}
            onClear={hasActiveFilters ? onClearFilters : undefined}
          >
            <StockFilterGroups
              {...refinements}
              sortMode={sortMode}
              viewMode={viewMode}
              groupVariants={groupVariants}
              onSortModeChange={onSortModeChange}
              onViewModeChange={onViewModeChange}
              onGroupVariantsChange={onGroupVariantsChange}
            />
          </FilterSheet>
        </div>
      </section>
      <div data-testid="stock-results-toolbar" className="flex flex-wrap items-center justify-between gap-3">
        <p data-testid="stock-results-count" className="text-sm font-semibold">
          {textoDoResultado}
        </p>
        <div className="hidden flex-wrap items-center gap-3 md:flex">
          <CatalogSelect ariaLabel="Ordenar produtos" icon={ArrowDownWideNarrow} value={sortMode} onChange={(value) => onSortModeChange(value as StockSort)} options={stockSortOptions.map((option) => ({ ...option, label: `Ordenar: ${option.label}` }))} />
          <ViewControls viewMode={viewMode} groupVariants={groupVariants} onViewModeChange={onViewModeChange} onGroupVariantsChange={onGroupVariantsChange} />
        </div>
      </div>
    </>
  );
}

type CatalogRefinementsProps = {
  stockFilter: StockFilter;
  filterCounts: Record<StockFilter, number>;
  categoryFilters: string[];
  categories: StockTypeOption[];
  filterResetKey?: number;
  /** O Estoque montando o evento: o saldo do painel do celular é o do modo. */
  modoEvento?: boolean;
  onStockFilterChange: (value: StockFilter) => void;
  onCategoryFiltersChange: (values: string[]) => void;
};

function CatalogRefinements({ stockFilter, filterCounts, categoryFilters, categories, filterResetKey, onStockFilterChange, onCategoryFiltersChange }: CatalogRefinementsProps) {
  const scopeId = useId();
  return (
    <div className="space-y-4">
      <StockTypeFilter categories={categories} selectedValues={categoryFilters} onChange={onCategoryFiltersChange} resetKey={filterResetKey} />
      <fieldset className="border-t border-border pt-4">
        <legend className="mb-2 text-sm font-semibold">Cadastro</legend>
        <RadioGroup aria-label="Cadastro" value={stockFilter === "arquivados" ? "arquivados" : "ativos"} onValueChange={(value) => onStockFilterChange(value === "arquivados" ? "arquivados" : "todos")}>
          <Label htmlFor={`${scopeId}-ativos`} className="flex min-h-11 cursor-pointer items-center gap-3 font-normal">
            <RadioGroupItem id={`${scopeId}-ativos`} value="ativos" />Ativos
          </Label>
          <Label htmlFor={`${scopeId}-arquivados`} className="flex min-h-11 cursor-pointer items-center gap-3 font-normal">
            <RadioGroupItem id={`${scopeId}-arquivados`} value="arquivados" />Arquivados
            <span className="rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground">{formatNumber(filterCounts.arquivados)}</span>
          </Label>
        </RadioGroup>
      </fieldset>
    </div>
  );
}

function StockStatusSelect({
  stockFilter,
  filterCounts,
  modoEvento = false,
  refDoSelect,
  onChange,
}: {
  stockFilter: StockFilter;
  filterCounts: Record<StockFilter, number>;
  modoEvento?: boolean;
  refDoSelect?: Ref<HTMLSelectElement>;
  onChange: (value: StockFilter) => void;
}) {
  const archived = stockFilter === "arquivados";
  return (
    <CatalogSelect
      ariaLabel="Filtrar por saldo"
      icon={PackageCheck}
      value={stockFilter}
      refDoSelect={refDoSelect}
      disabled={archived}
      onChange={(value) => onChange(value as StockFilter)}
      options={
        archived
          ? [{ value: "arquivados", label: "Todos os saldos" }]
          : opcoesDoSaldo(modoEvento ? OPCOES_DE_SALDO_DO_EVENTO : OPCOES_DE_SALDO, filterCounts)
      }
    />
  );
}

/** As opções do select do saldo, na ordem da lista, cada uma com a contagem. */
function opcoesDoSaldo(valores: readonly StockFilter[], filterCounts: Record<StockFilter, number>) {
  return valores.map((value) => ({
    value,
    label: `${stockFilterOptions.find((option) => option.value === value)?.label ?? value} · ${formatNumber(filterCounts[value])}`,
  }));
}

/** No celular, o painel inferior inclui também saldo, ordem e preferências de exibição. */
export function StockFilterGroups({
  sortMode, viewMode, groupVariants, onSortModeChange, onViewModeChange, onGroupVariantsChange, ...refinements
}: CatalogRefinementsProps & {
  sortMode: StockSort;
  viewMode: StockViewMode;
  groupVariants: boolean;
  onSortModeChange: (value: StockSort) => void;
  onViewModeChange: (value: StockViewMode) => void;
  onGroupVariantsChange: (value: boolean) => void;
}) {
  return (
    <>
      <FilterGroup label="Saldo">
        <StockStatusSelect
          stockFilter={refinements.stockFilter}
          filterCounts={refinements.filterCounts}
          modoEvento={refinements.modoEvento}
          onChange={refinements.onStockFilterChange}
        />
      </FilterGroup>
      <CatalogRefinements {...refinements} />
      <FilterGroup label="Ordenar">
        {stockSortOptions.map((option) => <FilterChip key={option.value} active={sortMode === option.value} label={option.label} onClick={() => onSortModeChange(option.value)} />)}
      </FilterGroup>
      <FilterGroup label="Exibição">
        <ViewControls viewMode={viewMode} groupVariants={groupVariants} onViewModeChange={onViewModeChange} onGroupVariantsChange={onGroupVariantsChange} />
      </FilterGroup>
    </>
  );
}

/** Tipos escolhidos continuam visíveis mesmo com o painel ou a lista recolhidos. */
export function ActiveFilterChips({ filters, onRemove }: { filters: CatalogFilter[]; onRemove: (key: CatalogFilterKey) => void }) {
  if (filters.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {filters.map((filter) => (
        <Button key={filter.key} type="button" variant="outline" size="sm" aria-label={`Tirar o filtro ${filter.label}`} onClick={() => onRemove(filter.key)} className={cn("border-primary/25 bg-primary/10 text-primary-texto max-md:min-h-11", filter.key === "situacao" && "md:hidden")}>
          {filter.label}<X aria-hidden="true" />
        </Button>
      ))}
    </div>
  );
}

function ViewControls({
  viewMode,
  groupVariants,
  onViewModeChange,
  onGroupVariantsChange,
}: {
  viewMode: StockViewMode;
  groupVariants: boolean;
  onViewModeChange: (value: StockViewMode) => void;
  onGroupVariantsChange: (value: boolean) => void;
}) {
  return (
    <>
      <div
        role="group"
        aria-label="Formato de visualização"
        className="order-2 flex items-center gap-1 rounded-md border border-border bg-card p-1"
      >
        <ViewModeButton
          active={viewMode === "cards"}
          icon={Grid2X2}
          label="Grade"
          onClick={() => onViewModeChange("cards")}
        />
        <ViewModeButton
          active={viewMode === "lista"}
          icon={List}
          label="Lista"
          onClick={() => onViewModeChange("lista")}
        />
      </div>
      {viewMode === "cards" ? (
        <button
          type="button"
          role="switch"
          aria-checked={groupVariants}
          onClick={() => onGroupVariantsChange(!groupVariants)}
          title="Junta as variações (P, M, G…) do mesmo produto num card só"
          className="flex h-11 cursor-pointer items-center gap-2 rounded-md border border-border bg-card px-3 text-sm"
        >
          <span
            className={cn(
              "relative h-5 w-9 rounded-full transition-colors",
              groupVariants ? "bg-primary" : "bg-muted-foreground/30",
            )}
          >
            <span
              className={cn(
                "absolute top-0.5 h-4 w-4 rounded-full bg-card shadow transition-[left]",
                groupVariants ? "left-[18px]" : "left-0.5",
              )}
            />
          </span>
          Agrupar tamanhos
        </button>
      ) : null}
    </>
  );
}

function CatalogSelect({
  ariaLabel,
  icon: Icon,
  value,
  options,
  onChange,
  disabled = false,
  refDoSelect,
}: {
  ariaLabel: string;
  icon: LucideIcon;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
  disabled?: boolean;
  refDoSelect?: Ref<HTMLSelectElement>;
}) {
  return (
    <label className={cn("flex h-11 min-w-44 items-center gap-2 rounded-md border border-border bg-card px-3 text-sm text-muted-foreground focus-within:outline-hidden focus-within:ring-2 focus-within:ring-foco", disabled && "opacity-60")}>
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
      <select
        ref={refDoSelect}
        aria-label={ariaLabel}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className="min-w-0 flex-1 cursor-pointer appearance-none bg-transparent text-base font-medium text-foreground focus-visible:outline-hidden disabled:cursor-default md:text-sm"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none h-4 w-4 shrink-0" aria-hidden="true" />
    </label>
  );
}

function CatalogProgress({
  displayedCount,
  totalCount,
  canLoadMore,
  onLoadMore,
}: {
  displayedCount: number;
  totalCount: number;
  canLoadMore: boolean;
  onLoadMore: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-between gap-3 rounded-lg border border-border/80 bg-card px-4 py-3 text-center sm:flex-row sm:text-left">
      <p className="text-xs text-muted-foreground">
        Exibindo{" "}
        <span className="font-semibold text-foreground">
          {formatNumber(displayedCount)}
        </span>{" "}
        de{" "}
        <span className="font-semibold text-foreground">
          {formatNumber(totalCount)}
        </span>{" "}
        produto(s)
      </p>
      {canLoadMore ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onLoadMore}
          className="cursor-pointer"
        >
          Carregar mais{" "}
          {formatNumber(Math.min(STOCK_PAGE_SIZE, totalCount - displayedCount))}
        </Button>
      ) : (
        <span className="text-xs font-medium text-muted-foreground">
          Catálogo completo
        </span>
      )}
    </div>
  );
}

export function StockList({
  products,
  cart,
  draftQuantities,
  evento,
  onDraftQuantityChange,
  onAdd,
  onDetails,
  onReplenish,
  onArchive,
}: {
  products: StockProduct[];
  cart: Record<string, number>;
  draftQuantities: Record<string, number>;
  /** Montando o evento: a coluna "Evento", o "{n} no evento", o contador do evento e a ação dele. */
  evento?: ModoEvento;
  onDraftQuantityChange: (product: StockProduct, quantity: number) => void;
  onAdd: (product: StockProduct) => void;
  onDetails: (product: StockProduct) => void;
  onReplenish: (product: StockProduct) => void;
  onArchive: (product: StockProduct) => void;
}) {
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card">
      <Table className="min-w-[980px]">
        <TableHeader className="sticky top-0 z-10 bg-card">
          <TableRow>
            <TableHead className="w-[170px]">Código</TableHead>
            {/* No evento, 20 px a menos: com a pilha, a tabela cabe em 1366 px também com a barra de rolagem do
                Windows e um código XGG. */}
            <TableHead className={evento ? "min-w-[280px]" : "min-w-[300px]"}>Produto</TableHead>
            <TableHead className="text-right">{evento && RESERVA_POR_PERIODO ? "Disponível hoje" : "Disponível"}</TableHead>
            <TableHead className="text-right">Em recebimento</TableHead>
            <TableHead className="text-right">Reservado</TableHead>
            <TableHead className="w-[270px] text-right">{evento ? "Evento" : "Pedido"}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {products.map((product) => {
            const liveAvailable = liveAvailableForProduct(product, cart);
            const draftQuantity = draftQuantityForProduct(
              product,
              cart,
              draftQuantities,
              evento,
            );
            const status = productStatus(product, liveAvailable);
            const gender = productGender(product);
            // Uma linha por tamanho: o nome e o tamanho depois do ponto.
            const title = productTitleWithSize(product);
            const noEvento = evento?.noEvento[product.sku] ?? 0;

            return (
              <TableRow key={product.key}>
                <TableCell className="font-medium text-foreground">
                  {product.clientCode}
                </TableCell>
                <TableCell>
                  <button
                    type="button"
                    onClick={() => onDetails(product)}
                    className="max-w-[520px] cursor-pointer truncate text-left font-medium text-foreground transition hover:text-primary"
                    title={title}
                  >
                    {title}
                  </button>
                  {gender ? <GenderChip gender={gender} className="ml-2 align-middle" /> : null}
                  <span className="ml-2 text-xs text-muted-foreground">{productType(product)}</span>
                  <div className="mt-1 flex flex-wrap gap-2">
                    <StockBadge status={status} />
                    {noEvento > 0 ? (
                      <span className="rounded-full border border-primary/20 bg-primary/10 px-2 py-0.5 text-xs text-primary-texto">
                        {`${formatNumber(noEvento)} no evento`}
                      </span>
                    ) : cart[product.key] ? (
                      <span className="rounded-full border border-primary/20 bg-primary/10 px-2 py-0.5 text-xs text-primary-texto">
                        {formatNumber(cart[product.key])} no carrinho
                      </span>
                    ) : null}
                  </div>
                </TableCell>
                <TableCell className="text-right">
                  <p className="font-semibold text-foreground">
                    {formatNumber(product.available)}
                  </p>
                  {evento && <SaldoNoPeriodo sku={product.sku} />}
                </TableCell>
                <TableCell className="text-right">
                  <ReceivingQuantity quantity={product.receiving} />
                </TableCell>
                <TableCell className="text-right text-muted-foreground">
                  {formatNumber(product.reserved)}
                </TableCell>
                <TableCell>
                  <div className={cn("flex justify-end gap-2", evento && "items-center")}>
                    {/* O zerado que está no evento muda no evento como os outros; o zerado fora dele, a reposição. */}
                    {product.available > 0 || noEvento > 0 || (evento && RESERVA_POR_PERIODO && !product.archived) ? (
                      <AcoesDaLinhaDaLista empilhadas={Boolean(evento)}>
                        <QuantityStepper
                          // No evento, o compacto, em cima da ação.
                          compact={Boolean(evento)}
                          label={title}
                          value={draftQuantity}
                          {...limitesDoContador(evento, liveAvailable)}
                          onChange={(quantity) =>
                            onDraftQuantityChange(product, quantity)
                          }
                        />
                        {evento ? (
                          <AcaoDoEvento
                            // Um botão por edição, como no cartão.
                            key={chaveDaAcaoDoEvento(evento.idDaEdicao, product)}
                            product={product}
                            evento={evento}
                            size="sm"
                            className="cursor-pointer"
                            onClick={() => onAdd(product)}
                          />
                        ) : (
                          <Button
                            type="button"
                            size="sm"
                            disabled={liveAvailable <= 0 || draftQuantity <= 0}
                            className="cursor-pointer"
                            onClick={() => onAdd(product)}
                          >
                            <ShoppingCart className="h-4 w-4" />
                            Adicionar
                          </Button>
                        )}
                      </AcoesDaLinhaDaLista>
                    ) : (
                      <ZeroStockActions
                        chave={product.key}
                        compact
                        // No evento, um embaixo do outro, como a pilha: lado a lado, na coluna da pilha, o rótulo
                        // "Avisar reposição" saía do botão e a ponta dele caía no "Arquivar".
                        empilhadas={Boolean(evento)}
                        archived={product.archived}
                        onReplenish={() => onReplenish(product)}
                        onArchive={() => onArchive(product)}
                      />
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className={cn("cursor-pointer", evento && "shrink-0")}
                      onClick={() => onDetails(product)}
                      aria-label="Ver detalhes"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

/**
 * O painel lateral do Estoque (o pedido e o detalhe do produto) é um diálogo:
 * o leitor de tela ouve o nome dele, o foco entra e fica dentro, Esc e o
 * clique fora fecham (o pedido continua guardado) e, ao fechar, o foco volta a
 * quem abriu. O detalhe, no celular, sobe de baixo, com até 88% da tela
 * (docs/mockups/PortalDetalheCelular.dc.html); a partir do md, fica ao lado.
 */
export function SideDrawer({
  children,
  title,
  onClose,
  wide = false,
  bottomSheetOnMobile = false,
  ocupado = false,
  focoAoFechar,
  onCloseAutoFocus,
}: {
  children: ReactNode;
  /** O nome do diálogo para o leitor de tela: o produto aberto, ou "Seu pedido". */
  title: string;
  onClose: () => void;
  wide?: boolean;
  bottomSheetOnMobile?: boolean;
  /** O envio do pedido segura o painel: o Esc e o clique fora não fecham (carregamento v2, parte 13a). */
  ocupado?: boolean;
  /** O lugar do foco quando quem abriu o painel saiu da tela (o "Pedido ·" do pedido enviado). */
  focoAoFechar?: () => HTMLElement | null | undefined;
  /**
   * O fim do painel, antes da volta do foco a quem o abriu: quem fecha o painel e leva o foco a outro lugar (o "Ver
   * itens do evento" do detalhe, à coluna) impede a volta (`preventDefault`).
   */
  onCloseAutoFocus?: (evento: Event) => void;
}) {
  return (
    <Dialog
      open
      ocupado={ocupado}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <ConteudoDoPainelLateral
        title={title}
        wide={wide}
        bottomSheetOnMobile={bottomSheetOnMobile}
        focoAoFechar={focoAoFechar}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        {children}
      </ConteudoDoPainelLateral>
    </Dialog>
  );
}

/**
 * O conteúdo do painel lateral, com o jeito único do diálogo em ação (parte
 * 13a): o Esc e o clique fora não fecham durante o envio, e o foco volta a
 * quem abriu o painel (o card, a linha da lista, o botão do pedido) ou, se ele
 * saiu da tela, ao `focoAoFechar`, nunca ao body.
 */
function ConteudoDoPainelLateral({
  children,
  title,
  wide,
  bottomSheetOnMobile,
  focoAoFechar,
  onCloseAutoFocus,
}: {
  children: ReactNode;
  title: string;
  wide: boolean;
  bottomSheetOnMobile: boolean;
  focoAoFechar?: () => HTMLElement | null | undefined;
  onCloseAutoFocus?: (evento: Event) => void;
}) {
  const { travado, travas } = useConteudoEmAcao({
    onCloseAutoFocus: (event) => {
      onCloseAutoFocus?.(event);
      // Abriu outro painel no lugar (o "Ver pedido"): o foco fica nele.
      if (document.querySelector('[role="dialog"]')) event.preventDefault();
    },
    focoAoFechar,
  });
  return (
    <>
      <DialogPrimitive.Portal>
        {/* Fundo escuro sem desfoque e painel opaco: atrás há uma vitrine de
            fotos, e o painel translúcido ficava ilegível. */}
        <DialogPrimitive.Overlay
          className={cn(
            "fixed inset-0 z-[80] flex bg-black/35",
            bottomSheetOnMobile
              ? "items-end justify-center md:items-stretch md:justify-end md:p-5"
              : "justify-end p-3 sm:p-5",
          )}
        >
          <DialogPrimitive.Content
            aria-describedby={undefined}
            {...travas}
            data-ocupado={travado ? "" : undefined}
            className={cn(
              "relative w-full overflow-hidden text-foreground focus:outline-hidden",
              bottomSheetOnMobile
                ? "flex max-h-[88dvh] flex-col rounded-t-xl bg-card shadow-lg md:h-full md:max-h-none md:max-w-[440px] md:rounded-xl"
                : cn("h-full rounded-lg", wide ? "max-w-[1200px]" : "max-w-[440px]"),
            )}
          >
            <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
            {children}
          </DialogPrimitive.Content>
        </DialogPrimitive.Overlay>
      </DialogPrimitive.Portal>
    </>
  );
}

function FamilyGrid({
  families,
  cart,
  draftQuantities,
  evento,
  onDraftQuantityChange,
  onAdd,
  onDetails,
  onReplenish,
  onArchive,
}: {
  families: Family<StockProduct>[];
  cart: Record<string, number>;
  draftQuantities: Record<string, number>;
  evento?: ModoEvento;
  onDraftQuantityChange: (product: StockProduct, quantity: number) => void;
  onAdd: (product: StockProduct) => void;
  onDetails: (product: StockProduct) => void;
  onReplenish: (product: StockProduct) => void;
  onArchive: (product: StockProduct) => void;
}) {
  return (
    // Colunas pela largura disponível, não da janela: com a barra lateral aberta,
    // 5 colunas a 1536px deixavam o card com ~230px e o rodapé não cabia.
    // Cada degrau mantém o card com pelo menos ~250px. O @container fica no
    // pai porque um elemento não consulta a própria largura.
    <div className="@container">
      <div
        data-testid="stock-card-grid"
        className="grid grid-cols-1 gap-3 @md:grid-cols-2 @3xl:grid-cols-3 @5xl:grid-cols-4 @7xl:grid-cols-5"
      >
        {families.map((family) => (
          <FamilyCard
            key={family.key}
            family={family}
            cart={cart}
            draftQuantities={draftQuantities}
            evento={evento}
            onDraftQuantityChange={onDraftQuantityChange}
            onAdd={onAdd}
            onDetails={onDetails}
            onReplenish={onReplenish}
            onArchive={onArchive}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * Quem dá o nome da família: o primeiro tamanho na ordem dos botões, só
 * quando o código de cada variação termina num tamanho conhecido
 * (tamanhoDoCodigo). O agrupamento junta qualquer fim de código de 1 a 4
 * letras ou números (lib/stock-variants.ts), e o trecho que não é tamanho
 * não faz família (familiaDoCodigo): as canecas A.09.0001.002 e .003, ou a
 * camisa G1 e G2, ficam sem nome de família.
 */
function produtoDoNomeDaFamilia(variants?: Family<StockProduct>["variants"] | null) {
  if (!variants || variants.length < 2) return null;
  const deTamanhos = variants.every(
    (entry) => tamanhoDoCodigo(entry.item.clientItemCode ?? entry.item.clientCode) !== null,
  );
  return deTamanhos ? variants[0]!.item : null;
}

/**
 * O nome do card, do detalhe e do diálogo (docs/mockups/NomePortalEstoque.dc.html
 * e NomePortalDetalhe.dc.html): com os botões de tamanho, o da família, o
 * mesmo qualquer que seja o tamanho escolhido; com um tamanho só, ou com
 * botões que não são todos de tamanho, o da variação escolhida, com o
 * tamanho depois do ponto quando ela tem um.
 */
function tituloDaFamilia(product: StockProduct, variants?: Family<StockProduct>["variants"] | null) {
  const daFamilia = produtoDoNomeDaFamilia(variants);
  return daFamilia ? productTitle(daFamilia) : productTitleWithSize(product);
}

/** O gênero do chip sai do mesmo nome do título (lib/portal-stock.ts). */
function generoDaFamilia(product: StockProduct, variants?: Family<StockProduct>["variants"] | null) {
  return productGender(produtoDoNomeDaFamilia(variants) ?? product);
}

/**
 * Um card por produto. Com tamanhos agrupados, a pessoa escolhe a variação
 * nos botões (cada um com o disponível) e adiciona daquele tamanho. Montando
 * o evento (docs/mockups/EventosPortalEstoque.dc.html), o selo "No evento · N"
 * da família, o "· N no evento" do tamanho, o contador do evento e
 * "Adicionar ao evento" ou "Alterar no evento".
 */
export function FamilyCard({
  family,
  cart,
  draftQuantities,
  evento,
  onDraftQuantityChange,
  onAdd,
  onDetails,
  onReplenish,
  onArchive,
}: {
  family: Family<StockProduct>;
  cart: Record<string, number>;
  draftQuantities: Record<string, number>;
  evento?: ModoEvento;
  onDraftQuantityChange: (product: StockProduct, quantity: number) => void;
  onAdd: (product: StockProduct) => void;
  onDetails: (product: StockProduct) => void;
  onReplenish: (product: StockProduct) => void;
  onArchive: (product: StockProduct) => void;
}) {
  // Sem tamanho com saldo, o card abre no tamanho que está chegando (parte 7d).
  const firstAvailable =
    family.variants.find((entry) => liveAvailableForProduct(entry.item, cart) > 0) ??
    family.variants.find((entry) => entry.item.receiving > 0) ??
    family.variants[0];
  const [selectedKey, setSelectedKey] = useState(firstAvailable.item.key);
  const selected =
    family.variants.find((entry) => entry.item.key === selectedKey) ?? firstAvailable;
  const product = selected.item;
  const liveAvailable = liveAvailableForProduct(product, cart);
  const draftQuantity = draftQuantityForProduct(product, cart, draftQuantities, evento);
  const inCart = family.variants.reduce((sum, entry) => sum + (cart[entry.item.key] ?? 0), 0);
  // No evento, o selo soma a família por SKU, como o do pedido; a linha do disponível diz o do tamanho escolhido.
  const noEventoDaFamilia = evento ? family.variants.reduce((sum, entry) => sum + (evento.noEvento[entry.item.sku] ?? 0), 0) : 0;
  const noEventoDoTamanho = evento?.noEvento[product.sku] ?? 0;
  const familyAvailable = family.variants.reduce((sum, entry) => sum + entry.item.available, 0);
  const familyReceiving = family.variants.reduce((sum, entry) => sum + entry.item.receiving, 0);
  const photo = family.variants.find((entry) => entry.item.photoUrl)?.item ?? product;
  const status = productStatus(
    { ...product, available: familyAvailable, receiving: familyReceiving },
    family.variants.reduce((sum, entry) => sum + liveAvailableForProduct(entry.item, cart), 0),
  );
  // Tamanho único ("U") não precisa de botão: o disponível já diz tudo.
  const showVariants = family.variants.length > 1;
  const title = tituloDaFamilia(product, family.variants);
  const gender = generoDaFamilia(product, family.variants);
  // O contador é do tamanho escolhido: o leitor de tela ouve o nome e o tamanho.
  const quantityLabel = productTitleWithSize(product);
  const hasPhoto = Boolean(photo.photoUrl);

  return (
    <article
      data-testid="stock-card"
      className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card transition duration-200 hover:border-primary/30 hover:"
    >
      {/* Sem foto, o card começa no nome: o quadro vazio ocupava meio card. */}
      {hasPhoto ? (
        <button
          type="button"
          onClick={() => onDetails(product)}
          className="cursor-pointer text-left"
          aria-label={`Ver detalhes de ${title}`}
        >
          <ProductVisual product={photo} status={status} inCart={inCart} noEvento={noEventoDaFamilia} gender={gender} />
        </button>
      ) : null}

      <div className="flex flex-1 flex-col gap-2.5 p-3.5">
        {!hasPhoto && (inCart > 0 || noEventoDaFamilia > 0 || status === "zero" || status === "receiving" || status === "low") ? (
          <div>
            <StockBadge status={status} compact inCart={inCart} noEvento={noEventoDaFamilia} />
          </div>
        ) : null}
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2">
            <p className="min-w-0 truncate text-xs uppercase tracking-wide text-muted-foreground">
              {productType(product)} · {family.base || product.clientCode}
            </p>
            {!hasPhoto && gender ? <GenderChip gender={gender} /> : null}
          </div>
          <button
            type="button"
            onClick={() => onDetails(product)}
            className="mt-0.5 line-clamp-2 w-full cursor-pointer text-left text-sm font-semibold leading-5 hover:text-primary max-md:min-h-11"
          >
            {title}
          </button>
        </div>

        {showVariants ? (
          <VariantButtons
            variants={family.variants}
            noPeriodo={Boolean(evento && RESERVA_POR_PERIODO)}
            selectedKey={product.key}
            onSelect={(variant) => setSelectedKey(variant.key)}
          />
        ) : null}

        <p className="text-xs text-muted-foreground">
          {product.available > 0 ? (
            <>
              <span className="text-base font-semibold text-foreground">{formatNumber(product.available)}</span>
              {` ${textoDoDisponivelNoCartao(product.available, showVariants)}${evento && RESERVA_POR_PERIODO ? " hoje" : ""}${quantosNoEvento(noEventoDoTamanho)}`}
            </>
          ) : (
            `Sem saldo no momento${quantosNoEvento(noEventoDoTamanho)}`
          )}
        </p>
        {evento && <SaldoNoPeriodo sku={product.sku} />}
        {product.receiving > 0 ? (
          <p className="-mt-1.5 text-xs text-muted-foreground">
            <span className="font-semibold text-info-soft-foreground">{formatNumber(product.receiving)}</span>{" "}
            {showVariants ? "em recebimento neste tamanho" : "em recebimento"}
          </p>
        ) : null}

        {/* Contador e "Adicionar" lado a lado só quando cabem (240px de conteúdo:
            contador de 114px, espaço e botão de ~110px); abaixo disso, empilhados,
            com o botão em largura total. Antes o botão vazava para fora do card.
            No evento, o botão é o da espera, com a largura de "Gravando no
            evento…" (~190px): lado a lado a partir de 330px. O zerado que está no
            evento muda no evento como os outros; o zerado fora dele, a reposição. */}
        <div className="@container mt-auto pt-1">
          {product.available > 0 || noEventoDoTamanho > 0 || (evento && RESERVA_POR_PERIODO && !product.archived) ? (
            evento ? (
              <div className="flex flex-col items-start gap-2 @min-[330px]:flex-row @min-[330px]:items-center">
                <QuantityStepper
                  compact
                  label={quantityLabel}
                  value={draftQuantity}
                  {...limitesDoContador(evento, liveAvailable)}
                  onChange={(quantity) => onDraftQuantityChange(product, quantity)}
                />
                <AcaoDoEvento
                  // Um botão por tamanho: o toque na G logo depois do da M não é o toque duplo da M, e a espera de
                  // um tamanho não passa ao outro. E por edição: a espera de uma não passa à outra que abre no lugar.
                  key={chaveDaAcaoDoEvento(evento.idDaEdicao, product)}
                  product={product}
                  evento={evento}
                  size="sm"
                  className="w-full min-w-0 cursor-pointer @min-[330px]:w-auto @min-[330px]:flex-1"
                  onClick={() => onAdd(product)}
                />
              </div>
            ) : (
              <div className="flex flex-col items-start gap-2 @min-[240px]:flex-row @min-[240px]:items-center">
                <QuantityStepper
                  compact
                  label={quantityLabel}
                  value={draftQuantity}
                  max={liveAvailable}
                  onChange={(quantity) => onDraftQuantityChange(product, quantity)}
                />
                <Button
                  type="button"
                  size="sm"
                  className="w-full min-w-0 cursor-pointer gap-1.5 @min-[240px]:w-auto @min-[240px]:flex-1"
                  disabled={liveAvailable <= 0 || draftQuantity <= 0}
                  onClick={() => onAdd(product)}
                >
                  <ShoppingCart className="h-3.5 w-3.5" />
                  Adicionar
                </Button>
              </div>
            )
          ) : (
            <ZeroStockActions
              chave={product.key}
              compact
              archived={product.archived}
              onReplenish={() => onReplenish(product)}
              onArchive={() => onArchive(product)}
            />
          )}
        </div>
      </div>
    </article>
  );
}

/**
 * Os botões de tamanho de uma família, cada um com o disponível: os mesmos no
 * card e no detalhe. No detalhe, com 44px de altura (alvo de toque) e o
 * rótulo "Tamanho" à vista.
 */
function VariantButtons({
  variants,
  selectedKey,
  onSelect,
  noPeriodo = false,
  labelledBy,
  large = false,
}: {
  variants: Family<StockProduct>["variants"];
  selectedKey: string;
  onSelect: (product: StockProduct) => void;
  noPeriodo?: boolean;
  /** O id do rótulo à vista; sem ele, o grupo se chama "Tamanho" só para o leitor de tela. */
  labelledBy?: string;
  large?: boolean;
}) {
  return (
    <div
      role="group"
      {...(labelledBy ? { "aria-labelledby": labelledBy } : { "aria-label": "Tamanho" })}
      className="flex flex-wrap gap-1.5"
    >
      {variants.map((entry) => {
        const available = entry.item.available;
        const active = entry.item.key === selectedKey;
        const semPeca = !noPeriodo && entry.item.available <= 0 && entry.item.receiving <= 0;
        return (
          <button
            key={entry.item.key}
            type="button"
            aria-pressed={active}
            onClick={() => onSelect(entry.item)}
            className={cn(
              "flex cursor-pointer flex-col items-center rounded-md border leading-tight transition",
              large ? "min-h-11 min-w-[52px] justify-center px-2.5 py-1" : "min-h-11 min-w-11 justify-center px-2 py-1 md:min-h-0",
              active
                ? "border-primary bg-primary/10 text-primary-texto"
                : "border-border text-foreground hover:border-primary/40",
              semPeca && !active && "text-muted-foreground",
            )}
          >
            <span className={cn("text-xs font-semibold", semPeca && "line-through")}>
              {variantLabel(entry.variant ?? entry.item.clientCode)}
            </span>
            <span className="text-xs text-muted-foreground">
              {noPeriodo ? <SaldoNoPeriodo sku={entry.item.sku} compacto /> : entry.item.available > 0
                ? `${formatNumber(available)} disp.`
                : entry.item.receiving > 0
                  ? "em recebimento"
                  : "esgotado"}
            </span>
          </button>
        );
      })}
    </div>
  );
}

const CART_SEARCH_FROM = 8;

/**
 * O pedido vai ao servidor em itens de separação (um produto em duas posições
 * são dois), e createCustomerRequest aceita até 100.
 */
export const MAX_ITENS_DO_PEDIDO = 100;

export { problemaDoPrazoDoPedido };

/** O aviso do carrinho quando o pedido passa do limite, antes de enviar; ou null. */
export function problemaDoTamanhoDoPedido(itens: number): string | null {
  return itens > MAX_ITENS_DO_PEDIDO
    ? `Um pedido leva até ${MAX_ITENS_DO_PEDIDO} itens de separação; este tem ${itens}. Divida em mais de um pedido.`
    : null;
}

/**
 * Pedido em montagem. Linhas compactas e busca para pedidos grandes (já
 * houve pedido com mais de 1.000 itens); "Tela cheia" abre a revisão em
 * duas colunas, itens à esquerda e dados do pedido à direita.
 */
export function CartPanel({
  stockId = "store",
  stockName,
  cartKey,
  seed,
  lines,
  isSubmitting,
  submitError,
  outboundBlocked = false,
  expanded,
  onToggleExpanded,
  onClose,
  onIncrement,
  onDecrement,
  onQuantityChange,
  onRemove,
  onSubmit,
}: {
  stockId?: string;
  stockName?: string;
  cartKey: string;
  seed: number;
  lines: CartLine[];
  isSubmitting: boolean;
  submitError?: string;
  outboundBlocked?: boolean;
  expanded: boolean;
  onToggleExpanded: () => void;
  onClose: () => void;
  onIncrement: (product: StockProduct) => void;
  onDecrement: (product: StockProduct) => void;
  onQuantityChange: (product: StockProduct, quantity: number) => void;
  onRemove: (product: StockProduct) => void;
  onSubmit: (fields: OrderCartFields) => void;
}) {
  const [orderName, setOrderName] = useState("");
  const [destination, setDestination] = useState("");
  const [orderPurpose, setOrderPurpose] = useState<OrderPurpose>(stockId === "store" ? "store_replenishment" : "other_delivery");
  const [destinationState, setDestinationState] = useState("");
  const [destinationPostalCode, setDestinationPostalCode] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [notes, setNotes] = useState("");
  const [tentouEnvio, setTentouEnvio] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const erroDoPrazo = tentouEnvio ? problemaDoPrazoDoPedido(dueAt, new Date()) : null;
  const destinoRef = useRef<HTMLInputElement>(null);
  const [hydratedKey, setHydratedKey] = useState("");
  // O "Enviando…" entra no mesmo quadro do toque. Se a mutação ainda corre, ela segura o texto;
  // se já terminou neste turno (a resposta que o teste devolve na hora), o botão solta no próximo.
  useEffect(() => {
    if (!enviando || isSubmitting) return undefined;
    const soltar = setTimeout(() => setEnviando(false), 0);
    return () => clearTimeout(soltar);
  }, [enviando, isSubmitting]);
  const tituloDoPedido = useRef<HTMLHeadingElement>(null);
  const anunciar = useAnuncio();
  const savedOnDevice = useSyncExternalStore(
    subscribeCartWrites,
    () => isStoredCartSaved(browserCartStorage(), cartKey),
    () => false,
  );
  const [query, setQuery] = useState("");
  useEffect(() => {
    if (!cartKey) return;
    const stored = readStoredCart(browserCartStorage(), cartKey);
    setOrderName(stored.orderName);
    setDestination(stored.destination);
    const inferred = explicitDestination(stored.destination);
    setDestinationState(stored.destinationState || inferred.state || "");
    setDestinationPostalCode(stored.destinationPostalCode || inferred.postal || "");
    setOrderPurpose(cartPurpose(stored, stockId));
    setDueAt(stored.dueAt);
    setNotes(stored.notes);
    setHydratedKey(cartKey);
  }, [cartKey, seed, stockId]);
  useEffect(() => {
    if (!cartKey || hydratedKey !== cartKey) return;
    const storage = browserCartStorage();
    patchStoredCart(storage, cartKey, { orderName, destination, orderPurpose, destinationState, destinationPostalCode, dueAt, notes });
  }, [hydratedKey, cartKey, orderName, destination, orderPurpose, destinationState, destinationPostalCode, dueAt, notes]);
  function changeDestination(next: string) {
    const previous = explicitDestination(destination);
    const inferred = explicitDestination(next);
    const sameAddress = Boolean(next && (next.startsWith(destination) || destination.startsWith(next)));
    if (inferred.state || !sameAddress || destinationState === previous.state) setDestinationState(inferred.state ?? "");
    if (inferred.postal || !sameAddress || destinationPostalCode.replace("-", "") === previous.postal) {
      setDestinationPostalCode(inferred.postal ?? "");
    }
    setDestination(next);
  }
  const totalQuantity = lines.reduce((sum, line) => sum + line.quantity, 0);
  const needle = normalizeSlug(query);
  const shownLines = needle
    ? lines.filter((line) =>
        normalizeSlug(
          [productTitleWithSize(line.product), line.product.name, line.product.category, line.product.clientCode, line.product.clientItemCode]
            .filter(Boolean)
            .join(" "),
        ).includes(needle),
      )
    : lines;

  const list = lines.length ? (
    <div className="flex min-h-0 flex-1 flex-col">
      {lines.length > CART_SEARCH_FROM || expanded ? (
        <div className="relative border-b border-border/60 px-4 py-2.5">
          <Search className="pointer-events-none absolute left-7 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={`Buscar entre os ${formatNumber(lines.length)} itens do pedido`}
            className="h-9 pl-9 text-sm"
          />
        </div>
      ) : null}
      <ul className="min-h-0 flex-1 overflow-y-auto">
        {shownLines.map((line) => {
          // O nome é o mesmo em todos os tamanhos: a linha diz o tamanho depois do ponto.
          const title = productTitleWithSize(line.product);
          return (
            <li key={line.product.key} className="flex items-center gap-3 border-b border-border/40 px-4 py-2.5">
              <span className="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-muted">
                {line.product.photoUrl ? (
                  <img src={line.product.photoUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
                ) : (
                  <Package className="m-2.5 h-5 w-5 text-muted-foreground" aria-hidden="true" />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">
                  {title}
                </span>
                <span className="block break-words text-xs text-muted-foreground">
                  {line.product.clientCode} · {formatNumber(line.quantity)} no carrinho · {formatNumber(line.product.available)} {line.product.available === 1 ? "disponível" : "disponíveis"}
                </span>
              </span>
              <div inert={isSubmitting} aria-disabled={isSubmitting || undefined} className="min-w-0">
                <QuantityStepper
                  compact
                  label={title}
                  value={line.quantity}
                  max={line.product.available}
                  onChange={(quantity) => onQuantityChange(line.product, quantity)}
                  onIncrement={() => onIncrement(line.product)}
                  onDecrement={() => onDecrement(line.product)}
                />
              </div>
              <button
                type="button"
                className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-destructive"
                aria-disabled={isSubmitting || undefined}
                onClick={() => { if (!isSubmitting) onRemove(line.product); }}
                aria-label={`Remover ${title}`}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </li>
          );
        })}
        {needle && !shownLines.length ? (
          <li className="px-4 py-6 text-center text-sm text-muted-foreground">Nenhum item do pedido com esse nome.</li>
        ) : null}
      </ul>
    </div>
  ) : (
    <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
      <ShoppingCart className="h-6 w-6 text-muted-foreground" />
      <p className="mt-3 font-medium">Nenhum item no pedido</p>
      <p className="mt-1 text-sm text-muted-foreground">Escolha o tamanho e a quantidade no card e clique em Adicionar.</p>
    </div>
  );

  const form = (
    <div className="flex flex-col gap-3 p-4">
      <div className="space-y-1.5">
        <Label htmlFor="cart-name">Nome do pedido (opcional)</Label>
        <Input
          id="cart-name"
          readOnly={isSubmitting}
          value={orderName}
          onChange={(event) => setOrderName(event.target.value)}
          placeholder="Ex.: Abastecimento loja Faria Lima"
          maxLength={120}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="cart-purpose">Finalidade do pedido</Label>
        <select id="cart-purpose" aria-disabled={isSubmitting || undefined} value={orderPurpose}
          className="h-11 w-full rounded-md border border-input bg-card px-3 text-sm"
          onChange={event => { if (!isSubmitting && isOrderPurpose(event.target.value)) setOrderPurpose(event.target.value); }}>
          <option value="store_replenishment">Abastecimento</option>
          <option value="online_sale">Venda online</option>
          <option value="other_delivery">Outra entrega</option>
        </select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="cart-destination">
          Entregar em <span className="text-destructive" aria-hidden="true">*</span>
        </Label>
        <Input
          id="cart-destination"
          ref={destinoRef}
          readOnly={isSubmitting || enviando}
          value={destination}
          onChange={(event) => changeDestination(event.target.value)}
          placeholder="Local ou endereço de entrega"
          aria-required="true"
          aria-invalid={tentouEnvio && !destination.trim() ? true : undefined}
          aria-describedby={tentouEnvio && !destination.trim() ? "cart-destination-erro" : undefined}
        />
        <p id="cart-destination-erro" className="min-h-5 text-xs text-destructive" role={tentouEnvio && !destination.trim() ? "alert" : undefined}>
          {tentouEnvio && !destination.trim() ? "Informe onde entregar." : null}
        </p>
      </div>
      <div className="grid grid-cols-[minmax(5rem,1fr)_minmax(0,2fr)] gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="cart-state">UF</Label>
          <select id="cart-state" aria-disabled={isSubmitting || undefined} value={destinationState}
            className="h-11 w-full rounded-md border border-input bg-card px-3 text-sm"
            onChange={event => { if (!isSubmitting) setDestinationState(event.target.value); }}>
            <option value="">Selecione</option>
            {BRAZIL_STATES.map(uf => <option key={uf} value={uf}>{uf}</option>)}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="cart-postal">CEP</Label>
          <Input id="cart-postal" className="h-11" inputMode="numeric" maxLength={9} readOnly={isSubmitting}
            value={destinationPostalCode} placeholder="00000-000"
            onChange={event => setDestinationPostalCode(event.target.value)} />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="cart-due-at">Para quando</Label>
        <div inert={isSubmitting} aria-disabled={isSubmitting || undefined} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
          <div className="space-y-1">
            <CampoData
              id="cart-due-at"
              aria-invalid={erroDoPrazo ? true : undefined}
              aria-describedby={erroDoPrazo ? "cart-due-at-erro" : undefined}
              min={hojeNoPortal()}
              value={dueAt.split("T")[0] ?? ""}
              onChange={(dia) => setDueAt(dia ? `${dia}T${dueAt.split("T")[1] ?? ""}` : "")}
            />
          </div>
          <Input
            type="time"
            aria-label="Horário de entrega"
            aria-describedby={erroDoPrazo ? "cart-due-at-erro" : undefined}
            disabled={!dueAt}
            value={dueAt.split("T")[1] ?? ""}
            onChange={(evento) => setDueAt(`${dueAt.split("T")[0]}T${evento.target.value}`)}
          />
        </div>
        {erroDoPrazo && <p id="cart-due-at-erro" role="alert" className="text-xs text-destructive">{erroDoPrazo}</p>}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="cart-notes">Observações</Label>
        <Textarea
          id="cart-notes"
          readOnly={isSubmitting}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          placeholder="Contato, janela de entrega ou restrições"
          rows={3}
        />
      </div>
      <div className="flex items-center justify-between border-t border-border/60 pt-3 text-sm">
        <span className="text-muted-foreground">
          {formatNumber(lines.length)} {lines.length === 1 ? "item" : "itens"}
        </span>
        <strong>{formatNumber(totalQuantity)} peças</strong>
      </div>
      {outboundBlocked ? (
        <div className="rounded-lg border border-warning-soft-border bg-warning-soft px-3 py-2 text-sm text-warning-soft-foreground">
          <p className="font-semibold">Inventário inicial em andamento</p>
          <p className="mt-1">
            A Dutelog ainda está contando o estoque. O envio espera o fim da contagem.
          </p>
        </div>
      ) : null}
      {submitError ? (
        <p role="alert" className="rounded-lg bg-destructive-soft px-3 py-2 text-sm text-destructive-soft-foreground">
          {submitError}
        </p>
      ) : null}
      <BotaoDeAcao
        className="w-full cursor-pointer"
        estado={enviando || isSubmitting ? "andamento" : "repouso"}
        naHora
        icone={<CheckCircle2 className="h-4 w-4" aria-hidden="true" />}
        rotulo="Enviar pedido para a Dutelog"
        andamento="Enviando…"
        bloqueado={!enviando && !isSubmitting && (lines.length === 0 || outboundBlocked)}
        onClick={() => {
          const prazo = problemaDoPrazoDoPedido(dueAt, new Date());
          setTentouEnvio(true);
          if (!destination.trim()) {
            destinoRef.current?.focus();
            destinoRef.current?.scrollIntoView?.({ block: "center" });
            return;
          }
          if (prazo) {
            document.getElementById("cart-due-at")?.focus();
            document.getElementById("cart-due-at")?.scrollIntoView?.({ block: "center" });
            return;
          }
          flushSync(() => setEnviando(true));
          onSubmit({ orderName, destination, orderPurpose, destinationState, destinationPostalCode, dueAt, notes });
        }}
      />
    </div>
  );

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-lg bg-card">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-4 py-3">
        <div>
          <h2 ref={tituloDoPedido} tabIndex={-1} className="font-semibold">Seu pedido</h2>
          {stockName && <p className="text-xs text-muted-foreground">Estoque de origem · <b>{stockName}</b></p>}
          {cartKey && hydratedKey === cartKey && !isSubmitting && !submitError ? (
            savedOnDevice ? (
              <p className="text-xs font-semibold text-success-soft-foreground">Salvo neste aparelho</p>
            ) : (
              <div className="text-sm text-warning-soft-foreground">
                <p role="alert">Não foi possível salvar neste aparelho. Seu pedido está disponível nesta visita.</p>
                <Button type="button" size="sm" variant="outline" onClick={() => {
                  const storage = browserCartStorage();
                  patchStoredCart(storage, cartKey, {});
                  if (isStoredCartSaved(storage, cartKey)) {
                    tituloDoPedido.current?.focus();
                    anunciar("Salvo neste aparelho");
                  } else {
                    anunciar("Não foi possível salvar neste aparelho");
                  }
                }}>
                  Tentar salvar de novo
                </Button>
              </div>
            )
          ) : null}
          <p className="text-xs text-muted-foreground">
            {formatNumber(lines.length)} {lines.length === 1 ? "item" : "itens"} · {formatNumber(totalQuantity)} peças
          </p>
        </div>
        <div className="flex items-center gap-1">
          <Button type="button" variant="ghost" size="sm" className="cursor-pointer" onClick={onToggleExpanded}>
            {expanded ? "Recolher" : "Tela cheia"}
          </Button>
          <button
            type="button"
            className={cn(
              "flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-muted max-md:h-11 max-md:w-11",
              isSubmitting && "opacity-45 hover:bg-transparent",
            )}
            // O pedido que vai para a Dutelog segura o painel: aria-disabled, nunca disabled.
            aria-disabled={isSubmitting || undefined}
            onClick={() => {
              if (!isSubmitting) onClose();
            }}
            aria-label="Fechar pedido"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
      {expanded ? (
        <div className="grid min-h-0 flex-1 md:grid-cols-[minmax(0,1fr)_360px]">
          <div className="flex min-h-0 flex-col md:border-r md:border-border/60">{list}</div>
          <div className="overflow-y-auto">{form}</div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div className="flex max-h-[45vh] min-h-[120px] flex-col">{list}</div>
          <div className="border-t border-border/60">{form}</div>
        </div>
      )}
    </div>
  );
}

type ProductDetailProps = {
  product: StockProduct;
  /** A família do produto, a mesma do card: com mais de um tamanho, o detalhe mostra os botões. */
  family?: Family<StockProduct> | null;
  cart: Record<string, number>;
  /** Montando o evento: "No evento", o contador do evento, a ação dele e a confirmação "{n} peças no evento". */
  evento?: ModoEvento;
  draftQuantity: number;
  /** Sem uso desde a parte 13f: a espera da ação é por produto (`AcoesDosProdutos`). */
  isPending?: boolean;
  /** Quantas peças este painel acabou de pôr no pedido (no modo, de gravar no evento); sem nada, a confirmação não aparece. */
  adicionado?: number | null;
  onClose: () => void;
  onDraftQuantityChange: (quantity: number) => void;
  onAdd: () => void;
  onSelectVariant?: (product: StockProduct) => void;
  /** O "Ver pedido" da confirmação; no modo, o "Ver itens do evento". */
  onOpenCart?: () => void;
  onReplenish: () => void;
  onArchive: () => void;
  /** As datas de entrada do item (FIFO por data, parte 5); sem elas, a seção não aparece. */
  datasDeEntrada?: readonly DataDeEntrada[];
  /** A leitura das datas: lendo e na falha, a seção fica, com a espera ou a falha (parte 13f). */
  leituraDasDatas?: LeituraDasDatas;
};

/**
 * O detalhe com as datas de entrada do item, lidas quando o painel abre. Lendo
 * e na falha, a seção fica, com a espera ou a falha e a nova tentativa: antes,
 * ela sumia nos dois, e a falha parecia o item sem data (parte 13f). Só no
 * produto que tem peça nas prateleiras: o zerado não tem data, e a seção dele
 * não nasce lendo para sumir na chegada.
 */
function ProductDetailWithDates(props: ProductDetailProps) {
  const queryClient = useQueryClient();
  const { stock, accessKey } = usePortalStock();
  const chave = accessKey ? ["client-stock-dates", accessKey, stock?.id, props.product.sku] as const : ["client-stock-dates", props.product.sku] as const;
  const leitura = useQuery({
    queryKey: chave,
    enabled: Boolean(stock),
    queryFn: () => buscarDatasDeEntrada(props.product.sku, stock!.id),
    staleTime: 60_000,
  });
  // A nova tentativa sem dado fica na falha, com "Tentando de novo…" e o foco no botão.
  const datas = useLeituraComFalha(leitura);
  return (
    <ProductDetailPanel
      {...props}
      datasDeEntrada={leitura.data ?? []}
      leituraDasDatas={
        // O produto sem peça na prateleira não tem data: a seção não nasce lendo para sumir na chegada.
        podeTerDatas(props.product)
          ? {
              lendo: datas.isLoading,
              falhou: datas.isError && !leitura.data,
              tentando: leitura.isFetching,
              onTentar: () => leitura.refetch(),
              onTentarDoZero: () => void relerDoZero(queryClient, [chave]),
            }
          : undefined
      }
    />
  );
}

/**
 * O produto pode ter datas de entrada: há peça nas prateleiras, livre ou
 * reservada (as datas são só das prateleiras, e o RECEBIMENTO e a EXPEDICAO
 * ficam de fora; functions/wms/src/domain/datas-do-estoque.ts). O zerado e o
 * que só está em recebimento não têm: a seção deles não aparece lendo.
 */
export function podeTerDatas(product: Pick<StockProduct, "available" | "reserved" | "receiving" | "total">): boolean {
  return (product.available > 0 || product.reserved > 0) && product.total > product.receiving;
}

/**
 * O detalhe do produto no painel lateral (docs/mockups/PortalDetalhe*.dc.html,
 * aprovados em 04/11/2026): o cabeçalho numa linha, o corpo que rola e o
 * rodapé com a ação, sempre à vista, em qualquer altura de tela.
 */
export function ProductDetailPanel({
  product,
  family = null,
  cart,
  evento,
  draftQuantity,
  adicionado = null,
  onClose,
  onDraftQuantityChange,
  onAdd,
  onSelectVariant,
  onOpenCart,
  onReplenish,
  onArchive,
  datasDeEntrada = [],
  leituraDasDatas,
}: ProductDetailProps) {
  // A confirmação do que o painel pôs no pedido (no modo, do que gravou no evento), dita pelo Anunciador, a região
  // viva da tela (parte 13f).
  const anunciar = useAnuncio();
  const confirmacao = adicionado ? (evento ? pecasNoEvento(adicionado) : pecasAdicionadas(adicionado)) : null;
  useEffect(() => (confirmacao ? anunciar(confirmacao) : undefined), [confirmacao, anunciar]);
  // No modo, a gravação do evento segura o detalhe: o X fica travado, como o Esc e o toque fora (parte 13a), e só o
  // ícone dele esmaece, com o anel do foco cheio.
  const { className: classeDoFechar, ...fechar } = useFecharTravado(onClose, { soOIcone: true });
  const tamanhoId = useId();
  const noEventoDoTamanho = evento?.noEvento[product.sku] ?? 0;
  const liveAvailable = liveAvailableForProduct(product, cart);
  const status = productStatus(product, liveAvailable);
  const showPhysicalTotal = product.total > product.available;
  // Montando o evento, o zerado que está no evento muda no evento, sem a reposição nem o arquivar no rodapé: o aviso
  // de sem saldo, que manda usar os dois, não aparece. O de "em recebimento" fica.
  const avisoDoProduto = avisoDoDetalhe(product, liveAvailable);
  const aviso = evento && (noEventoDoTamanho > 0 || RESERVA_POR_PERIODO) && avisoDoProduto?.tom === "semSaldo" ? null : avisoDoProduto;
  const variants = family && family.variants.length > 1 ? family.variants : null;
  // Com os botões de tamanho, o nome da família (o escolhido está nos botões); senão, o da variação escolhida.
  const title = tituloDaFamilia(product, variants);
  const gender = generoDaFamilia(product, variants);
  // O tamanho sem foto mostra a foto da família, como o card.
  const visual = product.photoUrl
    ? product
    : { ...product, photoUrl: family?.variants.find((entry) => entry.item.photoUrl)?.item.photoUrl ?? null };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-card">
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border py-3 pl-5 pr-3">
        <p className="font-semibold leading-6 text-foreground">Detalhe do produto</p>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn("cursor-pointer text-muted-foreground", classeDoFechar)}
          {...fechar}
          aria-label="Fechar detalhe"
        >
          <X className="h-4 w-4" />
        </Button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-5">
        <ProductVisual product={visual} status={status} large />

        <div>
          <p className="text-xs font-medium uppercase tracking-normal text-muted-foreground">
            {product.clientCode}
          </p>
          <h2 className="mt-1 text-xl font-semibold leading-7 text-foreground">
            {title}
          </h2>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-border bg-card px-3 py-1 text-xs text-muted-foreground">
              {productType(product)}
            </span>
            {gender ? <GenderChip gender={gender} /> : null}
            <StockBadge status={status} />
          </div>
        </div>

        {variants ? (
          <div>
            <p id={tamanhoId} className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Tamanho
            </p>
            <VariantButtons
              variants={variants}
              noPeriodo={Boolean(evento && RESERVA_POR_PERIODO)}
              selectedKey={product.key}
              onSelect={(variant) => onSelectVariant?.(variant)}
              labelledBy={tamanhoId}
              large
            />
          </div>
        ) : null}

        <div className="grid grid-cols-2 gap-3">
          <StockFact
            label={evento ? (RESERVA_POR_PERIODO ? "Disponível hoje" : "Disponível para pedido") : "Disponível em estoque"}
            value={formatNumber(product.available)}
          />
          {evento && <SaldoNoPeriodo sku={product.sku} />}
          <StockFact
            label={evento ? "No evento" : "No carrinho"}
            value={formatNumber(evento ? noEventoDoTamanho : (cart[product.key] ?? 0))}
          />
          {product.receiving > 0 ? (
            <StockFact
              label="Em recebimento"
              value={formatNumber(product.receiving)}
            />
          ) : null}
          {product.reserved > 0 ? (
            <StockFact
              label="Reservado"
              value={formatNumber(product.reserved)}
            />
          ) : null}
          {showPhysicalTotal ? (
            <StockFact
              label="Total físico"
              value={formatNumber(product.total)}
            />
          ) : null}
        </div>

        <DatasDeEntrada datas={datasDeEntrada} leitura={leituraDasDatas} />

        {aviso ? (
          <div
            data-testid="detalhe-aviso"
            className={cn("flex items-start gap-3 rounded-lg border px-4 py-3.5 text-sm leading-6", avisoTone[aviso.tom])}
          >
            <aviso.icone className="mt-1 h-4 w-4 shrink-0" aria-hidden="true" />
            <p>{aviso.texto}</p>
          </div>
        ) : null}
      </div>

      <div data-testid="detalhe-rodape" className="@container shrink-0 border-t border-border bg-card px-5 py-4">
        {/* A confirmação à vista; o leitor de tela a ouve pelo Anunciador, a região viva da tela (parte 13f). */}
        <div
          className={cn(
            "flex items-center justify-between gap-3",
            adicionado
              ? "mb-3 rounded-lg border border-success-soft-border bg-success-soft px-3 py-1 text-success-soft-foreground"
              : null,
          )}
        >
          <p data-testid="detalhe-adicionado" className="flex items-center gap-2 text-sm font-semibold">
            {confirmacao ? (
              <>
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                {confirmacao}
              </>
            ) : null}
          </p>
          {adicionado && onOpenCart ? (
            <Button
              type="button"
              variant="link"
              size="sm"
              className="cursor-pointer font-semibold text-success-soft-foreground underline"
              onClick={onOpenCart}
            >
              {evento ? "Ver itens do evento" : "Ver pedido"}
            </Button>
          ) : null}
        </div>
        {/* O zerado que está no evento muda no evento como os outros; o zerado fora dele, a reposição. */}
        {product.available > 0 || noEventoDoTamanho > 0 || (evento && RESERVA_POR_PERIODO && !product.archived) ? (
          <div className="flex items-center gap-3">
            <QuantityStepper
              label={productTitleWithSize(product)}
              value={draftQuantity}
              {...limitesDoContador(evento, liveAvailable)}
              onChange={onDraftQuantityChange}
            />
            {evento ? (
              <AcaoDoEvento
                // Um botão por tamanho e por edição, como no cartão.
                key={chaveDaAcaoDoEvento(evento.idDaEdicao, product)}
                product={product}
                evento={evento}
                className="min-h-11 min-w-0 flex-1 cursor-pointer"
                onClick={onAdd}
              />
            ) : (
              <Button
                type="button"
                className="min-h-11 min-w-0 flex-1 cursor-pointer"
                disabled={liveAvailable <= 0 || draftQuantity <= 0}
                onClick={onAdd}
              >
                <ShoppingCart className="h-4 w-4" />
                Adicionar ao pedido
              </Button>
            )}
          </div>
        ) : (
          <ZeroStockActions
            chave={product.key}
            archived={product.archived}
            onReplenish={onReplenish}
            onArchive={onArchive}
          />
        )}
      </div>
    </div>
  );
}

/** A confirmação do que o detalhe acabou de pôr no pedido. */
function pecasAdicionadas(quantidade: number) {
  return quantidade === 1
    ? "1 peça adicionada ao pedido"
    : `${formatNumber(quantidade)} peças adicionadas ao pedido`;
}

/** A confirmação do que o detalhe acabou de gravar no evento. */
function pecasNoEvento(quantidade: number) {
  return quantidade === 1 ? "1 peça no evento" : `${formatNumber(quantidade)} peças no evento`;
}

/**
 * A ação do evento no cartão, na linha e no detalhe (docs/mockups/EventosPortalEstoque.dc.html): "Adicionar ao
 * evento" no SKU novo (o primário, com o +) e "Alterar no evento" no que já está (o contorno), sempre ativo, como na
 * prancha: com o contador igual ao do evento, o toque não grava e diz "No evento" (quem decide é o `onClick`). A
 * espera é a do produto na edição aberta (`AcoesDosProdutos`, ação "evento", `chaveDaAcaoDoEvento`), com "Gravando no
 * evento…" e "No evento". A lista em vigor já leva o SKU no toque: o rótulo e a cor do toque ficam até a ação voltar
 * ao repouso, e "Adicionar ao evento" não vira "Alterar no evento" no meio da espera. Tirar do evento é só no painel.
 */
function AcaoDoEvento({
  product,
  evento,
  size,
  className,
  onClick,
}: {
  product: StockProduct;
  evento: ModoEvento;
  size?: "sm";
  className?: string;
  onClick: () => void;
}) {
  const acoes = useContext(AcoesDosProdutos);
  const estado = acoes?.estado(chaveDaAcaoDoEvento(evento.idDaEdicao, product), "evento") ?? "repouso";
  const noEventoAgora = evento.noEvento[product.sku] ?? 0;
  const doToque = useRef(noEventoAgora > 0);
  if (estado === "repouso") doToque.current = noEventoAgora > 0;
  const alterar = doToque.current;
  return (
    <BotaoDeAcao
      type="button"
      size={size}
      variant={alterar ? "outline" : "default"}
      className={className}
      estado={estado}
      icone={alterar ? undefined : <Plus className="h-4 w-4" aria-hidden="true" />}
      rotulo={alterar ? "Alterar no evento" : "Adicionar ao evento"}
      andamento="Gravando no evento…"
      sucesso="No evento"
      onClick={onClick}
    />
  );
}

function ProductVisual({
  product,
  status,
  large = false,
  compact = false,
  inCart = 0,
  noEvento = 0,
  gender = null,
}: {
  product: StockProduct;
  status: ReturnType<typeof productStatus>;
  large?: boolean;
  compact?: boolean;
  inCart?: number;
  /** Montando o evento: as peças da família no evento, no selo sobre a foto. */
  noEvento?: number;
  gender?: ProductGender | null;
}) {
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  const photoUrl = product.photoUrl && product.photoUrl !== brokenUrl ? product.photoUrl : null;
  const initials = product.category.slice(0, 2).toUpperCase();

  // No detalhe: a foto inteira num quadro mais baixo, sem selo por cima (o
  // selo da situação fica uma vez, na linha do tipo). Sem foto, o quadro menor
  // com a sigla e o tipo (docs/mockups/PortalDetalheSemSaldo.dc.html).
  if (large) {
    return photoUrl ? (
      <div
        data-testid="detalhe-foto"
        className="flex h-[200px] items-center justify-center overflow-hidden rounded-lg border border-border bg-card p-3"
      >
        <img
          src={photoUrl}
          onError={() => setBrokenUrl(photoUrl)}
          alt={productTitle(product)}
          loading="lazy"
          className="h-full w-full object-contain"
        />
      </div>
    ) : (
      <div
        data-testid="detalhe-foto"
        role="img" aria-label={`${productTitle(product)} sem foto disponível`}
        className="flex h-[132px] flex-col items-center justify-center gap-1.5 rounded-lg border border-border bg-muted text-muted-foreground"
      >
        <span className="flex h-12 w-12 items-center justify-center rounded-lg border border-border bg-card text-sm font-extrabold text-foreground">
          {initials || "BT"}
        </span>
        <span className="text-sm font-medium">{product.category}</span>
      </div>
    );
  }

  // Situação à esquerda e gênero à direita, numa faixa só: não se sobrepõem
  // nem no cartão mais estreito.
  const badges = (
    <div
      className={cn(
        "absolute flex flex-wrap items-start gap-2",
        compact ? "inset-x-3 top-3" : "inset-x-4 top-4",
      )}
    >
      <StockBadge status={status} compact={compact} inCart={inCart} noEvento={noEvento} />
      {gender ? <GenderChip gender={gender} onPhoto className="ml-auto" /> : null}
    </div>
  );

  // Foto real tirada pelo operador na entrada; sem foto, mantém o
  // placeholder atual.
  if (photoUrl) {
    return (
      <div className="relative overflow-hidden border-b border-border bg-muted">
        <img
          src={photoUrl}
          onError={() => setBrokenUrl(photoUrl)}
          alt={productTitle(product)}
          loading="lazy"
          className={cn("w-full object-cover", compact ? "h-[104px]" : "h-[170px]")}
        />
        {badges}
      </div>
    );
  }

  return (
    <div className="relative overflow-hidden border-b border-border bg-muted">
      <div
        className={cn(
          "absolute inset-0 opacity-80",
          "bg-[radial-gradient(circle_at_top_left,#EDF5F2_0%,transparent_36%),radial-gradient(circle_at_bottom_left,#F5F2E9_0%,transparent_42%),radial-gradient(circle_at_top_right,#EEF4F8_0%,transparent_34%)]",
        )}
      />
      <div role="img" aria-label={`${productTitle(product)} sem foto disponível`}
        className={cn(
          "relative flex flex-col items-center justify-center gap-3 p-6 text-center",
          compact ? "min-h-[104px] p-4" : "min-h-[170px]",
        )}
      >
        <div
          className={cn(
            "flex items-center justify-center border border-border bg-card text-primary-texto",
            compact ? "h-12 w-12 rounded-lg" : "h-20 w-20 rounded-lg",
          )}
        >
          <Package
            className={compact ? "h-5 w-5" : "h-8 w-8"}
            aria-hidden="true"
          />
        </div>
        {!compact ? (
          <div className="space-y-1">
            <p className="text-xs font-medium uppercase tracking-normal text-muted-foreground">
              {initials || "BT"}
            </p>
            <p className="max-w-[220px] text-sm font-medium leading-5 text-foreground">
              {product.category}
            </p>
          </div>
        ) : null}
      </div>
      {badges}
    </div>
  );
}

/**
 * O contador e a ação da linha da Lista. Com a liberação dos Eventos, um div: no modo, a pilha (o contador em cima da
 * ação, como no cartão: lado a lado, a ação do evento, mais larga que o "Adicionar", estourava a tabela em 1366 e
 * 1440 px); fora dele, `display: contents`, que não muda o desenho. É o mesmo elemento com o modo abrindo ou
 * fechando: o contador não nasce de novo, e o foco nele fica. Sem a liberação, o Fragment de sempre.
 */
function AcoesDaLinhaDaLista({ empilhadas, children }: { empilhadas: boolean; children: ReactNode }) {
  if (!EVENTOS_LIBERADO) return <>{children}</>;
  return <div className={empilhadas ? "flex flex-col items-end gap-2" : "contents"}>{children}</div>;
}

function ZeroStockActions({
  chave,
  compact = false,
  empilhadas = false,
  archived = false,
  onReplenish,
  onArchive,
}: {
  /** O produto (a chave dele), para a espera ser só dele (`AcoesDosProdutos`). */
  chave: string;
  compact?: boolean;
  /** Na Lista do modo do evento: as duas ações, compactas, uma embaixo da outra, na largura da pilha. */
  empilhadas?: boolean;
  archived?: boolean;
  onReplenish: () => void;
  onArchive: () => void;
}) {
  // Cada produto espera a própria ação, com o gerúndio no botão aos 300 ms; a outra ação dele trava no código
  // (aria-disabled), nunca disabled, e os outros produtos ficam livres (carregamento v2, parte 13f).
  const acoes = useContext(AcoesDosProdutos);
  const repor = acoes?.estado(chave, "restock") ?? "repouso";
  const arquivo = acoes?.estado(chave, "archive") ?? "repouso";
  const ocupado = acoes?.ocupada(chave) ?? false;
  // Fora do card, no rodapé do detalhe: lado a lado quando o painel tem
  // largura (@sm, pelo @container do rodapé), um embaixo do outro no celular.
  return (
    <div
      className={cn(
        "grid gap-2",
        compact ? (empilhadas ? "grid-cols-1" : "grid-cols-2") : "grid-cols-1 @sm:grid-cols-2",
      )}
    >
      <BotaoDeAcao
        variant="outline"
        size={compact ? "sm" : "default"}
        // No celular, a ação da linha tem 48 px (seção 7); no detalhe, 44.
        className={cn("cursor-pointer", compact ? "max-md:min-h-12" : "min-h-11")}
        estado={repor}
        icone={<Truck className="h-4 w-4" aria-hidden="true" />}
        rotulo="Avisar reposição"
        andamento="Avisando…"
        sucesso="Avisado"
        bloqueado={ocupado && repor === "repouso"}
        onClick={onReplenish}
      />
      <BotaoDeAcao
        variant="ghost"
        size={compact ? "sm" : "default"}
        className={cn("cursor-pointer text-muted-foreground", compact ? "max-md:min-h-12" : "min-h-11")}
        estado={arquivo}
        icone={<Archive className="h-4 w-4" aria-hidden="true" />}
        rotulo={archived ? "Devolver à vitrine" : "Arquivar"}
        andamento={archived ? "Devolvendo…" : "Arquivando…"}
        sucesso={archived ? "Devolvido" : "Arquivado"}
        bloqueado={ocupado && arquivo === "repouso"}
        onClick={onArchive}
      />
    </div>
  );
}

function ViewModeButton({
  active,
  icon: Icon,
  label,
  onClick,
}: {
  active: boolean;
  icon: LucideIcon;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "flex h-10 cursor-pointer items-center gap-2 rounded-md px-3 text-sm transition",
        active
          ? "bg-card text-primary-texto"
          : "text-muted-foreground hover:bg-card",
      )}
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
      {label}
    </button>
  );
}

function FilterChip({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <UiChip selected={active} onClick={onClick} className="shrink-0 max-md:min-h-11">
      {label}
    </UiChip>
  );
}

/** O em recebimento na lista: em destaque quando há peça chegando (mockup PortalEstoqueRecebimento). */
function ReceivingQuantity({ quantity }: { quantity: number }) {
  if (quantity <= 0) return <span className="text-muted-foreground">{formatNumber(0)}</span>;
  return (
    <span className="inline-flex items-center rounded-md border border-info-soft-border bg-info-soft px-2 py-0.5 font-semibold text-info-soft-foreground">
      {formatNumber(quantity)}
    </span>
  );
}

function StockFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-border bg-card p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 break-words text-sm font-semibold leading-5 text-foreground">
        {value}
      </p>
    </div>
  );
}

function StockBadge({
  status,
  compact = false,
  inCart = 0,
  noEvento = 0,
}: {
  status: ReturnType<typeof productStatus>;
  compact?: boolean;
  inCart?: number;
  /** Montando o evento: as peças no evento, no selo do pedido com o check (a prancha EventosPortalEstoque). */
  noEvento?: number;
}) {
  // Etiqueta só quando importa; "Disponível" em todo card era ruído.
  const size = compact ? "px-2 py-0.5 text-xs" : "px-2.5 py-1 text-xs";
  if (noEvento > 0) {
    return (
      <span className={cn("inline-flex items-center gap-1 rounded-md bg-primary font-semibold text-white shadow-sm", size)}>
        <Check className="h-3.5 w-3.5" aria-hidden="true" />
        {`No evento · ${formatNumber(noEvento)}`}
      </span>
    );
  }
  if (inCart > 0) {
    return (
      <span className={cn("inline-flex items-center gap-1 rounded-md bg-primary font-semibold text-white shadow-sm", size)}>
        <ShoppingCart className="h-3.5 w-3.5" />
        {formatNumber(inCart)} no carrinho
      </span>
    );
  }
  if (status === "zero") {
    return (
      <span className={cn("inline-flex items-center gap-1 rounded-md bg-card font-semibold text-destructive-soft-foreground shadow-sm", size)}>
        <AlertTriangle className="h-3.5 w-3.5" />
        Sem saldo
      </span>
    );
  }
  if (status === "receiving") {
    return (
      <span className={cn("inline-flex items-center gap-1 rounded-md bg-card font-semibold text-info-soft-foreground shadow-sm", size)}>
        <PackageOpen className="h-3.5 w-3.5" aria-hidden="true" />
        Em recebimento
      </span>
    );
  }
  if (status === "low") {
    // O ícone de queda, não o brilho da IA: o selo é regra do mínimo, não sugestão do agente.
    return (
      <span className={cn("inline-flex items-center gap-1 rounded-md bg-card font-semibold text-warning-soft-foreground shadow-sm", size)}>
        <TrendingDown className="h-3.5 w-3.5" />
        Baixo estoque
      </span>
    );
  }
  return null;
}

const genderChips: Record<ProductGender, { short: string; label: string; className: string }> = {
  feminino: {
    short: "FEM",
    label: "Feminino",
    className: "border-gender-fem-soft-border bg-gender-fem-soft text-gender-fem-soft-foreground",
  },
  masculino: {
    short: "MASC",
    label: "Masculino",
    className: "border-gender-masc-soft-border bg-gender-masc-soft text-gender-masc-soft-foreground",
  },
};

/**
 * Gênero do produto em cor, para não depender de ler o nome
 * (docs/mockups/PortalEstoqueGenero.dc.html, opção A). Sobre a foto leva a
 * sombra do selo de situação; na linha do tipo, na lista e no detalhe, não.
 */
function GenderChip({
  gender,
  onPhoto = false,
  className,
}: {
  gender: ProductGender;
  onPhoto?: boolean;
  className?: string;
}) {
  const chip = genderChips[gender];
  return (
    <span
      title={chip.label}
      className={cn(
        "inline-flex shrink-0 items-center rounded-md border px-1.5 text-xs font-bold uppercase tracking-wide",
        onPhoto ? "h-6 shadow-sm" : "h-5",
        chip.className,
        className,
      )}
    >
      <span aria-hidden="true">{chip.short}</span>
      <span className="sr-only">{chip.label}</span>
    </span>
  );
}

/** Aplica o rascunho uma vez, quando o estoque já carregou. */
function DraftLoader({ products, onLoad }: { products: StockProduct[]; onLoad: (products: StockProduct[]) => void }) {
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    onLoad(products);
  }, [products, onLoad]);
  return null;
}

function filterProducts({
  products,
  cart,
  searchTerm,
  categoryFilters,
  stockFilter,
  noEvento = {},
  naEspera,
}: {
  products: StockProduct[];
  cart: Record<string, number>;
  searchTerm: string;
  categoryFilters: string[];
  stockFilter: StockFilter;
  /** A quantidade de cada SKU na lista em vigor do evento (montando o evento); sem o modo, vazia. */
  noEvento?: Readonly<Record<string, number>>;
  /** Em "Fora do evento", o produto que já está no evento e fica na tela: o tocado, enquanto a ação dele não volta ao repouso. */
  naEspera?: (product: StockProduct) => boolean;
}) {
  const query = normalizeSlug(searchTerm);

  return products.filter((product) => {
    const isArchived = product.archived;
    if (stockFilter === "arquivados") {
      if (!isArchived) return false;
    } else if (isArchived) {
      return false;
    }

    if (categoryFilters.length > 0 && !categoryFilters.includes(typeValue(product))) {
      return false;
    }

    const liveAvailable = liveAvailableForProduct(product, cart);
    if (stockFilter === "disponiveis" && liveAvailable <= 0) return false;
    if (stockFilter === "baixo" && !isLowStock(product, liveAvailable)) {
      return false;
    }
    if (stockFilter === "zerado" && product.available > 0) return false;
    const estaNoEvento = (noEvento[product.sku] ?? 0) > 0;
    if (stockFilter === "no_evento" && !estaNoEvento) return false;
    if (stockFilter === "fora_do_evento" && estaNoEvento && !naEspera?.(product)) return false;

    if (!query) return true;
    // O nome com o tamanho que a tela mostra também conta: depois da limpeza
    // dos nomes, "preto xg" continua achando a polo preta XG.
    return normalizeSlug(
      [
        product.clientCode,
        product.clientItemCode,
        product.name,
        productTitleWithSize(product),
        product.category,
      ]
        .filter(Boolean)
        .join(" "),
    ).includes(query);
  });
}

/**
 * O lugar do foco quando o produto tocado sai da tela com o botão ("Fora do evento", quando a ação do evento volta ao
 * repouso; "No evento", na recusa por conflito): o primeiro controle do cartão que segue na tela (a família com outro
 * tamanho fora do evento) ou, sem ele, o do cartão ou da linha que ficou no lugar, a seguinte e, sem ela, a anterior.
 * Esse controle abre o detalhe e não grava: o Enter repetido não põe outro produto no evento. Sem nenhum (o último da
 * lista), o `semVizinho`, a barra do catálogo: os vizinhos do botão na ordem do Tab seriam os da coluna "Itens do
 * evento", que abaixo do xl está escondida, e o foco num elemento sem caixa fica no body. Lido quando ele sai.
 */
function lugarDoProdutoQueSai(tocado: HTMLElement, semVizinho: () => HTMLElement | null): () => HTMLElement | null {
  const lugar = tocado.closest<HTMLElement>('[data-testid="stock-card"], tr');
  const candidatos = [lugar, lugar?.nextElementSibling, lugar?.previousElementSibling];
  return () => {
    for (const candidato of candidatos) {
      if (!(candidato instanceof HTMLElement) || !candidato.isConnected) continue;
      const controle = candidato.querySelector<HTMLElement>("button, a[href]");
      if (podeReceberFoco(controle)) return controle;
    }
    return semVizinho();
  };
}

/**
 * Na tela e desenhado: pode receber o foco (podeReceberFoco) e nem ele nem quem o contém tem `display: none` (o "hidden
 * md:block" do "Filtrar por saldo" da barra e o "md:hidden" do "Filtros" do celular, cada um do seu lado do md). O
 * `focus()` num elemento sem caixa não faz nada, e o foco fica no body.
 */
function estaAVista(elemento: HTMLElement | null | undefined): elemento is HTMLElement {
  if (!podeReceberFoco(elemento)) return false;
  const janela = elemento.ownerDocument.defaultView;
  for (let no: Element | null = elemento; no && janela; no = no.parentElement) {
    if (janela.getComputedStyle(no).display === "none") return false;
  }
  return true;
}

function sortProducts(
  products: StockProduct[],
  cart: Record<string, number>,
  sortMode: StockSort,
) {
  return [...products].sort((left, right) => {
    if (sortMode === "maior-saldo") {
      return (
        liveAvailableForProduct(right, cart) -
          liveAvailableForProduct(left, cart) ||
        left.name.localeCompare(right.name, "pt-BR")
      );
    }

    if (sortMode === "menor-saldo") {
      return (
        liveAvailableForProduct(left, cart) -
          liveAvailableForProduct(right, cart) ||
        left.name.localeCompare(right.name, "pt-BR")
      );
    }

    if (sortMode === "nome") {
      // Depois do passo 3 os tamanhos de uma família têm o mesmo nome: PP, P, M, G… em ordem.
      return (
        left.name.localeCompare(right.name, "pt-BR") ||
        ordemDoTamanho(tamanhoDoCodigo(left.clientItemCode ?? left.clientCode)) -
          ordemDoTamanho(tamanhoDoCodigo(right.clientItemCode ?? right.clientCode))
      );
    }

    return (
      liveAvailableForProduct(right, cart) -
        liveAvailableForProduct(left, cart) ||
      left.name.localeCompare(right.name, "pt-BR")
    );
  });
}

function getCartLines(
  cart: Record<string, number>,
  productByKey: Map<string, StockProduct>,
) {
  return Object.entries(cart).flatMap<CartLine>(([key, quantity]) => {
    const product = productByKey.get(key);
    if (!product || quantity <= 0) return [];
    return [{ product, quantity: Math.min(quantity, product.available) }];
  });
}

function buildCartRequestItems(lines: CartLine[]) {
  return lines.flatMap<CreateClientRequestItem>((line) =>
    allocateCartLine(line.product, line.quantity),
  );
}

function allocateCartLine(product: StockProduct, quantity: number) {
  const allocations: CreateClientRequestItem[] = [];
  let remaining = quantity;

  const sources = [...product.sources].sort(
    (left, right) =>
      inventoryItemAvailable(right) - inventoryItemAvailable(left),
  );

  for (const source of sources) {
    if (remaining <= 0) break;
    const sourceAvailable = inventoryItemAvailable(source);
    if (sourceAvailable <= 0) continue;
    const allocatedQuantity = Math.min(remaining, sourceAvailable);
    allocations.push({
      sku_code: product.sku,
      client_item_code:
        firstText(source.client_item_code, product.clientItemCode) ?? undefined,
      product_name: product.name,
      location_id: source.location_id ?? undefined,
      quantity: allocatedQuantity,
    });
    remaining -= allocatedQuantity;
  }

  return allocations;
}

function buildReplenishmentRequest(
  product: StockProduct,
): CreateClientRequestPayload {
  return {
    // Mensagem para a Dutelog, não aviso de chegada: antes virava um
    // "recebimento" de 1 peça que aparecia como entrega avisada e na fila
    // do armazém sem nada para chegar.
    type: "suporte",
    priority: "normal",
    title: `Reposição: ${productTitleWithSize(product)} (${product.clientCode})`,
    description: [
      `O item ${product.clientCode} está sem saldo e precisa de reposição.`,
      "Quando o fornecedor tiver data, avise a entrega pelo portal.",
    ].join(" "),
    items: [],
  };
}

/** Documentos de client_inventory do produto (um por SKU/projeção). */
function archiveIds(product: StockProduct) {
  return [...new Set(product.sources.map((source) => String(source.id ?? "")).filter(Boolean))];
}

async function setItemArchived(inventoryId: string, archived: boolean, stockId: string) {
  const response = await fetch(`/api/client/inventory/${encodeURIComponent(inventoryId)}/archive`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ archived, stock_id: stockId }),
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as { message?: string };
    throw new Error(payload.message || "Não foi possível arquivar.");
  }
}

function liveAvailableForProduct(
  product: StockProduct,
  cart: Record<string, number>,
) {
  return Math.max(0, product.available - (cart[product.key] ?? 0));
}

/**
 * O número do contador. No pedido, até o disponível, e 0 no zerado. No evento, o rascunho, senão o que está no
 * evento, senão 1, sempre de 1 a LIMITES.quantidade: o saldo não corta (a falta aparece no painel e no envio) e o
 * zerado que está no evento não zera.
 */
function draftQuantityForProduct(
  product: StockProduct,
  cart: Record<string, number>,
  draftQuantities: Record<string, number>,
  evento?: ModoEvento,
) {
  if (evento) return quantidadeDoContadorNoEvento(draftQuantities[product.key] ?? evento.noEvento[product.sku] ?? 1);
  const max = liveAvailableForProduct(product, cart);
  if (max <= 0) return 0;
  return clampQuantity(draftQuantities[product.key] ?? 1, max);
}

/** A quantidade inteira do evento, de 1 a LIMITES.quantidade. */
function quantidadeDoContadorNoEvento(quantidade: number) {
  const inteira = Math.floor(Number.isFinite(quantidade) ? quantidade : 1);
  return Math.min(LIMITES.quantidade, Math.max(1, inteira));
}

/** Os limites do contador: no evento, de 1 a LIMITES.quantidade, sem o corte pelo saldo; no pedido, até o disponível. */
function limitesDoContador(evento: ModoEvento | undefined, liveAvailable: number): { min?: number; max: number } {
  return evento ? { min: 1, max: LIMITES.quantidade } : { max: liveAvailable };
}

/** "disponíveis neste tamanho", e o singular com uma peça ("1 disponível neste tamanho"). */
function textoDoDisponivelNoCartao(disponivel: number, doTamanho: boolean) {
  const palavra = disponivel === 1 ? "disponível" : "disponíveis";
  return doTamanho ? `${palavra} neste tamanho` : palavra;
}

/** O fim da linha do disponível no modo: " · 300 no evento"; nada fora do evento. */
function quantosNoEvento(noEvento: number) {
  return noEvento > 0 ? ` · ${formatNumber(noEvento)} no evento` : "";
}

function productStatus(product: StockProduct, liveAvailable: number) {
  // Sem disponível, com peça chegando: o selo diz que está em recebimento.
  if (product.available <= 0) return product.receiving > 0 ? ("receiving" as const) : ("zero" as const);
  if (liveAvailable <= 0) return "cart" as const;
  if (isLowStock(product, liveAvailable)) return "low" as const;
  return "ok" as const;
}

function isLowStock(product: StockProduct, liveAvailable: number) {
  // Mesmo critério do Estoque interno: só com mínimo cadastrado na ficha.
  if (product.minimum === undefined) return false;
  return product.available > 0 && liveAvailable > 0 && liveAvailable <= product.minimum;
}

type AvisoDoDetalhe = {
  tom: "info" | "semSaldo" | "noPedido" | "baixo";
  icone: LucideIcon;
  texto: string;
};

const avisoTone: Record<AvisoDoDetalhe["tom"], string> = {
  info: "border-info-soft-border bg-info-soft text-info-soft-foreground",
  semSaldo: "border-destructive-soft-border bg-destructive-soft text-destructive-soft-foreground",
  noPedido: "border-success-soft-border bg-success-soft text-success-soft-foreground",
  baixo: "border-warning-soft-border bg-warning-soft text-warning-soft-foreground",
};

/**
 * O aviso do detalhe só quando informa algo, no tom e com o ícone da situação
 * (docs/mockups/PortalDetalheEstados.dc.html). São frases fixas por situação,
 * não sugestão do Agent Dute: sem o ícone da IA. Com saldo, nenhum aviso.
 */
function avisoDoDetalhe(product: StockProduct, liveAvailable: number): AvisoDoDetalhe | null {
  if (product.available <= 0 && product.receiving > 0) {
    return {
      tom: "info",
      icone: PackageOpen,
      texto: "Há peças deste produto em recebimento na Dutelog: entram no disponível para pedido depois da guarda.",
    };
  }

  if (product.available <= 0) {
    return {
      tom: "semSaldo",
      icone: AlertTriangle,
      texto: "Produto sem saldo disponível. Avise a Dutelog sobre a reposição ou arquive o produto; o histórico é preservado.",
    };
  }

  if (liveAvailable <= 0) {
    return {
      tom: "noPedido",
      icone: ShoppingCart,
      texto: "Todo o saldo disponível já está no carrinho. Ao enviar, a Dutelog separa, confere e entrega.",
    };
  }

  if (isLowStock(product, liveAvailable)) {
    return {
      tom: "baixo",
      icone: TrendingDown,
      texto: "Estoque baixo. Vale acompanhar a reposição antes de pedidos grandes.",
    };
  }

  return null;
}

function invalidateClientData(queryClient: ReturnType<typeof useQueryClient>) {
  return Promise.all([
    invalidarLeiturasDoPedido(queryClient),
    queryClient.invalidateQueries({ queryKey: ["warehouse-ops"] }),
    queryClient.invalidateQueries({ queryKey: ["ai-overview"] }),
  ]);
}
