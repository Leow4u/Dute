import { formatarDataInterna } from "@/lib/data-interna";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  Camera,
  ClipboardCheck,
  ImageOff,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Archive,
  X,
} from "lucide-react";
import { Link, useSearch } from "wouter";
import { StockSelect } from "@/components/estoques/stock-select";
import { stockItemsUrl, useCustomerStocks, useStockSkus } from "@/lib/wms/customer-stocks";
import { useAgendamentosDoEstoque, type AgendamentoDoEstoque } from "@/lib/wms/agendamentos-do-estoque";
import { RESERVA_POR_PERIODO } from "@/lib/eventos/reserva";
import { hrefDaFicha } from "@/lib/eventos/ficha";
import { WMS_ROLES } from "@/lib/modules";
import { ORIGINAL_STOCK_ID, rowsInStock, stockFromSearch, stockHref } from "@/lib/wms/stock-scope";

import { Button } from "@/components/ui/button";
import { Chip as FilterChip } from "@/components/ui/chip";
import { FilterGroup, FilterPanel } from "@/components/ui/filter-panel";
import { PageHeader } from "@/components/ui/page-header";
import { useIsDesktop } from "@/hooks/use-desktop";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  OpeningInventoryNotice,
  useOpeningInventorySession,
} from "@/features/warehouse-ops/opening-inventory-status";
import { ROTA_DA_ABERTURA } from "@/lib/opening-inventory";
import { contarOItem } from "@/lib/warehouse-ops/recontagem-por-caixa";
import { ROTULO_DO_MOVER, movimentoDoMover } from "@/lib/warehouse-ops/mover-caixa";
import { motivoDoMovimento, quemFezOMovimento } from "@/lib/reports";
import { type ProductPhoto, uploadProductPhoto } from "@/features/warehouse-ops/shared";
import { ProductPhotoStudio } from "@/features/warehouse-ops/product-photo-studio";
import { ProductPhotoManager } from "@/features/warehouse-ops/product-photo-manager";
import { ProgressoDasFotosDoProduto, useFotosDoProduto } from "@/features/warehouse-ops/fotos-enviando";
import { Spinner } from "@/components/ui/spinner";
import { GuardarDaAreaDialog } from "@/features/warehouse-ops/guardar-da-area";
import { photoContextFromRecord } from "@/features/warehouse-ops/photo-context";
import { useToast } from "@/hooks/use-toast";
import { useAppUser } from "@/lib/auth";
import {
  canAddItemPhotos,
  canOperateWarehouse,
  canWriteCatalog,
  humanApiError,
  canOpenAreaPutaway,
} from "@/lib/permissions";
import {
  buildStockItems,
  matchesFilter,
  matchesSearch,
  type StockFilter,
  type StockItem,
} from "@/lib/stock-items";
import { cn } from "@/lib/utils";
import { useAnuncio } from "@/lib/carregando/anunciador";
import { useEspera } from "@/lib/carregando/use-espera";
import Movements, { MovementModal } from "./movements";
import { DeleteSkuButton, SkuModal } from "./skus";
import { areaDePassagem, regraDoModelo, rotuloDaEtiqueta } from "@workspace/dominio";

import { desdeEmTexto, locaisValidos, type LocalComDatas } from "@/lib/datas-de-entrada";
import { FalhaDoClienteAtivo } from "@/components/layout/falha-do-cliente-ativo";
import { useActiveCustomer } from "@/lib/active-customer-context";
import { MEMORIA_LIBERADA } from "@/lib/liberacao";
import {
  caixasDoSku,
  dataDoRelogio,
  diasEmTexto,
  giroPorSku,
  hojeEmSaoPaulo,
  itemParadoLido,
  type CaixaParada,
  type GiroDoItem,
  type ItemParadoLido,
} from "@/lib/memoria/parados";
import { warehouseBoxFromRecord } from "@/lib/warehouse-boxes";
import { fetchWarehouseRows } from "@/lib/warehouse-rows";
import { erroDaResposta } from "@/lib/erro-da-resposta";
import { listaLida, useAtualizarLista } from "@/lib/carregando/use-atualizar-lista";
import { BarraDeEspera } from "@/components/ui/barra-de-espera";
import { CarregandoNaRegiao } from "@/components/ui/carregando-na-regiao";
import { FalhaNaLeitura } from "@/components/ui/erro-na-leitura";
import { useLeituraComFalha } from "@/lib/carregando/use-leitura-com-falha";
import { falhaDasLeituras } from "@/lib/carregando/falha-das-leituras";
import { BotaoAtualizar, LinhaDeEstado } from "@/components/ui/linha-de-estado";

type AnyRecord = Record<string, unknown>;

const numberFormatter = new Intl.NumberFormat("pt-BR");
const moneyFormatter = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  maximumFractionDigits: 0,
});
const unitMoneyFormatter = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});
async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) throw erroDaResposta(response.status, await response.text().catch(() => ""));
  return response.json() as Promise<T>;
}

const FILTERS: Array<{ value: StockFilter; label: string }> = [
  { value: "all", label: "Todos" },
  { value: "low", label: "Baixo" },
  { value: "reserved", label: "Reservados" },
  { value: "no-photo", label: "Sem foto" },
  { value: "zero", label: "Zerados" },
  // Os dias parado (parte 5.4c) só valem onde a memória roda.
  ...(MEMORIA_LIBERADA
    ? ([
        { value: "idle", label: "Parados" },
        { value: "no-turnover", label: "Sem giro" },
      ] as const)
    : []),
];

/** A linha de estado sob o título: o foco vai a ela quando o aviso no lugar da lista sai com ele. */
const ID_DA_LINHA = "estoque-linha-de-estado";

export default function Estoque() {
  const { code, isLoading, falhou, tentar } = useActiveCustomer();
  const linkedStock = stockFromSearch(useSearch(), code);
  if (falhou) return <FalhaDoClienteAtivo />;
  if (isLoading) return <CarregandoNaRegiao rotulo="Carregando o cliente…" continuaARota onTentar={() => void tentar()} />;
  return <EstoqueDoCliente key={code + ":" + linkedStock} initialStockId={linkedStock || ORIGINAL_STOCK_ID}/>;
}

function EstoqueDoCliente({ initialStockId }: { initialStockId: string }) {
  const queryClient = useQueryClient();
  const { user } = useAppUser();
  const role = user?.publicMetadata.role;
  const catalogWriter = canWriteCatalog(role);
  // O suporte consulta o Histórico sem registrar movimentação.
  const warehouseWriter = canOperateWarehouse(role);
  const desktop = useIsDesktop();
  // A lista é do cliente ativo; registro sem customer_code é da BTG.
  const { code: customerCode, active: activeCustomer } = useActiveCustomer();
  const [stockId, setStockId] = useState(initialStockId);
  const stocks = useCustomerStocks(customerCode);
  const [tab, setTab] = useState<"items" | "history">("items");
  const mostraAgenda = RESERVA_POR_PERIODO && stockId === ORIGINAL_STOCK_ID && tab === "items"
    && activeCustomer.profile.template.key === "uniformes" && Boolean(role && WMS_ROLES.includes(role));
  const agenda = useAgendamentosDoEstoque(customerCode, mostraAgenda);
  const leituraDaAgenda = useLeituraComFalha(agenda);
  const falhaDaAgenda = mostraAgenda && falhaDasLeituras([[agenda, leituraDaAgenda]]);
  const agendaPorSku = useMemo(() => {
    const porSku = new Map<string, AgendamentoDoEstoque[]>();
    if (!mostraAgenda) return porSku;
    for (const entrada of agenda.data?.items ?? []) {
      const entradas = porSku.get(entrada.sku_code) ?? [];
      entradas.push(entrada);
      porSku.set(entrada.sku_code, entradas);
    }
    return porSku;
  }, [agenda.data, mostraAgenda]);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<StockFilter>(() => {
    if (typeof window === "undefined") return "all";
    const value = new URLSearchParams(window.location.search).get("filtro");
    return FILTERS.some((option) => option.value === value)
      ? (value as StockFilter)
      : "all";
  });
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const scope = { customerCode, stockId };
  const skus = useStockSkus(true, scope);
  const balances = useQuery({
    queryKey: ["stock-balances", "estoque", "all-pages", customerCode, stockId],
    queryFn: async () => ({ items: await fetchWarehouseRows<AnyRecord>(stockItemsUrl("stock-balances", scope)) }),
    refetchInterval: 120_000,
  });
  const products = useQuery({
    queryKey: ["estoque", "products", "all-pages", customerCode, stockId],
    queryFn: async () => ({ items: await fetchWarehouseRows<AnyRecord>(stockItemsUrl("products", scope)) }),
    refetchInterval: 300_000,
  });
  // Os dias parado do cliente ativo: o item que a rotina do núcleo grava e as
  // caixas, com a regra do modelo dele (parte 5.4c).
  const stockAge = useQuery({
    queryKey: ["stock-age", customerCode],
    queryFn: () => fetchJson<{ items: AnyRecord[] }>(`/api/stock-age?customer_code=${encodeURIComponent(customerCode)}`),
    enabled: MEMORIA_LIBERADA,
    refetchInterval: 300_000,
  });
  const boxes = useQuery({
    queryKey: ["warehouse-boxes", customerCode, "estoque"],
    queryFn: async () =>
      (await fetchWarehouseRows<AnyRecord>(`/api/warehouse/boxes?customer_code=${encodeURIComponent(customerCode)}&limit=1000`)).map(warehouseBoxFromRecord),
    enabled: MEMORIA_LIBERADA && selectedKey !== null && tab === "items",
    staleTime: 60_000,
  });
  // A lista mostra o catálogo e os saldos (o endereço): só entra com os dois lidos, para nunca dizer "Sem endereço"
  // antes de ler (carregamento v2, parte 13b; necessidade 3). As fotos complementares chegam em paralelo; a lista evita dizer
  // "Sem foto" antes dela, mas a falha delas não tira a lista da tela: o aviso das fotos fica acima dela, e a lista
  // não afirma "Sem foto" sem ler. A leitura que falhou sem nada lido fica na tela enquanto tenta de novo (as
  // cópias): o aviso e o "Tentar de novo" não somem com o foco nele, e a falta de conexão não vira o erro genérico
  // na nova tentativa (necessidade 2). Sem rede e sem nada lido, o "Sem conexão." ou o "Reconectando…" no lugar da
  // lista; com a lista lida, quem diz é a linha de estado (decisão 2 do celular).
  const catalogo = useLeituraComFalha(skus);
  const saldos = useLeituraComFalha(balances);
  const fotosDoCatalogo = useLeituraComFalha(products);
  const falhaDaLista = falhaDasLeituras([
    [skus, catalogo],
    [balances, saldos],
  ]);
  const falhaDasFotos = falhaDaLista ? null : falhaDasLeituras([[products, fotosDoCatalogo]]);
  const fotosLidas = fotosDoCatalogo.data !== undefined;
  const aindaLendo = catalogo.isLoading || saldos.isLoading;
  // A linha de estado sob o título e o Atualizar (carregamento v2, parte 7b;
  // o Atualizar de 44 px no celular, decisão 9.4.5): a releitura automática
  // não mostra nada; o Atualizar só mostra a espera quando a pessoa toca
  // nele, e relê junto os dias parado e as caixas; a volta do app ao
  // primeiro plano relê com a barra no topo da lista.
  const leiturasDaLista = fotosLidas ? [catalogo, saldos, fotosDoCatalogo] : [catalogo, saldos];
  const atualizarLista = useAtualizarLista([catalogo, saldos, fotosDoCatalogo], () => {
    if (mostraAgenda) void agenda.refetch();
    void queryClient.invalidateQueries({ queryKey: ["stock-age", customerCode] });
    void queryClient.invalidateQueries({ queryKey: ["warehouse-boxes", customerCode, "estoque"] });
  });
  const regra = regraDoModelo(activeCustomer.profile.template.key);
  const hoje = hojeEmSaoPaulo();
  const parados = useMemo(
    () => new Map((stockAge.data?.items ?? []).map(itemParadoLido).filter((item): item is ItemParadoLido => item !== null).map((item) => [item.skuCode, item])),
    [stockAge.data?.items],
  );
  const giro = useMemo(() => giroPorSku([...parados.values()], regra, hoje), [hoje, parados, regra]);
  const caixasDoItem = (item: StockItem) => {
    if (!MEMORIA_LIBERADA) return [];
    if (!boxes.data) return undefined;
    return caixasDoSku(item.skuCode, rowsInStock(boxes.data, customerCode, stockId), parados, regra, hoje);
  };
  const leituraDasCaixas = useLeituraComFalha(boxes);
  const falhaDasCaixas = falhaDasLeituras([[boxes, leituraDasCaixas]]);
  const avisoDasCaixas = falhaDasCaixas ? (
    <FalhaNaLeitura leitura={falhaDasCaixas.leitura} erro={falhaDasCaixas.erro} mensagem="Não consegui carregar as caixas." />
  ) : null;
  const rotuloDaCaixaParada = rotuloDaEtiqueta("parado", regra);
  // Enquanto a abertura estiver pendente ou em curso, a lista avisa e leva
  // para a Contagem; quem não pode contar (suporte) não vê a faixa.
  const openingSession = useOpeningInventorySession();

  const items = useMemo(
    () =>
      buildStockItems({
        skus: rowsInStock(skus.data?.items, customerCode, stockId),
        balances: rowsInStock(balances.data?.items, customerCode, stockId),
        products: rowsInStock(products.data?.items, customerCode, stockId),
      }).map((item) => ({ ...item, giro: giro.get(item.skuCode), agendamentos: agendaPorSku.get(item.skuCode) })),
    [agendaPorSku, balances.data?.items, customerCode, giro, products.data?.items, skus.data?.items, stockId],
  );
  const counts = useMemo(() => {
    const result = {} as Record<StockFilter, number>;
    for (const option of FILTERS) {
      result[option.value] = items.filter((item) => matchesFilter(item, option.value)).length;
    }
    return result;
  }, [items]);
  // Parados e Sem giro saem dos dias parado: sem eles lidos, sem número (nunca "0" antes de ler; parte 13b).
  const diasParadoLidos = stockAge.dataUpdatedAt > 0;
  // As contagens saem do catálogo e dos saldos; "Sem foto", também das fotos (a falha delas não apaga as outras).
  const listaNaTela = listaLida([catalogo, saldos]) && !aindaLendo;
  const contagemDoFiltro = (filtro: StockFilter): number | null => {
    if (!listaNaTela || (filtro === "all" && !counts.all)) return null;
    if (filtro === "no-photo" && !fotosLidas) return null;
    if ((filtro === "idle" || filtro === "no-turnover") && !diasParadoLidos) return null;
    return counts[filtro];
  };
  const visible = useMemo(
    () => items.filter((item) => matchesFilter(item, filter) && matchesSearch(item, search)),
    [filter, items, search],
  );
  const selected = items.find((item) => item.key === selectedKey) ?? null;
  // A ficha só abre quando a pessoa escolhe um item; fechada, a lista usa a
  // largura toda. Clicar de novo na mesma linha (ou no X, ou Esc) recolhe.
  const panelItem = selected;
  // A ficha com fotos subindo não fecha: fechar cancelaria o envio (parte 11 do carregamento v2).
  // O ref trava na hora; o estado diz ao "Recolher ficha" que ele está travado.
  const fichaOcupada = useRef(false);
  const [fichaTravada, setFichaTravada] = useState(false);
  const recolher = () => {
    if (!fichaOcupada.current) setSelectedKey(null);
  };
  const toggleItem = (item: StockItem) => {
    if (fichaOcupada.current) return;
    setSelectedKey((current) => (current === item.key ? null : item.key));
  };
  const aoOcupar = useCallback((ocupada: boolean) => {
    fichaOcupada.current = ocupada;
    setFichaTravada(ocupada);
  }, []);

  useEffect(() => {
    if (!desktop || !selectedKey) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || document.querySelector('[role="dialog"][data-state="open"]')) return;
      if (event.key === "Escape") recolher();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [desktop, selectedKey]);

  return (
    <div className="flex flex-col gap-4 pb-24">
      <PageHeader
        title={`Estoque · ${activeCustomer.name}`}
        estado={<LinhaDeEstado id={ID_DA_LINHA} leitura={leiturasDaLista} objeto="estoque" pedidaPelaPessoa={atualizarLista.voltando} />}
        actions={
          <>
            {warehouseWriter ? (
              <Button asChild variant="outline">
                <Link href={stockHref("/wms/contagem", customerCode, stockId)}>
                  <ClipboardCheck className="size-4" />
                  Contagem
                </Link>
              </Button>
            ) : null}
            {tab === "history" && warehouseWriter ? (
              <MovementModal
                stockId={stockId}
                trigger={
                  <Button>
                    <Plus className="size-4" />
                    Registrar movimentação
                  </Button>
                }
              />
            ) : null}
            {/* Sem "Novo item": produto novo nasce no Receber ou na Contagem, com
                o SKU gerado na sigla do cliente e a duplicidade conferida ali
                (docs/multicliente-modelos-de-operacao.md, PR 2). */}
            {tab === "items" ? (
              <BotaoAtualizar
                atualizando={atualizarLista.atualizando}
                travado={leiturasDaLista.some((leitura) => leitura.isLoading)}
                onAtualizar={atualizarLista.atualizar}
              />
            ) : null}
          </>
        }
      >
        <StockSelect stocks={stocks.data?.stocks || []} stockId={stockId} disabled={fichaTravada} onChange={id => { setStockId(id); setSelectedKey(null); }}/>
        {stocks.error && <div role="alert" className="flex items-center gap-2 text-sm">{stocks.error.message}
          <Button variant="outline" size="sm" onClick={() => void stocks.refetch()}>Recarregar estoques</Button></div>}
        <Tabs value={tab} onValueChange={(value) => setTab(value as "items" | "history")}>
          <TabsList>
            <TabsTrigger value="items">
              Itens{items.length ? ` · ${numberFormatter.format(items.length)}` : ""}
            </TabsTrigger>
            <TabsTrigger value="history">Histórico</TabsTrigger>
          </TabsList>
        </Tabs>
      </PageHeader>

      <OpeningInventoryNotice
        session={stockId === ORIGINAL_STOCK_ID ? openingSession.data : undefined}
        actions={
          warehouseWriter ? (
            <Button asChild variant="outline" size="sm">
              <Link href={ROTA_DA_ABERTURA}>
                <ClipboardCheck className="size-4" />
                {openingSession.data?.status === "open"
                  ? "Continuar contagem"
                  : "Iniciar contagem"}
              </Link>
            </Button>
          ) : undefined
        }
      />

      {tab === "history" ? (
        <Movements key={stockId} embedded stockId={stockId} />
      ) : (
        <>
          <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
            <label className="relative flex-1">
              <span className="sr-only">Buscar por código, nome ou endereço</span>
              <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Buscar por código, nome ou endereço"
                className="pl-9"
              />
            </label>
            <FilterPanel
              summary={filter === "all" ? undefined : FILTERS.find((option) => option.value === filter)?.label}
            >
              <FilterGroup label="Mostrar">
                {FILTERS.map((option) => (
                  <FilterChip
                    key={option.value}
                    selected={filter === option.value}
                    onClick={() => setFilter(option.value)}
                    // Nenhum "0" antes da primeira leitura (carregamento v2, momento 2).
                    count={contagemDoFiltro(option.value)}
                  >
                    {option.label}
                  </FilterChip>
                ))}
              </FilterGroup>
            </FilterPanel>
          </div>

          {/* A primeira leitura e a falta com a lista lida ficam na linha de estado, sob o título; a releitura que falha
              com a lista lida também (carregamento v2, momento 7): só a leitura sem nada lido troca a lista pelo aviso. */}
          {falhaDaLista ? (
            // A falha da lista, com a falta de conexão no BlocoSemConexao: o "Tentando de novo…" só na nova tentativa que
            // a pessoa pede, e a releitura automática (o intervalo de 2 min, a do estado da conexão) não mexe no aviso.
            <FalhaNaLeitura leitura={falhaDaLista.leitura} erro={falhaDaLista.erro} mensagem="Não consegui carregar o estoque." focoAoSair={ID_DA_LINHA} />
          ) : aindaLendo ? null : (
            <div
              className={cn(
                "grid grid-cols-1 gap-4",
                desktop && panelItem && "lg:grid-cols-[minmax(0,1fr)_440px]",
              )}
            >
              <div className="flex min-w-0 flex-col gap-3">
                {falhaDaAgenda ? (
                  <FalhaNaLeitura leitura={falhaDaAgenda.leitura} erro={falhaDaAgenda.erro} mensagem="Não consegui carregar os agendamentos de eventos." focoAoSair={ID_DA_LINHA} />
                ) : null}
                {falhaDasFotos ? (
                  <FalhaNaLeitura leitura={falhaDasFotos.leitura} erro={falhaDasFotos.erro} mensagem="Não consegui carregar as fotos." focoAoSair={ID_DA_LINHA} />
                ) : null}
                {/* Sem as fotos lidas, "Sem foto" não tem resposta: o filtro dele não lista nada. */}
                {filter === "no-photo" && !fotosLidas ? (
                  falhaDasFotos ? null : <CarregandoNaRegiao rotulo="Carregando fotos…" />
                ) : (
                  <ItemList
                    items={visible}
                    selectedKey={panelItem?.key}
                    onSelect={toggleItem}
                    fotosLidas={fotosLidas}
                    barraDoTopo={<BarraDeEspera lugar="topo" ativa={atualizarLista.voltando} resultado="fim" />}
                  />
                )}
              </div>
              {desktop && panelItem ? (
                <section className="relative overflow-hidden rounded-lg border border-border bg-card lg:sticky lg:top-0 lg:max-h-[calc(100dvh-160px)] lg:overflow-y-auto">
                  <BotaoRecolherFicha travado={fichaTravada} onRecolher={recolher} />
                  <ItemCard fotosLidas={fotosLidas} stockId={stockId} key={panelItem.key} item={panelItem} caixas={caixasDoItem(panelItem)} avisoDasCaixas={avisoDasCaixas} rotuloDaCaixaParada={rotuloDaCaixaParada} onOcupar={aoOcupar} />
                </section>
              ) : null}
            </div>
          )}

          {!desktop ? (
            <Sheet open={Boolean(selected)} onOpenChange={(open) => !open && recolher()}>
              <SheetContent side="bottom" className="max-h-[88dvh] overflow-x-hidden overflow-y-auto rounded-t-lg p-0">
                <SheetHeader className="sr-only">
                  <SheetTitle>{selected?.name ?? "Item"}</SheetTitle>
                  <SheetDescription>Ficha do item</SheetDescription>
                </SheetHeader>
                {selected ? <ItemCard fotosLidas={fotosLidas} stockId={stockId} key={selected.key} item={selected} caixas={caixasDoItem(selected)} avisoDasCaixas={avisoDasCaixas} rotuloDaCaixaParada={rotuloDaCaixaParada} onOcupar={aoOcupar} /> : null}
              </SheetContent>
            </Sheet>
          ) : null}
        </>
      )}
    </div>
  );
}

function Thumb({ item, size = "md", fotosLidas = true }: { item: StockItem; size?: "md" | "lg"; fotosLidas?: boolean }) {
  const photo = item.photos[0];
  const box = size === "lg" ? "size-24 rounded-2xl" : "size-11 rounded-xl";
  if (!photo && !fotosLidas) {
    // As fotos não foram lidas (a leitura delas falhou): o lugar da foto, neutro, sem afirmar "Sem foto".
    return <div className={cn("shrink-0 border border-border bg-muted", box)} aria-hidden="true" />;
  }
  if (!photo) {
    return (
      <div
        className={cn(
          "flex shrink-0 items-center justify-center border-[1.5px] border-dashed border-destructive-soft-border bg-card text-destructive-soft-foreground",
          box,
        )}
        title="Sem foto"
      >
        <Camera className={size === "lg" ? "size-6" : "size-4"} aria-hidden="true" />
      </div>
    );
  }
  return (
    <img
      src={photo}
      alt=""
      loading="lazy"
      className={cn("shrink-0 bg-muted object-cover", box)}
    />
  );
}

function StatusChips({ item, fotosLidas = true }: { item: StockItem; fotosLidas?: boolean }) {
  return (
    <div className="flex flex-wrap gap-1">
      {item.agendamentos?.length ? (
        <Chip tone="info">{item.agendamentos.length === 1 ? "1 evento agendado" : `${item.agendamentos.length} eventos agendados`}</Chip>
      ) : null}
      {item.reserved > 0 ? (
        <Chip tone="warn">{numberFormatter.format(item.reserved)} reservados</Chip>
      ) : null}
      {item.zero ? <Chip tone="bad">Zerado</Chip> : item.low ? <Chip tone="bad">Baixo</Chip> : null}
      {item.giro?.rotulos.map((rotulo) => (
        <Chip key={rotulo} tone="warn">
          {rotulo}
        </Chip>
      ))}
      {item.photos.length === 0 && fotosLidas ? <Chip tone="muted">Sem foto</Chip> : null}
    </div>
  );
}

function Chip({ tone, children }: { tone: "warn" | "bad" | "muted" | "info"; children: ReactNode }) {
  return (
    <span
      className={cn(
        "whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold",
        tone === "warn" && "bg-warning-soft text-warning-soft-foreground",
        tone === "info" && "bg-info-soft text-info-soft-foreground",
        tone === "bad" && "bg-destructive-soft text-destructive-soft-foreground",
        tone === "muted" && "bg-muted text-muted-foreground",
      )}
    >
      {children}
    </span>
  );
}

// Endereço real é longo ("RUA B - PRATELEIRA 12 - CAIXA 194"): quebra linha
// dentro da coluna em vez de invadir o saldo ou esconder a caixa.
function LocationTag({ id }: { id: string }) {
  // A área de passagem (RECEBIMENTO, EXPEDICAO) fica em âmbar: o saldo dela não está na prateleira.
  const area = areaDePassagem(id) !== null;
  return (
    <span
      title={id}
      className={cn(
        "inline-block max-w-full break-words rounded-md px-1.5 py-0.5 align-middle font-mono text-xs",
        area ? "bg-warning-soft text-warning-soft-foreground" : "bg-info-soft text-info-soft-foreground",
      )}
    >
      {id}
    </span>
  );
}

/**
 * Onde está o item. Com as datas de entrada (FIFO por data, parte 6; tela
 * aprovada em docs/mockups/WmsItemDatas.dc.html), uma linha por prateleira e
 * data, a prateleira de data livre mais antiga primeiro, como o pedido as
 * usa, e o RECEBIMENTO e a EXPEDICAO no fim, sem data. Sem as datas, a
 * quantidade de cada local, como antes. O saldo numa área de passagem ganha o
 * "Guardar" para a coordenação (decisão 16, parte 7e): a guarda dele não abre
 * sozinha.
 */
export function SecaoOndeEsta({
  locations,
  locais = null,
  podeGuardar,
  onGuardar,
}: {
  locations: StockItem["locations"];
  locais?: LocalComDatas[] | null;
  podeGuardar: boolean;
  onGuardar: (locationId: string) => void;
}) {
  if (locais?.length) {
    return (
      <Section title="Onde está">
        <ul>
          {locais.flatMap((local) =>
            (local.datas.length ? local.datas : [null]).map((data) => (
              <li
                key={`${local.local}:${data ? (data.desde ?? "sem-data") : "sem-datas"}`}
                className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 py-1 text-sm"
              >
                <LocationTag id={local.local} />
                <span className="min-w-0 text-foreground">{data ? desdeEmTexto(data.desde) : null}</span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="font-semibold tabular-nums">
                    {numberFormatter.format(data ? data.pecas : local.pecas)} un.
                  </span>
                  {!data && podeGuardar && local.pecas > 0 && areaDePassagem(local.local) ? (
                    <Button type="button" size="sm" variant="outline" aria-label={`Guardar do ${local.local}`} onClick={() => onGuardar(local.local)}>
                      Guardar
                    </Button>
                  ) : null}
                </span>
              </li>
            )),
          )}
        </ul>
      </Section>
    );
  }
  return (
    <Section title="Onde está">
      {locations.length ? (
        locations.map((location) => (
          <div key={location.id} className="flex min-w-0 items-center justify-between gap-3 py-1 text-sm">
            <LocationTag id={location.id} />
            <span className="flex shrink-0 items-center gap-2">
              <span className="font-semibold tabular-nums">{numberFormatter.format(location.qty)} un.</span>
              {podeGuardar && location.qty > 0 && areaDePassagem(location.id) ? (
                <Button type="button" size="sm" variant="outline" aria-label={`Guardar do ${location.id}`} onClick={() => onGuardar(location.id)}>
                  Guardar
                </Button>
              ) : null}
            </span>
          </div>
        ))
      ) : (
        <p className="text-sm text-muted-foreground">Sem endereço registrado.</p>
      )}
    </Section>
  );
}

export function ItemList({
  items,
  selectedKey,
  onSelect,
  barraDoTopo,
  fotosLidas = true,
}: {
  items: StockItem[];
  selectedKey?: string;
  onSelect: (item: StockItem) => void;
  /** As fotos lidas: sem elas (a leitura falhou), a linha não diz "Sem foto". */
  fotosLidas?: boolean;
  /** A barra no topo da lista que relê na volta do app (carregamento v2, momento 7, caso 3). */
  barraDoTopo?: ReactNode;
}) {
  const [limit, setLimit] = useState(100);
  if (!items.length) {
    return (
      <div className="rounded-lg border border-border bg-card px-5 py-6 text-sm text-muted-foreground">
        Nenhum item encontrado.
      </div>
    );
  }
  const shown = items.slice(0, limit);
  return (
    <div className="flex flex-col gap-2">
      <div className="relative overflow-hidden rounded-lg border border-border bg-card">
        {barraDoTopo}
        <div className="hidden grid-cols-[minmax(0,1fr)_200px_64px_84px] gap-3 border-b border-border/70 px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-foreground/50 md:grid">
          <span>Item</span>
          <span>Endereço</span>
          <span className="text-right">Saldo</span>
          <span className="text-right">Disponível</span>
        </div>
        <div className="divide-y divide-border/50">
          {shown.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => onSelect(item)}
              className={cn(
                "grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/40 active:bg-muted/70 md:grid-cols-[minmax(0,1fr)_200px_64px_84px]",
                selectedKey === item.key && "bg-info-soft/60",
              )}
            >
              <div className="col-span-2 flex min-w-0 items-center gap-3 md:col-span-1">
                <Thumb item={item} fotosLidas={fotosLidas} />
                <div className="min-w-0">
                  <p className="font-mono text-sm font-bold text-foreground">
                    {item.clientCode ?? item.skuCode}
                  </p>
                  <p className="truncate text-sm font-medium text-foreground">
                    {item.name}
                    {item.detail ? (
                      <span className="font-normal text-foreground/55"> · {item.detail}</span>
                    ) : null}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    {item.locations[0] ? (
                      <span className="min-w-0 max-w-full md:hidden">
                        <LocationTag id={item.locations[0].id} />
                      </span>
                    ) : null}
                    <StatusChips item={item} fotosLidas={fotosLidas} />
                  </div>
                </div>
              </div>
              <div className="hidden min-w-0 items-center gap-1 md:flex">
                {item.locations[0] ? <LocationTag id={item.locations[0].id} /> : (
                  <span className="text-xs text-muted-foreground">Sem endereço</span>
                )}
                {item.locations.length > 1 ? (
                  <span className="shrink-0 text-xs text-muted-foreground">+{item.locations.length - 1}</span>
                ) : null}
              </div>
              <div className="text-right md:contents">
                <span className="block text-lg font-semibold tabular-nums md:text-right md:text-sm md:font-normal">
                  {numberFormatter.format(item.onHand)}
                </span>
                <span className="hidden text-right tabular-nums text-foreground/70 md:block">
                  {numberFormatter.format(item.available)}
                </span>
              </div>
            </button>
          ))}
        </div>
      </div>
      {items.length > limit ? (
        <Button type="button" variant="outline" onClick={() => setLimit((value) => value + 100)}>
          Mostrar mais ({numberFormatter.format(items.length - limit)})
        </Button>
      ) : null}
    </div>
  );
}

type MovementRow = {
  id?: string | number;
  tipo_mov?: string;
  /** O mover caixa grava box_move_out na origem e box_move_in no destino. */
  movement_kind?: string;
  qtde?: number | string;
  sinal?: number;
  data?: unknown;
  doc_nf?: string | null;
  responsavel?: string | null;
  /** O movimento como o servidor grava: o `actor` e os vínculos que dizem o motivo (lib/reports.ts). */
  [campo: string]: unknown;
};

/**
 * Uma linha de "Últimos movimentos": o tipo, o motivo e o documento, quem e
 * quando, e a quantidade com o sinal; quem e o motivo pela mesma regra das
 * Movimentações. O mover caixa diz "Mudança de prateleira" nas duas linhas (a
 * saída da origem e a entrada do destino), sem caixa nem prateleira.
 */
export function LinhaDoMovimento({ row }: { row: MovementRow }) {
  const quantity = Number(row.qtde ?? 0);
  const positive = /ENTRADA|DEVOLUCAO/i.test(String(row.tipo_mov ?? "")) || Number(row.sinal) > 0;
  const who = quemFezOMovimento(row);
  const motivo = movimentoDoMover(row) ? "" : motivoDoMovimento(row);
  return (
    <div className="flex items-center gap-3 py-1.5 text-sm">
      <span
        className={cn(
          "flex size-7 shrink-0 items-center justify-center rounded-lg",
          positive ? "bg-success-soft text-success-soft-foreground" : "bg-destructive-soft text-destructive-soft-foreground",
        )}
      >
        {positive ? <ArrowUp className="size-3.5" /> : <ArrowDown className="size-3.5" />}
      </span>
      <span className="min-w-0 flex-1">
        {movimentoDoMover(row) ? (
          <span>{ROTULO_DO_MOVER}</span>
        ) : (
          <span className="capitalize">{String(row.tipo_mov ?? "").toLowerCase().replace(/_/g, " ")}</span>
        )}
        {motivo ? ` · ${motivo}` : ""}
        {row.doc_nf ? ` · ${row.doc_nf}` : ""}
        <span className="block text-xs text-foreground/50">{[who, movementDate(row.data)].filter(Boolean).join(" · ")}</span>
      </span>
      <span className={cn("font-semibold tabular-nums", positive ? "text-foreground" : "text-destructive-soft-foreground")}>
        {positive ? "+" : "−"}
        {numberFormatter.format(Math.abs(quantity))}
      </span>
    </div>
  );
}

function movementDate(value: unknown) {
  if (!value) return "";
  const seconds =
    typeof value === "object" ? Number((value as { seconds?: unknown }).seconds) : NaN;
  const date = Number.isFinite(seconds) ? new Date(seconds * 1000) : String(value);
  return formatarDataInterna(date, "data-hora") ?? "";
}

/**
 * O X da ficha. Com as fotos subindo, a ficha não recolhe (parte 11 do
 * carregamento v2): o X fica aria-disabled e esmaecido, e o toque nele não
 * faz nada. Nunca `disabled`: o foco que estava nele não cai no corpo.
 */
export function BotaoRecolherFicha({ travado, onRecolher }: { travado: boolean; onRecolher: () => void }) {
  return (
    <button
      type="button"
      onClick={() => {
        if (!travado) onRecolher();
      }}
      aria-label="Recolher ficha"
      aria-disabled={travado || undefined}
      title="Recolher (Esc)"
        className={cn(
        "absolute right-3 top-3 z-10 grid size-11 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
        travado && "opacity-45 hover:bg-transparent hover:text-muted-foreground",
      )}
    >
      <X className="h-4 w-4" />
    </button>
  );
}

export function AgendaDoItem({ agendamentos }: { agendamentos?: AgendamentoDoEstoque[] }) {
  if (!agendamentos?.length) return null;
  return (
    <section aria-label="Eventos agendados">
      <h3 className="text-sm font-semibold">Eventos agendados</h3>
      <ul className="mt-2 divide-y rounded-lg border px-3">
        {agendamentos.map(entrada => (
          <li key={entrada.event_id} className="space-y-1 py-2 text-sm">
            {entrada.event_edition_id
              ? <Link className="font-semibold underline" href={hrefDaFicha(entrada.event_edition_id)}>{entrada.event_name}</Link>
              : <strong>{entrada.event_name}</strong>}
            <p>{numberFormatter.format(entrada.quantity)} {entrada.quantity === 1 ? "unidade agendada" : "unidades agendadas"}</p>
            <p className="text-xs text-muted-foreground">
              Separação em {formatarDataInterna(entrada.separation_date)} · Retorno previsto em {formatarDataInterna(entrada.return_date)}
              {entrada.return_buffer_days > 0 && ` · Conferência de ${entrada.return_buffer_days} ${entrada.return_buffer_days === 1 ? "dia" : "dias"} após o retorno`}
            </p>
            {entrada.deficit_qty > 0 && <p className="text-xs font-semibold text-warning-soft-foreground">
              {entrada.deficit_qty === 1 ? "Falta 1 unidade" : `Faltam ${numberFormatter.format(entrada.deficit_qty)} unidades`} para esta edição.
            </p>}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ItemCard({
  fotosLidas = true,
  stockId = ORIGINAL_STOCK_ID,
  item,
  caixas,
  avisoDasCaixas,
  rotuloDaCaixaParada,
  onOcupar,
}: {
  stockId?: string;
  fotosLidas?: boolean;
  item: StockItem;
  caixas: CaixaParada[] | undefined;
  avisoDasCaixas?: ReactNode;
  rotuloDaCaixaParada: string;
  /** As fotos sobem ou se registram: quem mostra a ficha não a fecha. */
  onOcupar?: (ocupada: boolean) => void;
}) {
  const { user } = useAppUser();
  // O item listado é do cliente ativo (a lista é filtrada por ele).
  const { code: customerCode } = useActiveCustomer();
  const role = user?.publicMetadata.role;
  const catalogWriter = canWriteCatalog(role);
  // "Contar este item": a bancada da prateleira do item, ou a rodada quando ele está em várias (18/11/2026).
  const contar = contarOItem(item.locations);
  // O item guardado em caixa se acerta pela contagem por caixa, que grava a caixa e a prateleira juntas: "Contar em …"
  // é a ação principal, e o lançamento manual ("Ajustar saldo"), que não toca a caixa, fica só para o item sem caixa
  // guardada (23/11/2026).
  const photoWriter = canAddItemPhotos(role) && fotosLidas;
  // Contar é de quem opera o armazém; o suporte só consulta a ficha.
  const warehouseWriter = canOperateWarehouse(role);
  // Abrir a guarda do saldo parado numa área é da coordenação (parte 7e).
  const areaPutaway = canOpenAreaPutaway(role);
  // O local fica guardado depois de fechar: o diálogo ainda aparece na animação de saída.
  const [guardarAberto, setGuardarAberto] = useState(false);
  const [guardarDe, setGuardarDe] = useState("");
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [photoIndex, setPhotoIndex] = useState(0);

  // As datas de entrada por prateleira (FIFO por data, parte 6): enquanto não
  // chegam, ou se a leitura falha, "Onde está" mostra só as quantidades.
  const datas = useQuery({
    queryKey: ["stock-dates", customerCode, stockId, item.skuCode],
    queryFn: () => buscarDatasDaFicha(customerCode, item.skuCode, stockId),
    enabled: Boolean(customerCode && item.skuCode),
    staleTime: 60_000,
  });

  const movements = useQuery({
    queryKey: ["movements", "item", customerCode, stockId, item.skuCode],
    queryFn: () =>
      fetchJson<{ items: MovementRow[] }>(
        `/api/movements?${new URLSearchParams({cod_sku:item.skuCode,customer_code:customerCode,stock_id:stockId,limit:"5"})}`,
      ),
    enabled: Boolean(item.skuCode),
  });

  // As fotos sobem compactadas, uma por vez e com a contagem (parte 11 do
  // carregamento v2); as enviadas entram no cadastro numa chamada só, no fim.
  const addPhotos = useMutation({
    mutationFn: async (uploaded: ProductPhoto[]) =>
      fetchJson("/api/catalog/photos", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          customer_code: customerCode,
          sku_code: item.skuCode,
          client_item_code: item.clientCode,
          photo_urls: uploaded.map((photo) => photo.fileUrl),
          photo_storage_paths: uploaded.map((photo) => photo.storagePath),
        }),
      }),
    onSuccess: () => {
      toast({ title: "Foto adicionada. Todos já veem no cadastro." });
      void queryClient.invalidateQueries({ queryKey: ["estoque"] });
      void queryClient.invalidateQueries({ queryKey: ["stock-balances"] });
    },
    onError: (error) =>
      toast({
        title: "Não consegui adicionar a foto",
        description: humanApiError(error, "Tente novamente em instantes."),
        variant: "destructive",
      }),
  });
  const fotos = useFotosDoProduto<ProductPhoto>({
    enviarUma: (arquivo, aoProgredir, sinal) => uploadProductPhoto(arquivo, item.clientCode ?? item.skuCode, customerCode, aoProgredir, sinal),
    aoConcluir: (enviadas) => addPhotos.mutate(enviadas),
    aoFalhar: (error) =>
      toast({ title: "Não consegui adicionar a foto", description: humanApiError(error, "Tente novamente em instantes."), variant: "destructive" }),
  });
  const fotosOcupadas = fotos.enviando || addPhotos.isPending;
  useEffect(() => {
    onOcupar?.(fotosOcupadas);
  }, [fotosOcupadas, onOcupar]);
  // "Salvando no cadastro…" entra aos 300 ms, como toda espera, e o leitor de tela ouve (não há role="status" solto).
  const salvando = useEspera(addPhotos.isPending);
  const anunciar = useAnuncio();
  useEffect(() => {
    if (!salvando.visivel) return undefined;
    // O que acaba antes da vez do anúncio o tira da fila do Anunciador.
    const retirar = anunciar("Salvando no cadastro");
    return retirar;
  }, [salvando.visivel, anunciar]);
  useEffect(() => () => onOcupar?.(false), [onOcupar]);

  const photoContext = photoContextFromRecord(item.photoContext ?? item.sku);
  const photoCategory = String(item.photoContext?.category ?? item.photoContext?.categoria ?? item.sku.category ?? item.sku.categoria ?? "");
  const productPhotos = item.photos.map((fileUrl, index) => ({ fileUrl, fileName: `foto-${index + 1}`, storagePath: `catalog:${fileUrl}` }));

  async function savePhotoChange(path: string, change: Record<string, unknown>) {
    await fetchJson(path, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ customer_code: customerCode, sku_code: item.skuCode, client_item_code: item.clientCode, ...change }),
    });
    setPhotoIndex(0);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["estoque"] }),
      queryClient.invalidateQueries({ queryKey: ["stock-balances"] }),
    ]);
  }

  async function approvePhotos(generated: ProductPhoto[], primaryUrl?: string) {
    await savePhotoChange("/api/catalog/photos", {
      photo_urls: generated.map((photo) => photo.fileUrl),
      photo_storage_paths: generated.map((photo) => photo.storagePath), primary_photo_url: primaryUrl,
    });
    toast({ title: "Fotos aprovadas e adicionadas ao produto." });
  }

  const photo = item.photos[photoIndex] ?? item.photos[0];
  // A leitura dos movimentos que falhou fica na tela enquanto tenta de novo.
  const movimentos = useLeituraComFalha(movements);
  const idDosMovimentos = `movimentos-${useId().replace(/:/g, "")}`;
  const rows = movements.data?.items ?? [];

  return (
    <div className="flex min-w-0 max-w-full flex-col">
      <div className="flex min-w-0 flex-col gap-4 border-b border-border/60 p-5 sm:flex-row">
        <div className="flex flex-col gap-1.5">
          {photo ? (
            <img src={photo} alt={item.name} className="size-24 rounded-2xl bg-muted object-cover" />
          ) : (
            <Thumb item={item} size="lg" fotosLidas={fotosLidas} />
          )}
          {item.photos.length > 1 ? (
            <div className="flex max-w-full flex-wrap gap-1">
              {item.photos.map((url, index) => (
                <button
                  key={url}
                  type="button"
                  onClick={() => setPhotoIndex(index)}
                  aria-label={`Foto ${index + 1}`}
                  className={cn(
                    "size-11 overflow-hidden rounded-md border",
                    index === photoIndex ? "border-primary" : "border-transparent opacity-70",
                  )}
                >
                  <img src={url} alt="" className="size-full object-cover" />
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div className="min-w-0 flex-1">
          <p className="font-mono text-sm font-semibold text-primary">
            {item.clientCode ?? item.skuCode}
          </p>
          <h2 className="text-lg font-semibold leading-snug text-foreground">{item.name}</h2>
          <p className="mt-0.5 text-sm text-foreground/60">
            {[item.detail, item.clientCode ? `SKU interno ${item.skuCode}` : null]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {photoWriter ? (
            <>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                capture="environment"
                multiple
                className="hidden"
                onChange={(event) => {
                  const files = Array.from(event.target.files ?? []);
                  event.target.value = "";
                  if (files.length && !fotosOcupadas) fotos.escolher(files);
                }}
              />
              <Button
                type="button"
                variant={item.photos.length ? "outline" : "default"}
                size="sm"
                // Ocupado não é desabilitado: aria-disabled e a trava no clique; o foco fica no botão.
                className={cn("mt-3", fotosOcupadas && "opacity-45")}
                aria-disabled={fotosOcupadas || undefined}
                onClick={() => {
                  if (!fotosOcupadas) fileRef.current?.click();
                }}
              >
                <Camera className="size-4" />
                {item.photos.length ? "Mais fotos" : "Adicionar foto"}
              </Button>
              <ProgressoDasFotosDoProduto fotos={fotos} className="mt-3" />
              {addPhotos.isPending && salvando.visivel ? (
                <p className="mt-2 flex items-center gap-2 text-sm font-bold text-foreground">
                  <Spinner />
                  Salvando no cadastro…
                </p>
              ) : null}
              {item.photos.length ? <div className="mt-2 flex flex-wrap gap-2">
                <ProductPhotoStudio key={`${customerCode}:${item.skuCode}`} photos={productPhotos}
                  customerCode={customerCode} productName={item.name} category={photoCategory} context={photoContext}
                  disabled={fotosOcupadas} onApprove={approvePhotos} />
                <ProductPhotoManager key={`manager:${customerCode}:${item.skuCode}`} photos={productPhotos}
                  customerCode={customerCode} productName={item.name} category={photoCategory} context={photoContext}
                  disabled={fotosOcupadas} onApprove={approvePhotos}
                  onManage={(change) => savePhotoChange("/api/catalog/photos/manage", change)} />
              </div> : null}
            </>
          ) : fotosLidas && item.photos.length === 0 ? (
            <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
              <ImageOff className="size-3.5" /> Sem foto
            </p>
          ) : null}
        </div>
      </div>

      <div className="flex flex-col gap-5 p-5">
        <div className={cn("grid gap-2", catalogWriter ? "grid-cols-3" : "grid-cols-2")}>
          <Stat
            label="em estoque"
            value={numberFormatter.format(item.onHand)}
            hint={
              item.minimum !== undefined
                ? `mínimo ${numberFormatter.format(item.minimum)}`
                : undefined
            }
            alert={item.low}
          />
          <Stat label="disponível" value={numberFormatter.format(item.available)} />
          {catalogWriter ? (
            <Stat
              label={item.unitCost ? `${unitMoneyFormatter.format(item.unitCost)} un.` : "sem custo"}
              value={item.unitCost ? moneyFormatter.format(item.unitCost * item.onHand) : "—"}
            />
          ) : null}
        </div>

        <AgendaDoItem agendamentos={item.agendamentos} />
        <SecaoOndeEsta
          locations={item.locations}
          locais={datas.data ?? null}
          podeGuardar={areaPutaway}
          onGuardar={(local) => {
            setGuardarDe(local);
            setGuardarAberto(true);
          }}
        />
        <GuardarDaAreaDialog
          aberto={guardarAberto}
          onFechar={() => setGuardarAberto(false)}
          customerCode={customerCode}
          skuCode={item.skuCode}
          locationId={guardarDe}
          nome={item.name}
          codigo={[item.skuCode, item.clientCode].filter(Boolean).join(" · ")}
        />

        <SecaoDoGiro giro={item.giro} caixas={caixas ?? []} rotuloDaCaixaParada={rotuloDaCaixaParada} />
        {caixas === undefined && (avisoDasCaixas ?? <CarregandoNaRegiao rotulo="Carregando caixas…" />)}

        {item.reserved > 0 ? (
          <Section title="Reservado">
            <div className="flex items-center justify-between text-sm">
              <span>
                {numberFormatter.format(item.reserved)} un. em pedidos abertos
              </span>
              <Link href="/pedidos" className="font-medium text-primary-texto hover:underline">
                Ver pedidos
              </Link>
            </div>
          </Section>
        ) : null}

        <Section title="Últimos movimentos" id={idDosMovimentos}>
          {/* A espera com a caixa e o rótulo aos 300 ms, e a falha com "Tentar de novo", nunca o vazio (parte 13b). */}
          {movimentos.isLoading ? (
            <CarregandoNaRegiao rotulo="Carregando movimentos…" />
          ) : movimentos.isError && movimentos.data === undefined ? (
            // A nova tentativa que dá certo tira o aviso: o foco vai ao título da seção, nunca ao body.
            <FalhaNaLeitura leitura={movements} erro={movimentos.error} mensagem="Não consegui carregar os movimentos." focoAoSair={idDosMovimentos} />
          ) : rows.length ? (
            rows.map((row, index) => <LinhaDoMovimento key={String(row.id ?? index)} row={row} />)
          ) : (
            <p className="text-sm text-muted-foreground">Nenhum movimento registrado.</p>
          )}
        </Section>
      </div>

      {warehouseWriter ? (
        <div className="mt-auto flex flex-wrap gap-2 border-t border-border/60 bg-muted/20 p-4">
          <Button asChild className={cn(!catalogWriter && "w-full")}>
            <Link href={stockHref(contar.href, customerCode, stockId)}>
              <ClipboardCheck className="size-4" />
              {contar.rotulo}
            </Link>
          </Button>
          {catalogWriter ? (
            <>
              <SkuModal
                sku={item.sku}
                trigger={
                  <Button type="button" variant="outline">
                    <Pencil className="size-4" />
                    Editar cadastro
                  </Button>
                }
              />
              {caixas?.length === 0 ? (
                <MovementModal
                  stockId={stockId}
                  defaultSku={item.skuCode}
                  trigger={
                    <Button type="button" variant="outline">
                      <SlidersHorizontal className="size-4" />
                      Ajustar saldo
                    </Button>
                  }
                />
              ) : null}
              {item.id !== undefined ? (
                <DeleteSkuButton
                  id={item.id as number}
                  cod_btg={item.skuCode}
                  trigger={
                    <Button type="button" variant="ghost" className="ml-auto text-destructive hover:text-destructive">
                      <Archive className="size-4" />
                      Arquivar
                    </Button>
                  }
                />
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** O giro do item e as caixas dele, com os dias parado de cada uma (parte 5.4c). */
/** As datas de entrada por prateleira do item do cliente ativo, pelo getStockDates. */
export async function buscarDatasDaFicha(customerCode: string, skuCode: string, stockId?: string): Promise<LocalComDatas[]> {
  const resposta = await fetch(
    `/api/warehouse/stock-dates/${encodeURIComponent(customerCode)}/${encodeURIComponent(skuCode)}`,
    stockId ? { headers: { "x-stock-id": stockId } } : undefined,
  );
  if (!resposta.ok) throw new Error("Não consegui carregar as datas de entrada.");
  const corpo = (await resposta.json()) as { locais?: unknown };
  return locaisValidos(corpo.locais);
}

export function SecaoDoGiro({ giro, caixas, rotuloDaCaixaParada }: { giro?: GiroDoItem; caixas: CaixaParada[]; rotuloDaCaixaParada: string }) {
  return (
    <>
      {giro ? (
        <Section title="Giro">
          <dl className="grid grid-cols-3 gap-2 text-sm">
            <div>
              <dt className="text-xs text-foreground/60">Última entrada</dt>
              <dd className="tabular-nums">{dataDoRelogio(giro.relogio.ultima_entrada)}</dd>
            </div>
            <div>
              <dt className="text-xs text-foreground/60">Última saída</dt>
              <dd className="tabular-nums">{dataDoRelogio(giro.relogio.ultima_saida)}</dd>
            </div>
            <div>
              <dt className="text-xs text-foreground/60">Sem movimento</dt>
              <dd className="tabular-nums">{giro.diasParado === null ? "—" : diasEmTexto(giro.diasParado)}</dd>
            </div>
          </dl>
          {giro.rotulos.length ? (
            <div className="mt-2 flex flex-wrap gap-1">
              {giro.rotulos.map((rotulo) => (
                <Chip key={rotulo} tone="warn">
                  {rotulo}
                </Chip>
              ))}
            </div>
          ) : null}
        </Section>
      ) : null}
      {caixas.length ? (
        <Section title="Caixas">
          {caixas.map((caixa) => (
            <div key={caixa.code} className="flex min-w-0 items-center justify-between gap-3 py-1 text-sm">
              <span className="flex min-w-0 items-center gap-2">
                <span className="font-mono font-semibold">{caixa.code}</span>
                {caixa.posicao ? <LocationTag id={caixa.posicao} /> : null}
              </span>
              <span className="flex shrink-0 items-center gap-2">
                <span className="tabular-nums text-foreground/70">{caixa.diasParado === null ? "—" : diasEmTexto(caixa.diasParado)}</span>
                {caixa.parada ? <Chip tone="warn">{rotuloDaCaixaParada}</Chip> : null}
              </span>
            </div>
          ))}
        </Section>
      ) : null}
    </>
  );
}

function Stat({
  label,
  value,
  hint,
  alert,
}: {
  label: string;
  value: string;
  hint?: string;
  alert?: boolean;
}) {
  return (
    <div className="rounded-xl bg-muted/50 px-3 py-2.5">
      <p className={cn("text-xl font-semibold tabular-nums", alert ? "text-destructive-soft-foreground" : "text-foreground")}>
        {value}
      </p>
      <p className="text-xs text-foreground/60">{label}</p>
      {hint ? (
        <p className={cn("text-xs", alert ? "font-medium text-destructive-soft-foreground" : "text-foreground/50")}>{hint}</p>
      ) : null}
    </div>
  );
}

function Section({ title, id, children }: { title: string; id?: string; children: ReactNode }) {
  return (
    <section>
      {/* Com id, o título recebe o foco quando o aviso da seção sai com ele (tabIndex -1: não entra na ordem do Tab). */}
      <h3 id={id} tabIndex={id ? -1 : undefined} className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-foreground/50">
        {title}
      </h3>
      {children}
    </section>
  );
}

