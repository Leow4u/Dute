/*
 * DEMO: cópia de src/pages/client/estoque.tsx com o protótipo de envio em
 * lote. O pedido aceita vários destinos (cada um vira um pedido), escolhe
 * destinatários da agenda e usa ou salva kits modelo. Só existe na demo;
 * o build de produção usa o arquivo original.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocation, useSearch } from "wouter";
import {
  AlertTriangle,
  ArrowDownWideNarrow,
  Archive,
  Box,
  CheckCircle2,
  ChevronRight,
  Eye,
  Grid2X2,
  List,
  Minus,
  Package,
  PackageCheck,
  PackagePlus,
  Plus,
  RotateCcw,
  Search,
  ShoppingCart,
  SlidersHorizontal,
  Sparkles,
  Truck,
  X,
  type LucideIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Chip as UiChip } from "@/components/ui/chip";
import { FilterGroup, FilterPanel } from "@/components/ui/filter-panel";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import { cartFromDraft, dueAtFromDraft, takeDraft } from "@/lib/agent-draft";
import { overviewLine, productTitle, productType, stockOverview, typeOptions, typeValue } from "@/lib/portal-stock";
import { cn } from "@/lib/utils";
import { groupFamilies, variantLabel, type Family } from "@/lib/stock-variants";

import {
  ClientDataBoundary,
  ClientModuleShell,
  EmptyModuleState,
  ModulePanel,
  clientOverviewQueryKey,
  createClientRequest,
  firstText,
  formatNumber,
  getInventoryItems,
  inventoryItemAvailable,
  inventoryItemClientCode,
  inventoryItemName,
  inventoryItemReserved,
  inventoryItemPhoto,
  inventoryItemSku,
  inventoryItemTotal,
  inventoryItemValue,
  normalizeSlug,
  type CreateClientRequestItem,
  type CreateClientRequestPayload,
  type InventoryItem,
} from "../../src/pages/client/shared";
import { splitVariant } from "@/lib/stock-variants";
import { BookUser, CalendarDays, MapPin, MessageSquareText, Printer, Save } from "lucide-react";
import { eventShortages, useEvents, useKits, useRecipients, useSaveEvent, useSaveKit, useSaveRecipient, type EventModel, type KitModel, type Recipient } from "./demo-api";
import { pick } from "../i18n/lang";

type StockViewMode = "lista" | "cards";
type StockFilter = "todos" | "disponiveis" | "baixo" | "zerado" | "arquivados";
type StockSort = "relevancia" | "maior-saldo" | "menor-saldo" | "nome";
type ProductAction = "restock" | "archive" | "restore";

type StockProduct = {
  key: string;
  sku: string;
  clientCode: string;
  clientItemCode?: string | null;
  name: string;
  category: string;
  available: number;
  reserved: number;
  total: number;
  value: number;
  photoUrl: string | null;
  /** Mínimo da ficha publicado no portal; sem ele, nunca é "baixo". */
  minimum?: number;
  /** Arquivado pela BTG e ainda sem saldo. */
  archived: boolean;
  sources: InventoryItem[];
};

type CartLine = {
  product: StockProduct;
  quantity: number;
};

/** Um destino do pedido: da agenda (recipientId) ou digitado na hora. */
type Destination = {
  key: string;
  recipientId?: string;
  name: string;
  address: string;
  contact?: string;
  size?: string;
  /** Tipo na agenda (Creator, Agência...): decide o que {nome} vira no cartão. */
  kind?: string;
  /** Mensagem só deste destino; sem ela vale a mensagem padrão do pedido. */
  message?: string;
  customMessage: boolean;
  save: boolean;
};

let destinationSeq = 0;

function emptyDestination(): Destination {
  destinationSeq += 1;
  return { key: `novo_${destinationSeq}`, name: "", address: "", contact: "", customMessage: false, save: false };
}

function destinationFromRecipient(recipient: Recipient): Destination {
  destinationSeq += 1;
  return {
    key: `${recipient.id}_${destinationSeq}`,
    recipientId: recipient.id,
    name: recipient.name,
    address: recipient.address,
    contact: recipient.contact,
    size: recipient.size,
    kind: recipient.kind,
    customMessage: false,
    save: false,
  };
}

/** Entrega do evento: véspera às 7h, no formato do campo datetime-local. */
function eveningBefore(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  date.setDate(date.getDate() - 1);
  date.setHours(7, 0, 0, 0);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T07:00`;
}

/** Cartão que vai dentro da caixa: até 280 caracteres. */
const CARD_LIMIT = 280;

/** {nome} vira o primeiro nome de pessoas e o nome inteiro de agências, eventos e escritórios. */
function greetingName(destination: Destination) {
  const name = destination.name.trim();
  if (destination.kind && destination.kind !== "Creator") return name;
  return name.split(/\s+/)[0] ?? name;
}

function cardMessageFor(destination: Destination, template: string) {
  if (destination.customMessage) return (destination.message ?? "").trim();
  // Em inglês o marcador é {name}; os dois funcionam nos dois idiomas.
  return template.trim().replace(/\{(nome|name)\}/gi, greetingName(destination) || pick("você", "you"));
}

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

/** Abre os cartões numa página para conferir e imprimir (é o que vai na caixa de cada destino). */
function printCards(cards: Array<{ name: string; address: string; message: string }>) {
  const html = `<!doctype html><html lang="${pick("pt-BR", "en")}"><head><meta charset="utf-8"><title>${pick("Cartões do pedido", "Order cards")}</title><style>
@page { size: A4; margin: 12mm; }
* { box-sizing: border-box; }
body { margin: 0; padding: 12mm; font-family: "Plus Jakarta Sans", "Segoe UI", system-ui, sans-serif; color: #17171c; background: #f4f4f6; }
.bar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8mm; font-size: 14px; }
.bar button { font: inherit; padding: 8px 16px; border: 0; border-radius: 8px; background: #1f5eea; color: #fff; cursor: pointer; }
.grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8mm; }
.card { background: #fff; border: 1px dashed #b8b8c2; border-radius: 4mm; padding: 9mm 8mm 6mm; min-height: 80mm; display: flex; flex-direction: column; break-inside: avoid; }
.to { font-size: 9pt; color: #6b6b76; letter-spacing: .06em; text-transform: uppercase; }
.name { font-size: 17pt; font-weight: 700; margin: 1mm 0 5mm; }
.msg { font-size: 12.5pt; line-height: 1.55; white-space: pre-wrap; flex: 1; }
.foot { margin-top: 6mm; padding-top: 3mm; border-top: 1px solid #ececf0; font-size: 8pt; color: #9a9aa4; }
@media print { body { padding: 0; background: #fff; } .bar { display: none; } }
</style></head><body><div class="bar"><strong>${pick(
    `${cards.length} ${cards.length === 1 ? "cartão" : "cartões"} para imprimir e pôr na caixa de cada destino`,
    `${cards.length} ${cards.length === 1 ? "card" : "cards"} to print and put in each recipient's box`,
  )}</strong><button onclick="print()">${pick("Imprimir", "Print")}</button></div><div class="grid">${cards
    .map(
      (card) =>
        `<section class="card"><div class="to">${pick("Para", "To")}</div><div class="name">${escapeHtml(card.name)}</div><div class="msg">${escapeHtml(card.message)}</div><div class="foot">${pick("Caixa de", "Box for")} ${escapeHtml(card.name)} · ${escapeHtml(card.address)}</div></section>`,
    )
    .join("")}</div></body></html>`;
  const page = window.open("", "_blank");
  if (!page) return false;
  page.document.open();
  page.document.write(html);
  page.document.close();
  return true;
}

function isBlankDestination(destination: Destination) {
  return !destination.name.trim() && !destination.address.trim();
}

/** Roupa com tamanho segue o tamanho do destinatário na agenda, quando há. */
function lineForDestination(line: CartLine, destination: Destination, products: StockProduct[]): CartLine {
  const size = destination.size?.trim().toUpperCase();
  const own = splitVariant(line.product.clientCode);
  if (!size || !own || own.variant === size) return line;
  const sibling = products.find((product) => {
    const variant = splitVariant(product.clientCode);
    return variant && variant.base === own.base && variant.variant === size;
  });
  return sibling ? { product: sibling, quantity: line.quantity } : line;
}

/** O pedido da demo leva a mensagem do cartão de cada destino. */
type DemoRequestPayload = CreateClientRequestPayload & { card_message?: string };

type OrderBatch = {
  payloads: DemoRequestPayload[];
  toSave: Destination[];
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
];

const STOCK_PAGE_SIZE = 48;
const GROUP_STORAGE_KEY = "dute.portal.agrupar-tamanhos";

const stockSortOptions: Array<{
  value: StockSort;
  label: string;
}> = [
  { value: "relevancia", label: "Mais relevantes" },
  { value: "maior-saldo", label: "Maior saldo" },
  { value: "menor-saldo", label: "Menor saldo" },
  { value: "nome", label: "Nome: A-Z" },
];

export function ClienteEstoque() {
  const [searchTerm, setSearchTerm] = useState("");
  const [viewMode, setViewMode] = useState<StockViewMode>("cards");
  const [stockFilter, setStockFilter] = useState<StockFilter>("todos");
  const [categoryFilter, setCategoryFilter] = useState("todos");
  const [sortMode, setSortMode] = useState<StockSort>("relevancia");
  const [visibleProductLimit, setVisibleProductLimit] =
    useState(STOCK_PAGE_SIZE);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [draftQuantities, setDraftQuantities] = useState<
    Record<string, number>
  >({});
  const [cartOpen, setCartOpen] = useState(false);
  const [selectedProductKey, setSelectedProductKey] = useState<string | null>(
    null,
  );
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
  const [orderName, setOrderName] = useState("");
  const [cartExpanded, setCartExpanded] = useState(false);
  const [destinations, setDestinations] = useState<Destination[]>(() => [emptyDestination()]);
  const kitsQuery = useKits();
  const eventsQuery = useEvents();
  const recipientsQuery = useRecipients();
  const saveKit = useSaveKit();
  const saveEvent = useSaveEvent();
  const saveRecipient = useSaveRecipient();
  const [dueAt, setDueAt] = useState("");
  const [notes, setNotes] = useState("");
  const [cardMessage, setCardMessage] = useState("");
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const searchParams = new URLSearchParams(useSearch());
  const wantsDraft = searchParams.get("rascunho") === "1";
  // Atalhos das telas Kits (?kit=), Eventos (?evento=) e Destinatários (?para=).
  const wantsKit = searchParams.get("kit");
  const wantsEvent = searchParams.get("evento");
  const wantsRecipient = searchParams.get("para");

  function applyKit(kit: KitModel, products: StockProduct[]) {
    const next: Record<string, number> = {};
    const missing: string[] = [];
    for (const item of kit.items) {
      const product = products.find((entry) => entry.sku === item.sku);
      if (product && product.available > 0) next[product.key] = (next[product.key] ?? 0) + item.quantity;
      else missing.push(item.name);
    }
    setCart(next);
    setOrderName((current) => current || kit.name);
    if (kit.message) setCardMessage(kit.message);
    setCartOpen(true);
    toast({
      title: `${kit.name} no pedido`,
      description: missing.length ? `Sem saldo agora: ${missing.join(", ")}.` : "Agora escolha os destinos e envie.",
    });
  }

  /** Evento modelo no pedido: itens, local, entrega na véspera às 7h e as instruções de montagem e retorno. */
  function applyEvent(event: EventModel, products: StockProduct[]) {
    const next: Record<string, number> = {};
    const available = new Map(products.map((product) => [product.sku, product.available]));
    for (const item of event.items) {
      const product = products.find((entry) => entry.sku === item.sku);
      if (product && product.available > 0) next[product.key] = (next[product.key] ?? 0) + Math.min(item.quantity, product.available);
    }
    const short = eventShortages(event, available);
    setCart(next);
    setOrderName(event.name);
    setDestinations([{ ...emptyDestination(), name: event.venue, address: event.address, kind: "Evento" }]);
    setDueAt(event.next_date ? eveningBefore(event.next_date) : "");
    setNotes([event.schedule, event.logistics].filter(Boolean).join(" · "));
    setCartOpen(true);
    toast({
      title: pick(`${event.name} no pedido`, `${event.name} added to the order`),
      description: short.length
        ? pick(`Confira antes de enviar. Falta: ${short.map((item) => item.name).join(", ")}.`, `Check before sending. Short: ${short.map((item) => item.name).join(", ")}.`)
        : pick("Local, data e montagem já preenchidos. Confira e envie.", "Venue, date and setup are filled in. Check and send."),
    });
  }

  function applyPreset(products: StockProduct[]) {
    navigate("/portal/estoque", { replace: true });
    const kit = wantsKit ? kitsQuery.data?.find((entry) => entry.id === wantsKit) : undefined;
    const event = wantsEvent ? eventsQuery.data?.find((entry) => entry.id === wantsEvent) : undefined;
    const recipient = wantsRecipient ? recipientsQuery.data?.find((entry) => entry.id === wantsRecipient) : undefined;
    if (kit) applyKit(kit, products);
    if (event) applyEvent(event, products);
    if (recipient) setDestinations([destinationFromRecipient(recipient)]);
    setCartOpen(true);
  }

  /** Rascunho do Agent Dute: preenche o pedido; quem envia é a pessoa. */
  function applyDraft(products: StockProduct[]) {
    navigate("/portal/estoque", { replace: true });
    const draft = takeDraft("pedido");
    if (!draft) return;
    const { cart: draftCart, missing } = cartFromDraft(products, draft);
    setCart(draftCart);
    setDestinations([draft.destino ? { ...emptyDestination(), name: draft.destino, address: draft.destino } : emptyDestination()]);
    setDueAt(dueAtFromDraft(draft.prazo, draft.hora));
    setOrderName(draft.nome ?? "");
    setNotes(draft.observacoes ?? "");
    setCartOpen(true);
    toast({
      title: "Rascunho do Agent Dute no pedido",
      description: missing.length
        ? `Confira e envie. Sem saldo agora: ${missing.join(", ")}.`
        : "Confira os itens, o destino e a data, e envie quando estiver certo.",
    });
  }

  const requestMutation = useMutation({
    mutationFn: async ({ payloads, toSave }: OrderBatch) => {
      for (const payload of payloads) await createClientRequest(payload);
      for (const destination of toSave) {
        await saveRecipient.mutateAsync({
          name: destination.name.trim(),
          kind: "Creator",
          address: destination.address.trim(),
          contact: destination.contact?.trim() || undefined,
        });
      }
      return payloads.length;
    },
    onSuccess: (count) => {
      toast({
        title: count > 1 ? `${formatNumber(count)} pedidos enviados para a Dutelog` : "Pedido enviado para a Dutelog",
        description:
          count > 1
            ? "Um pedido por destino, cada um com separação, entrega e comprovante próprios."
            : "Acompanhe a separação e a entrega em Pedidos.",
      });
      setCart({});
      setCartOpen(false);
      setOrderName("");
      setDestinations([emptyDestination()]);
      setCardMessage("");
      setDueAt("");
      setNotes("");
      void invalidateClientData(queryClient);
      navigate("/portal/pedidos");
    },
    onError: (error) => {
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

  const productActionMutation = useMutation({
    mutationFn: async (command: ProductActionCommand) => {
      if (command.action === "restock") {
        await createClientRequest(buildReplenishmentRequest(command.product));
        return command;
      }
      // Arquivar é do servidor (setClientItemArchived): valida saldo zero e
      // o cliente, grava quem arquivou e registra o evento.
      for (const id of archiveIds(command.product)) {
        await setItemArchived(id, command.action === "archive");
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

      void invalidateClientData(queryClient);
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
    <ClientDataBoundary>
      {(overview) => {
        const rawItems = getInventoryItems(overview);
        const products = groupInventoryProducts(rawItems);
        const productByKey = new Map(
          products.map((product) => [product.key, product]),
        );
        const cartLines = getCartLines(cart, productByKey);
        const draftLoader = wantsDraft ? (
          <DraftLoader products={products} onLoad={applyDraft} />
        ) : (wantsKit || wantsEvent || wantsRecipient) && kitsQuery.data && eventsQuery.data && recipientsQuery.data ? (
          <DraftLoader key="preset" products={products} onLoad={applyPreset} />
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
        const filterCounts: Record<StockFilter, number> = {
          todos: summary.items,
          disponiveis: summary.withStock,
          baixo: summary.low,
          zerado: summary.zero,
          arquivados: summary.archived,
        };
        const filteredProducts = filterProducts({
          products,
          cart,
          searchTerm,
          categoryFilter,
          stockFilter,
        });
        const sortedProducts = sortProducts(filteredProducts, cart, sortMode);
        const visibleProducts = sortedProducts.slice(0, visibleProductLimit);
        const families = groupFamilies(
          sortedProducts,
          (product) => product.clientItemCode ?? product.clientCode,
          (product) => product.key,
          groupVariants,
        );
        const visibleFamilies = families.slice(0, visibleProductLimit);
        const hasMoreProducts =
          viewMode === "cards"
            ? visibleFamilies.length < families.length
            : visibleProducts.length < sortedProducts.length;
        const hasActiveFilters =
          Boolean(searchTerm.trim()) ||
          stockFilter !== "todos" ||
          categoryFilter !== "todos" ||
          sortMode !== "relevancia";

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

        function updateCategoryFilter(value: string) {
          setCategoryFilter(value);
          resetVisibleProducts();
        }

        function updateSortMode(value: StockSort) {
          setSortMode(value);
          resetVisibleProducts();
        }

        function clearCatalogFilters() {
          setSearchTerm("");
          setStockFilter("todos");
          setCategoryFilter("todos");
          setSortMode("relevancia");
          resetVisibleProducts();
        }
        function getDraftQuantity(product: StockProduct) {
          const max = liveAvailableForProduct(product, cart);
          if (max <= 0) return 0;
          return clampQuantity(draftQuantities[product.key] ?? 1, max);
        }

        function updateDraftQuantity(product: StockProduct, quantity: number) {
          const max = liveAvailableForProduct(product, cart);
          setDraftQuantities((current) => ({
            ...current,
            [product.key]: max <= 0 ? 0 : clampQuantity(quantity, max),
          }));
        }

        function addDraftToCart(product: StockProduct) {
          const liveAvailable = liveAvailableForProduct(product, cart);
          const quantity = Math.min(getDraftQuantity(product), liveAvailable);

          if (quantity <= 0) {
            toast({
              title: "Informe a quantidade",
              description: "Use +/− ou digite quantas peças deseja pedir.",
              variant: "destructive",
            });
            return;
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
          setSelectedProductKey(null);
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

        function requestReplenishment(product: StockProduct) {
          productActionMutation.mutate({ action: "restock", product });
        }

        function requestArchive(product: StockProduct) {
          productActionMutation.mutate({
            action: product.archived ? "restore" : "archive",
            product,
          });
        }

        function submitCart() {
          if (cartLines.length === 0) {
            toast({
              title: "Nenhum item selecionado",
              description: "Selecione ao menos um item para montar o pedido.",
              variant: "destructive",
            });
            return;
          }

          const targets = destinations.filter((destination) => !isBlankDestination(destination));
          if (!targets.length || targets.some((destination) => !destination.name.trim() || !destination.address.trim())) {
            toast({
              title: "Informe para onde entregar",
              description: "Cada destino precisa de nome e endereço.",
              variant: "destructive",
            });
            return;
          }

          // Saldo para todos os destinos de uma vez, já com o tamanho de cada um.
          const plan = targets.map((destination) => ({
            destination,
            lines: cartLines.map((line) => lineForDestination(line, destination, products)),
          }));
          const need = new Map<string, { product: StockProduct; quantity: number }>();
          for (const step of plan) {
            for (const line of step.lines) {
              const current = need.get(line.product.key) ?? { product: line.product, quantity: 0 };
              current.quantity += line.quantity;
              need.set(line.product.key, current);
            }
          }
          const short = [...need.values()].find((entry) => entry.quantity > entry.product.available);
          if (short) {
            toast({
              title: "Saldo insuficiente para todos os destinos",
              description: `${productTitle(short.product)}${short.product.clientCode.includes(".") ? ` (${short.product.clientCode})` : ""}: precisa de ${formatNumber(short.quantity)}, há ${formatNumber(short.product.available)} livres.`,
              variant: "destructive",
            });
            return;
          }

          const longCard = targets.find((destination) => cardMessageFor(destination, cardMessage).length > CARD_LIMIT);
          if (longCard) {
            toast({
              title: "Mensagem longa demais para o cartão",
              description: `A de ${longCard.name.trim()} passa de ${CARD_LIMIT} caracteres.`,
              variant: "destructive",
            });
            return;
          }

          const many = plan.length > 1;
          const payloads: DemoRequestPayload[] = plan.map(({ destination, lines }) => ({
            type: "retirada",
            priority: "normal",
            // Sem nome, o Início mostra "Pedido de dd/mm".
            title: many ? `${orderName.trim() || pick("Envio", "Shipment")} · ${destination.name.trim()}` : orderName.trim() || undefined,
            description: [
              `${pick("Entrega para", "Deliver to")} ${destination.name.trim()} · ${destination.address.trim()}`,
              destination.contact?.trim() ? `${pick("Contato", "Contact")}: ${destination.contact.trim()}` : "",
              cardMessageFor(destination, cardMessage) ? `${pick("Cartão", "Card")}: “${cardMessageFor(destination, cardMessage)}”` : "",
              notes.trim(),
            ]
              .filter(Boolean)
              .join(" | "),
            destination: `${destination.name.trim()} · ${destination.address.trim()}`,
            due_at: dueAt ? new Date(dueAt).toISOString() : undefined,
            items: buildCartRequestItems(lines),
            card_message: cardMessageFor(destination, cardMessage) || undefined,
          }));
          requestMutation.mutate({
            payloads,
            toSave: targets.filter((destination) => destination.save && !destination.recipientId),
          });
        }

        return (
          <ClientModuleShell
            overview={overview}
            title="Estoque"
            description={products.length ? overviewLine(summary) : undefined}
            icon={Box}
            className="max-w-[1720px]"
          >
            {draftLoader}
            {products.length > 0 ? (
              <MarketplaceToolbar
                searchTerm={searchTerm}
                stockFilter={stockFilter}
                categoryFilter={categoryFilter}
                categories={categories}
                sortMode={sortMode}
                viewMode={viewMode}
                groupVariants={groupVariants}
                onGroupVariantsChange={setGroupVariants}
                cartQuantity={cartQuantity}
                cartOpen={cartOpen}
                filterCounts={filterCounts}
                hasActiveFilters={hasActiveFilters}
                onSearchChange={updateSearch}
                onStockFilterChange={updateStockFilter}
                onCategoryFilterChange={updateCategoryFilter}
                onSortModeChange={updateSortMode}
                onViewModeChange={setViewMode}
                onClearFilters={clearCatalogFilters}
                onCartToggle={() => {
                  setCartOpen((current) => !current);
                  setSelectedProductKey(null);
                }}
              />
            ) : null}

            <section className="min-h-0 flex-1 overflow-x-hidden">
              <div className="min-w-0 space-y-4 overflow-x-hidden">
                {products.length > 0 ? (
                  filteredProducts.length > 0 ? (
                    viewMode === "lista" ? (
                      <StockList
                        products={visibleProducts}
                        cart={cart}
                        draftQuantities={draftQuantities}
                        onDraftQuantityChange={updateDraftQuantity}
                        onAdd={addDraftToCart}
                        onDetails={(product) => {
                          setSelectedProductKey(product.key);
                          setCartOpen(false);
                        }}
                        onReplenish={requestReplenishment}
                        onArchive={requestArchive}
                      />
                    ) : (
                      <FamilyGrid
                        families={visibleFamilies}
                        cart={cart}
                        draftQuantities={draftQuantities}
                        onDraftQuantityChange={updateDraftQuantity}
                        onAdd={addDraftToCart}
                        onDetails={(product) => {
                          setSelectedProductKey(product.key);
                          setCartOpen(false);
                        }}
                        onReplenish={requestReplenishment}
                        onArchive={requestArchive}
                      />
                    )
                  ) : (
                    <EmptyModuleState
                      title="Nenhum produto encontrado"
                      description="Ajuste a busca, filtros de estoque ou categoria."
                      icon={Search}
                    />
                  )
                ) : (
                  <OpeningInventoryState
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

            {cartOpen ? (
              <SideDrawer onClose={() => setCartOpen(false)} wide={cartExpanded}>
                <CartPanel
                  expanded={cartExpanded}
                  onToggleExpanded={() => setCartExpanded((current) => !current)}
                  lines={cartLines}
                  orderName={orderName}
                  onOrderNameChange={setOrderName}
                  destinations={destinations}
                  onDestinationsChange={setDestinations}
                  recipients={recipientsQuery.data ?? []}
                  kits={kitsQuery.data ?? []}
                  events={eventsQuery.data ?? []}
                  onApplyKit={(kit) => applyKit(kit, products)}
                  onApplyEvent={(event) => applyEvent(event, products)}
                  savingKit={saveKit.isPending || saveEvent.isPending}
                  onSaveEvent={(name) => {
                    const place = destinations.find((destination) => !isBlankDestination(destination));
                    saveEvent.mutate(
                      {
                        name,
                        venue: place?.name.trim() ?? "",
                        address: place?.address.trim() ?? "",
                        next_date: dueAt ? new Date(dueAt).toISOString() : undefined,
                        schedule: notes.trim() || undefined,
                        items: cartLines.map((line) => ({ sku: line.product.sku, name: productTitle(line.product) + (splitVariant(line.product.clientCode) ? ` · ${splitVariant(line.product.clientCode)!.variant}` : ""), quantity: line.quantity })),
                      },
                      {
                        onSuccess: () => toast({ title: pick("Evento salvo", "Event saved"), description: pick(`${name} está em Eventos, pronto para a próxima edição.`, `${name} is in Events, ready for the next edition.`) }),
                        onError: (error) => toast({ title: pick("Evento não salvo", "Event not saved"), description: error instanceof Error ? error.message : "", variant: "destructive" }),
                      },
                    );
                  }}
                  onSaveKit={(name) =>
                    saveKit.mutate(
                      {
                        name,
                        message: cardMessage.trim() || undefined,
                        items: cartLines.map((line) => ({ sku: line.product.sku, name: productTitle(line.product) + (splitVariant(line.product.clientCode) ? ` · ${splitVariant(line.product.clientCode)!.variant}` : ""), quantity: line.quantity })),
                      },
                      {
                        onSuccess: () => toast({ title: "Kit salvo", description: `${name} está em Kits, pronto para os próximos envios.` }),
                        onError: (error) => toast({ title: "Kit não salvo", description: error instanceof Error ? error.message : "", variant: "destructive" }),
                      },
                    )
                  }
                  dueAt={dueAt}
                  notes={notes}
                  cardMessage={cardMessage}
                  onCardMessageChange={setCardMessage}
                  isSubmitting={requestMutation.isPending}
                  onClose={() => setCartOpen(false)}
                  onDueAtChange={setDueAt}
                  onNotesChange={setNotes}
                  onIncrement={(product) => addSingleToCart(product)}
                  onDecrement={(product) =>
                    setCartQuantity(product, (cart[product.key] ?? 0) - 1)
                  }
                  onQuantityChange={setCartQuantity}
                  onRemove={removeFromCart}
                  onSubmit={submitCart}
                />
              </SideDrawer>
            ) : selectedProduct ? (
              <SideDrawer onClose={() => setSelectedProductKey(null)}>
                <ProductDetailPanel
                  product={selectedProduct}
                  cart={cart}
                  draftQuantity={getDraftQuantity(selectedProduct)}
                  isPending={productActionMutation.isPending}
                  onClose={() => setSelectedProductKey(null)}
                  onDraftQuantityChange={(quantity) =>
                    updateDraftQuantity(selectedProduct, quantity)
                  }
                  onAdd={() => addDraftToCart(selectedProduct)}
                  onReplenish={() => requestReplenishment(selectedProduct)}
                  onArchive={() => requestArchive(selectedProduct)}
                />
              </SideDrawer>
            ) : null}

            {/* Celular: o pedido sempre à vista, sem subir até a barra. */}
            {cartQuantity > 0 && !cartOpen ? (
              <button
                type="button"
                onClick={() => {
                  setCartOpen(true);
                  setSelectedProductKey(null);
                }}
                className="fixed inset-x-4 z-40 flex min-h-11 touch-manipulation items-center justify-between rounded-2xl bg-foreground px-4 py-3 text-sm font-semibold text-background shadow-lg active:brightness-90 md:hidden bottom-[calc(var(--altura-da-barra-de-baixo)+env(safe-area-inset-bottom)+0.5rem)]"
              >
                <span>
                  Pedido · {formatNumber(cartLines.length)} {cartLines.length === 1 ? "item" : "itens"} · {formatNumber(cartQuantity)}{" "}
                  {cartQuantity === 1 ? "peça" : "peças"}
                </span>
                <span>Ver ›</span>
              </button>
            ) : null}
          </ClientModuleShell>
        );
      }}
    </ClientDataBoundary>
  );
}

function OpeningInventoryState({
  onNotifyDelivery,
}: {
  onNotifyDelivery: () => void;
}) {
  return (
    <div className="flex min-h-[360px] flex-col items-center justify-center rounded-lg border border-dashed border-border bg-card px-6 py-12 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-lg border border-border bg-card text-primary">
        <Package className="h-6 w-6" aria-hidden="true" />
      </span>
      <h2 className="mt-5 text-lg font-semibold text-foreground">
        Inventário inicial em andamento
      </h2>
      <p className="mt-2 max-w-xl text-sm leading-6 text-muted-foreground">
        A Dutelog está contando e cadastrando os produtos. Os saldos aparecerão aqui somente depois da conferência física.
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

function MarketplaceToolbar({
  searchTerm,
  stockFilter,
  categoryFilter,
  categories,
  sortMode,
  viewMode,
  groupVariants,
  onGroupVariantsChange,
  cartQuantity,
  cartOpen,
  filterCounts,
  hasActiveFilters,
  onSearchChange,
  onStockFilterChange,
  onCategoryFilterChange,
  onSortModeChange,
  onViewModeChange,
  onClearFilters,
  onCartToggle,
}: {
  searchTerm: string;
  stockFilter: StockFilter;
  categoryFilter: string;
  categories: Array<{ value: string; label: string; count: number }>;
  sortMode: StockSort;
  viewMode: StockViewMode;
  groupVariants: boolean;
  onGroupVariantsChange: (value: boolean) => void;
  cartQuantity: number;
  cartOpen: boolean;
  filterCounts: Record<StockFilter, number>;
  hasActiveFilters: boolean;
  onSearchChange: (value: string) => void;
  onStockFilterChange: (value: StockFilter) => void;
  onCategoryFilterChange: (value: string) => void;
  onSortModeChange: (value: StockSort) => void;
  onViewModeChange: (value: StockViewMode) => void;
  onClearFilters: () => void;
  onCartToggle: () => void;
}) {
  return (
    <section
      data-testid="stock-toolbar"
      className="sticky top-0 z-20 shrink-0 rounded-lg border border-border bg-card p-3 sm:p-4"
    >
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={searchTerm}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="Buscar por nome, código ou tipo"
            aria-label="Buscar por nome, código ou tipo"
            className="h-11 rounded-lg border-border bg-card pl-11 text-sm"
          />
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <div
            role="group"
            aria-label="Formato de visualização"
            className="flex items-center gap-1 rounded-md border border-border bg-card p-1"
          >
            <ViewModeButton
              active={viewMode === "cards"}
              icon={Grid2X2}
              label="Cards"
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
              <span className="hidden sm:inline">Agrupar tamanhos</span>
              <span className="sm:hidden">Tamanhos</span>
            </button>
          ) : null}
          <button
            type="button"
            onClick={onCartToggle}
            aria-expanded={cartOpen}
            aria-label={`Abrir pedido com ${formatNumber(cartQuantity)} item(ns)`}
            className={cn(
              "relative hidden h-11 cursor-pointer items-center gap-2 rounded-lg border px-3.5 text-sm font-medium transition hover:bg-surface-hover active:translate-y-px md:flex",
              cartOpen
                ? "border-primary/25 bg-primary/10 text-primary"
                : "border-border bg-card text-foreground",
            )}
          >
            <ShoppingCart className="h-4 w-4" aria-hidden="true" />
            Pedido
            <span
              className={cn(
                "flex min-w-7 items-center justify-center rounded-full px-2 py-1 text-xs font-semibold",
                cartQuantity > 0
                  ? "bg-primary text-white"
                  : "bg-muted text-muted-foreground",
              )}
            >
              {formatNumber(cartQuantity)}
            </span>
          </button>
        </div>
      </div>

      {/* Uma linha só: situação à esquerda (rola se faltar espaço), tipo e
          ordem à direita. No celular a situação vira o painel "Filtros". */}
      <div className="mt-3 flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
        <FilterPanel
          className="min-w-0 flex-1 md:flex-nowrap md:overflow-x-auto md:pb-0.5"
          summary={
            stockFilter === "todos"
              ? undefined
              : stockFilterOptions.find((option) => option.value === stockFilter)?.label
          }
        >
          <FilterGroup label="Situação" className="md:flex-nowrap">
            {stockFilterOptions.map((option) => (
              <FilterChip
                key={option.value}
                active={stockFilter === option.value}
                label={option.value === "arquivados" && !filterCounts.arquivados ? option.label : `${option.label} · ${formatNumber(filterCounts[option.value])}`}
                onClick={() => onStockFilterChange(option.value)}
              />
            ))}
          </FilterGroup>
        </FilterPanel>

        <div className="flex shrink-0 flex-wrap items-center gap-2 lg:flex-nowrap">
          {/* Tipo (POLO, SACOLA…) sempre como seletor: em chips disputava a linha com a situação. */}
          {categories.length > 2 ? (
            <CatalogSelect
              ariaLabel="Filtrar por tipo"
              icon={SlidersHorizontal}
              value={categoryFilter}
              onChange={onCategoryFilterChange}
              options={categories.map((category) => ({
                value: category.value,
                label: `${category.label} (${formatNumber(category.count)})`,
              }))}
            />
          ) : null}
          <CatalogSelect
            ariaLabel="Ordenar produtos"
            icon={ArrowDownWideNarrow}
            value={sortMode}
            onChange={(value) => onSortModeChange(value as StockSort)}
            options={stockSortOptions}
          />
          {hasActiveFilters ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onClearFilters}
              className="cursor-pointer text-muted-foreground"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Limpar
            </Button>
          ) : null}
        </div>
      </div>

    </section>
  );
}

function CatalogSelect({
  ariaLabel,
  icon: Icon,
  value,
  options,
  onChange,
}: {
  ariaLabel: string;
  icon: LucideIcon;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex h-9 min-w-[178px] cursor-pointer items-center gap-2 rounded-md border border-border bg-card px-3 text-xs text-muted-foreground transition hover:bg-card focus-within:ring-2 focus-within:ring-ring/25">
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <select
        aria-label={ariaLabel}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="min-w-0 flex-1 cursor-pointer appearance-none bg-transparent text-xs font-medium text-foreground outline-none"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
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

function StockList({
  products,
  cart,
  draftQuantities,
  onDraftQuantityChange,
  onAdd,
  onDetails,
  onReplenish,
  onArchive,
}: {
  products: StockProduct[];
  cart: Record<string, number>;
  draftQuantities: Record<string, number>;
  onDraftQuantityChange: (product: StockProduct, quantity: number) => void;
  onAdd: (product: StockProduct) => void;
  onDetails: (product: StockProduct) => void;
  onReplenish: (product: StockProduct) => void;
  onArchive: (product: StockProduct) => void;
}) {
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card">
      <Table className="min-w-[860px]">
        <TableHeader className="sticky top-0 z-10 bg-card">
          <TableRow>
            <TableHead className="w-[170px]">Código</TableHead>
            <TableHead className="min-w-[300px]">Produto</TableHead>
            <TableHead className="text-right">Disponível</TableHead>
            <TableHead className="text-right">Reservado</TableHead>
            <TableHead className="w-[270px] text-right">Pedido</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {products.map((product) => {
            const liveAvailable = liveAvailableForProduct(product, cart);
            const draftQuantity = draftQuantityForProduct(
              product,
              cart,
              draftQuantities,
            );
            const status = productStatus(product, liveAvailable);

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
                    title={productTitle(product)}
                  >
                    {productTitle(product)}
                  </button>
                  <span className="ml-2 text-xs text-muted-foreground">{productType(product)}</span>
                  <div className="mt-1 flex flex-wrap gap-2">
                    <StockBadge status={status} />
                    {cart[product.key] ? (
                      <span className="rounded-full border border-primary/20 bg-primary/10 px-2 py-0.5 text-xs text-primary">
                        {formatNumber(cart[product.key])} no pedido
                      </span>
                    ) : null}
                  </div>
                </TableCell>
                <TableCell className="text-right">
                  <p className="font-semibold text-foreground">
                    {formatNumber(liveAvailable)}
                  </p>

                </TableCell>
                <TableCell className="text-right text-muted-foreground">
                  {formatNumber(product.reserved)}
                </TableCell>
                <TableCell>
                  <div className="flex justify-end gap-2">
                    {product.available > 0 ? (
                      <>
                        <QuantityStepper
                          label={product.name}
                          value={draftQuantity}
                          max={liveAvailable}
                          onChange={(quantity) =>
                            onDraftQuantityChange(product, quantity)
                          }
                        />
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
                      </>
                    ) : (
                      <ZeroStockActions
                        compact
                        archived={product.archived}
                        onReplenish={() => onReplenish(product)}
                        onArchive={() => onArchive(product)}
                      />
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="cursor-pointer"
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

function SideDrawer({
  children,
  onClose,
  wide = false,
}: {
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  // Esc fecha, como o clique fora; o pedido continua guardado.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);
  // Fundo escuro sem desfoque e painel opaco: atrás há uma vitrine de
  // fotos, e o painel translúcido ficava ilegível.
  return (
    <div className="fixed inset-0 z-[80] flex justify-end bg-black/35 p-3 sm:p-5">
      <button
        type="button"
        className="absolute inset-0 cursor-default"
        onClick={onClose}
        aria-label="Fechar painel"
      />
      <div
        className={cn(
          "relative z-[1] h-full w-full overflow-hidden rounded-lg",
          wide ? "max-w-[1200px]" : "max-w-[440px]",
        )}
      >
        {children}
      </div>
    </div>
  );
}

function FamilyGrid({
  families,
  cart,
  draftQuantities,
  onDraftQuantityChange,
  onAdd,
  onDetails,
  onReplenish,
  onArchive,
}: {
  families: Family<StockProduct>[];
  cart: Record<string, number>;
  draftQuantities: Record<string, number>;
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
 * Um card por produto. Com tamanhos agrupados, a pessoa escolhe a variação
 * nos botões (cada um com o disponível) e adiciona daquele tamanho.
 */
function FamilyCard({
  family,
  cart,
  draftQuantities,
  onDraftQuantityChange,
  onAdd,
  onDetails,
  onReplenish,
  onArchive,
}: {
  family: Family<StockProduct>;
  cart: Record<string, number>;
  draftQuantities: Record<string, number>;
  onDraftQuantityChange: (product: StockProduct, quantity: number) => void;
  onAdd: (product: StockProduct) => void;
  onDetails: (product: StockProduct) => void;
  onReplenish: (product: StockProduct) => void;
  onArchive: (product: StockProduct) => void;
}) {
  const firstAvailable =
    family.variants.find((entry) => liveAvailableForProduct(entry.item, cart) > 0) ?? family.variants[0];
  const [selectedKey, setSelectedKey] = useState(firstAvailable.item.key);
  const selected =
    family.variants.find((entry) => entry.item.key === selectedKey) ?? firstAvailable;
  const product = selected.item;
  const liveAvailable = liveAvailableForProduct(product, cart);
  const draftQuantity = draftQuantityForProduct(product, cart, draftQuantities);
  const inCart = family.variants.reduce((sum, entry) => sum + (cart[entry.item.key] ?? 0), 0);
  const familyAvailable = family.variants.reduce((sum, entry) => sum + entry.item.available, 0);
  const photo = family.variants.find((entry) => entry.item.photoUrl)?.item ?? product;
  const status = productStatus(
    { ...product, available: familyAvailable },
    family.variants.reduce((sum, entry) => sum + liveAvailableForProduct(entry.item, cart), 0),
  );
  const title = productTitle(product);
  // Tamanho único ("U") não precisa de botão: o disponível já diz tudo.
  const showVariants = family.variants.length > 1;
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
          <ProductVisual product={photo} status={status} inCart={inCart} />
        </button>
      ) : null}

      <div className="flex flex-1 flex-col gap-2.5 p-3.5">
        {!hasPhoto && (inCart > 0 || status === "zero" || status === "low") ? (
          <div>
            <StockBadge status={status} compact inCart={inCart} />
          </div>
        ) : null}
        <div className="min-w-0">
          <p className="truncate text-xs uppercase tracking-wide text-muted-foreground">
            {product.name} · {family.base || product.clientCode}
          </p>
          <button
            type="button"
            onClick={() => onDetails(product)}
            className="mt-0.5 line-clamp-2 w-full cursor-pointer text-left text-sm font-semibold leading-5 hover:text-primary"
          >
            {title}
          </button>
        </div>

        {showVariants ? (
          <div role="group" aria-label="Tamanho" className="flex flex-wrap gap-1.5">
            {family.variants.map((entry) => {
              const available = liveAvailableForProduct(entry.item, cart);
              const active = entry.item.key === product.key;
              return (
                <button
                  key={entry.item.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSelectedKey(entry.item.key)}
                  className={cn(
                    "flex min-w-[44px] cursor-pointer flex-col items-center rounded-md border px-2 py-1 leading-tight transition",
                    active
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border text-foreground hover:border-primary/40",
                    entry.item.available <= 0 && !active && "text-muted-foreground/60",
                  )}
                >
                  <span className={cn("text-xs font-semibold", entry.item.available <= 0 && "line-through")}>
                    {variantLabel(entry.variant ?? entry.item.clientCode)}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {entry.item.available <= 0 ? "esgotado" : `${formatNumber(available)} disp.`}
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}

        <p className="text-xs text-muted-foreground">
          {product.available > 0 ? (
            <>
              <span className="text-base font-semibold text-foreground">{formatNumber(liveAvailable)}</span>{" "}
              {showVariants ? "disponíveis neste tamanho" : "disponíveis"}
            </>
          ) : (
            "Sem saldo no momento"
          )}
        </p>

        {/* Contador e "Adicionar" lado a lado só quando cabem (240px de conteúdo:
            contador de 114px, espaço e botão de ~110px); abaixo disso, empilhados,
            com o botão em largura total. Antes o botão vazava para fora do card. */}
        <div className="@container mt-auto pt-1">
          {product.available > 0 ? (
            <div className="flex flex-col items-start gap-2 @min-[240px]:flex-row @min-[240px]:items-center">
              <QuantityStepper
                compact
                label={title}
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
          ) : (
            <ZeroStockActions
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

const CART_SEARCH_FROM = 8;

/**
 * Pedido em montagem. Linhas compactas e busca para pedidos grandes (já
 * houve pedido com mais de 1.000 itens); "Tela cheia" abre a revisão em
 * duas colunas, itens à esquerda e dados do pedido à direita.
 */
function CartPanel({
  lines,
  orderName,
  destinations,
  recipients,
  kits,
  events,
  dueAt,
  notes,
  cardMessage,
  onCardMessageChange,
  isSubmitting,
  savingKit,
  expanded,
  onToggleExpanded,
  onClose,
  onOrderNameChange,
  onDestinationsChange,
  onApplyKit,
  onApplyEvent,
  onSaveKit,
  onSaveEvent,
  onDueAtChange,
  onNotesChange,
  onIncrement,
  onDecrement,
  onQuantityChange,
  onRemove,
  onSubmit,
}: {
  lines: CartLine[];
  orderName: string;
  destinations: Destination[];
  recipients: Recipient[];
  kits: KitModel[];
  events: EventModel[];
  dueAt: string;
  notes: string;
  cardMessage: string;
  onCardMessageChange: (value: string) => void;
  isSubmitting: boolean;
  savingKit: boolean;
  expanded: boolean;
  onToggleExpanded: () => void;
  onClose: () => void;
  onOrderNameChange: (value: string) => void;
  onDestinationsChange: (value: Destination[]) => void;
  onApplyKit: (kit: KitModel) => void;
  onApplyEvent: (event: EventModel) => void;
  onSaveKit: (name: string) => void;
  onSaveEvent: (name: string) => void;
  onDueAtChange: (value: string) => void;
  onNotesChange: (value: string) => void;
  onIncrement: (product: StockProduct) => void;
  onDecrement: (product: StockProduct) => void;
  onQuantityChange: (product: StockProduct, quantity: number) => void;
  onRemove: (product: StockProduct) => void;
  onSubmit: () => void;
}) {
  const [query, setQuery] = useState("");
  const [picking, setPicking] = useState(false);
  const [kitName, setKitName] = useState<string | null>(null);
  // O mesmo campo de nome serve para salvar como kit ou como evento.
  const [saveAs, setSaveAs] = useState<"kit" | "evento">("kit");
  const perDestination = lines.reduce((sum, line) => sum + line.quantity, 0);
  const destinationCount = Math.max(1, destinations.filter((destination) => !isBlankDestination(destination)).length);
  const totalQuantity = perDestination * destinationCount;
  const hasSizedLine = lines.some((line) => splitVariant(line.product.clientCode));
  const cards = destinations
    .filter((destination) => !isBlankDestination(destination))
    .map((destination) => ({ name: destination.name.trim(), address: destination.address.trim(), message: cardMessageFor(destination, cardMessage) }))
    .filter((card) => card.message);
  const needle = normalizeSlug(query);
  const shownLines = needle
    ? lines.filter((line) =>
        normalizeSlug(
          [line.product.name, line.product.category, line.product.clientCode, line.product.clientItemCode]
            .filter(Boolean)
            .join(" "),
        ).includes(needle),
      )
    : lines;

  function updateDestination(key: string, patch: Partial<Destination>) {
    onDestinationsChange(destinations.map((destination) => (destination.key === key ? { ...destination, ...patch } : destination)));
  }

  function removeDestination(key: string) {
    const next = destinations.filter((destination) => destination.key !== key);
    onDestinationsChange(next.length ? next : [emptyDestination()]);
  }

  function addFromBook(selected: Recipient[]) {
    const kept = destinations.filter((destination) => !isBlankDestination(destination));
    const already = new Set(kept.map((destination) => destination.recipientId).filter(Boolean));
    const added = selected.filter((recipient) => !already.has(recipient.id)).map(destinationFromRecipient);
    onDestinationsChange([...kept, ...added].length ? [...kept, ...added] : [emptyDestination()]);
    setPicking(false);
  }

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
        {shownLines.map((line) => (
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
                {productTitle(line.product)}
                {splitVariant(line.product.clientCode) ? ` · ${splitVariant(line.product.clientCode)!.variant}` : ""}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {line.product.clientCode} · {formatNumber(line.product.available)} livres
              </span>
            </span>
            <QuantityStepper
              compact
              label={line.product.name}
              value={line.quantity}
              max={Math.max(1, Math.floor(line.product.available / destinationCount))}
              onChange={(quantity) => onQuantityChange(line.product, quantity)}
              onIncrement={() => onIncrement(line.product)}
              onDecrement={() => onDecrement(line.product)}
            />
            <button
              type="button"
              className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-destructive"
              onClick={() => onRemove(line.product)}
              aria-label={`Remover ${line.product.name}`}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </li>
        ))}
        {needle && !shownLines.length ? (
          <li className="px-4 py-6 text-center text-sm text-muted-foreground">Nenhum item do pedido com esse nome.</li>
        ) : null}
      </ul>
    </div>
  ) : (
    <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
      <ShoppingCart className="h-6 w-6 text-muted-foreground" />
      <p className="mt-3 font-medium">Nenhum item no pedido</p>
      <p className="mt-1 text-sm text-muted-foreground">Adicione itens pelos cards ou comece por um kit salvo.</p>
    </div>
  );

  const kitBar = (
    <div className="flex flex-col gap-2 border-b border-border/60 px-4 py-3">
      <div className="flex items-center gap-2">
        <Package className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <select
          aria-label={pick("Usar um kit ou evento salvo", "Use a saved kit or event")}
          className="h-9 min-w-0 flex-1 cursor-pointer rounded-md border border-input bg-background px-2 text-sm"
          value=""
          onChange={(event) => {
            const [type, id] = event.target.value.split(":");
            if (type === "kit") {
              const kit = kits.find((entry) => entry.id === id);
              if (kit) onApplyKit(kit);
            } else if (type === "evento") {
              const found = events.find((entry) => entry.id === id);
              if (found) onApplyEvent(found);
            }
          }}
        >
          <option value="">{kits.length || events.length ? pick("Usar um kit ou evento salvo…", "Use a saved kit or event…") : pick("Nenhum kit ou evento salvo ainda", "No saved kits or events yet")}</option>
          {events.length ? (
            <optgroup label={pick("Eventos", "Events")}>
              {events.map((entry) => (
                <option key={entry.id} value={`evento:${entry.id}`}>
                  {entry.name} · {formatNumber(entry.items.reduce((sum, item) => sum + item.quantity, 0))} {pick("peças", "pieces")}
                </option>
              ))}
            </optgroup>
          ) : null}
          {kits.length ? (
            <optgroup label="Kits">
              {kits.map((kit) => (
                <option key={kit.id} value={`kit:${kit.id}`}>
                  {kit.name} · {formatNumber(kit.items.reduce((sum, item) => sum + item.quantity, 0))} {pick("peças", "pieces")}
                </option>
              ))}
            </optgroup>
          ) : null}
        </select>
      </div>
      {lines.length && kitName === null ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="cursor-pointer"
            onClick={() => {
              setSaveAs("kit");
              setKitName(orderName.trim());
            }}
          >
            <Save className="h-4 w-4" aria-hidden="true" />
            {pick("Salvar como kit", "Save as kit")}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="cursor-pointer"
            onClick={() => {
              setSaveAs("evento");
              setKitName(orderName.trim());
            }}
          >
            <CalendarDays className="h-4 w-4" aria-hidden="true" />
            {pick("Salvar como evento", "Save as event")}
          </Button>
        </div>
      ) : null}
      {kitName !== null ? (
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!kitName.trim()) return;
            if (saveAs === "evento") onSaveEvent(kitName.trim());
            else onSaveKit(kitName.trim());
            setKitName(null);
          }}
        >
          <Input
            autoFocus
            value={kitName}
            onChange={(event) => setKitName(event.target.value)}
            placeholder={saveAs === "evento" ? pick("Nome do evento, por exemplo TikTok Live Fest", "Event name, e.g. TikTok Live Fest") : pick("Nome do kit, por exemplo Kit lançamento", "Kit name, e.g. Launch kit")}
            className="h-9 text-sm"
            maxLength={80}
          />
          <Button type="submit" size="sm" className="shrink-0 cursor-pointer" disabled={!kitName.trim() || savingKit}>
            Salvar
          </Button>
          <Button type="button" variant="ghost" size="sm" className="shrink-0 cursor-pointer" onClick={() => setKitName(null)}>
            Cancelar
          </Button>
        </form>
      ) : null}
    </div>
  );

  const destinationList = (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <Label>
          Entregar em <span className="text-destructive" aria-hidden="true">*</span>
        </Label>
        <span className="text-xs text-muted-foreground">
          {formatNumber(destinationCount)} {destinationCount === 1 ? "destino" : "destinos"}
        </span>
      </div>
      <ul className="flex flex-col gap-2">
        {destinations.map((destination, index) => (
          <li key={destination.key} className="rounded-lg border border-border bg-background p-3">
            {destination.recipientId ? (
              <div className="flex items-start gap-2.5">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                    {destination.name}
                    {destination.size ? (
                      <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">Tam. {destination.size}</span>
                    ) : null}
                  </p>
                  <p className="text-xs leading-relaxed text-muted-foreground">{destination.address}</p>
                  {destination.contact ? <p className="text-xs text-muted-foreground">{destination.contact}</p> : null}
                </div>
                <button
                  type="button"
                  className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-destructive"
                  onClick={() => removeDestination(destination.key)}
                  aria-label={`Tirar ${destination.name} do pedido`}
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <Input
                    aria-label={`Destino ${index + 1}: quem recebe`}
                    value={destination.name}
                    onChange={(event) => updateDestination(destination.key, { name: event.target.value })}
                    placeholder="Quem recebe"
                  />
                  {destinations.length > 1 ? (
                    <button
                      type="button"
                      className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-destructive"
                      onClick={() => removeDestination(destination.key)}
                      aria-label={`Tirar o destino ${index + 1}`}
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
                <Input
                  aria-label={`Destino ${index + 1}: endereço`}
                  value={destination.address}
                  onChange={(event) => updateDestination(destination.key, { address: event.target.value })}
                  placeholder="Endereço completo, com bairro, cidade e CEP"
                />
                <Input
                  aria-label={`Destino ${index + 1}: contato`}
                  value={destination.contact ?? ""}
                  onChange={(event) => updateDestination(destination.key, { contact: event.target.value })}
                  placeholder="Telefone ou e-mail de quem recebe (opcional)"
                />
                <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    className="h-4 w-4 cursor-pointer accent-primary"
                    checked={destination.save}
                    onChange={(event) => updateDestination(destination.key, { save: event.target.checked })}
                  />
                  Salvar na agenda de destinatários
                </label>
              </div>
            )}
            <CardMessageLine
              destination={destination}
              template={cardMessage}
              onChange={(patch) => updateDestination(destination.key, patch)}
            />
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="cursor-pointer"
          onClick={() => onDestinationsChange([...destinations, emptyDestination()])}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Adicionar destino
        </Button>
        <Button type="button" variant="outline" size="sm" className="cursor-pointer" onClick={() => setPicking((current) => !current)}>
          <BookUser className="h-4 w-4" aria-hidden="true" />
          Escolher da agenda
        </Button>
      </div>
      {picking ? (
        <RecipientPicker
          recipients={recipients}
          already={new Set(destinations.map((destination) => destination.recipientId).filter((id): id is string => Boolean(id)))}
          onAdd={addFromBook}
          onClose={() => setPicking(false)}
        />
      ) : null}
    </div>
  );

  const form = (
    <div className="flex flex-col gap-3 p-4">
      <div className="space-y-1.5">
        <Label htmlFor="cart-name">Nome do pedido (opcional)</Label>
        <Input
          id="cart-name"
          value={orderName}
          onChange={(event) => onOrderNameChange(event.target.value)}
          placeholder="Ex.: Kits lançamento TikTok Shop"
          maxLength={120}
        />
      </div>
      {destinationList}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="cart-card">Mensagem no cartão (opcional)</Label>
          <span className={cn("text-xs", cardMessage.length > CARD_LIMIT ? "text-destructive" : "text-muted-foreground")}>
            {cardMessage.length}/{CARD_LIMIT}
          </span>
        </div>
        <Textarea
          id="cart-card"
          value={cardMessage}
          onChange={(event) => onCardMessageChange(event.target.value)}
          placeholder={pick("Oi {nome}! Esse kit é seu. Conta pra gente o que achou.", "Hi {name}! This kit is for you. Tell us what you think.")}
          rows={3}
        />
        <p className="text-xs text-muted-foreground">
          {pick(
            "{nome} vira o nome de quem recebe. Em cada destino dá para trocar por uma mensagem só dele.",
            "{name} becomes the recipient's name. Each destination can have its own message instead.",
          )}
        </p>
        {cards.length ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="cursor-pointer"
            onClick={() => {
              if (!printCards(cards)) window.alert(pick("O navegador bloqueou a janela dos cartões. Libere pop-ups para este arquivo.", "The browser blocked the cards window. Allow pop-ups for this file."));
            }}
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            Ver e imprimir {formatNumber(cards.length)} {cards.length === 1 ? "cartão" : "cartões"}
          </Button>
        ) : null}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="cart-due-at">Para quando</Label>
        <Input
          id="cart-due-at"
          type="datetime-local"
          value={dueAt}
          onChange={(event) => onDueAtChange(event.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="cart-notes">Observações</Label>
        <Textarea
          id="cart-notes"
          value={notes}
          onChange={(event) => onNotesChange(event.target.value)}
          placeholder="Janela de entrega, portaria ou cuidado com a embalagem"
          rows={3}
        />
      </div>
      <div className="space-y-1 border-t border-border/60 pt-3 text-sm">
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">
            {formatNumber(lines.length)} {lines.length === 1 ? "item" : "itens"}
            {destinationCount > 1 ? " por destino" : ""}
          </span>
          <strong>{formatNumber(perDestination)} peças</strong>
        </div>
        {destinationCount > 1 ? (
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">× {formatNumber(destinationCount)} destinos</span>
            <strong>{formatNumber(totalQuantity)} peças no total</strong>
          </div>
        ) : null}
        {hasSizedLine && destinations.some((destination) => destination.size) ? (
          <p className="text-xs text-muted-foreground">Roupas seguem o tamanho de cada destinatário da agenda.</p>
        ) : null}
      </div>
      <Button
        type="button"
        className="w-full cursor-pointer"
        disabled={isSubmitting || lines.length === 0}
        onClick={onSubmit}
      >
        {isSubmitting ? <Truck className="h-4 w-4 animate-pulse" /> : <CheckCircle2 className="h-4 w-4" />}
        {destinationCount > 1 ? `Enviar ${formatNumber(destinationCount)} pedidos para a Dutelog` : "Enviar pedido para a Dutelog"}
      </Button>
      {destinationCount > 1 ? (
        <p className="text-center text-xs text-muted-foreground">Cada destino vira um pedido, com separação, entrega e comprovante próprios.</p>
      ) : null}
    </div>
  );

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-lg bg-card">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-4 py-3">
        <div>
          <h2 className="font-semibold">Seu pedido</h2>
          <p className="text-xs text-muted-foreground">
            {formatNumber(lines.length)} {lines.length === 1 ? "item" : "itens"} · {formatNumber(perDestination)} peças
            {destinationCount > 1 ? ` por destino · ${formatNumber(destinationCount)} destinos` : ""}
          </p>
        </div>
        <div className="flex items-center gap-1">
          <Button type="button" variant="ghost" size="sm" className="cursor-pointer" onClick={onToggleExpanded}>
            {expanded ? "Recolher" : "Tela cheia"}
          </Button>
          <button
            type="button"
            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"
            onClick={onClose}
            aria-label="Fechar pedido"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
      {expanded ? (
        <div className="grid min-h-0 flex-1 md:grid-cols-[minmax(0,1fr)_400px]">
          <div className="flex min-h-0 flex-col md:border-r md:border-border/60">
            {kitBar}
            {list}
          </div>
          <div className="overflow-y-auto">{form}</div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          {kitBar}
          <div className="flex max-h-[38vh] min-h-[120px] flex-col">{list}</div>
          <div className="border-t border-border/60">{form}</div>
        </div>
      )}
    </div>
  );
}

/** Mensagem do cartão de um destino: a padrão já com o nome, ou uma só dele. */
function CardMessageLine({
  destination,
  template,
  onChange,
}: {
  destination: Destination;
  template: string;
  onChange: (patch: Partial<Destination>) => void;
}) {
  const rendered = cardMessageFor(destination, template);
  const who = destination.name.trim() || "este destino";
  if (destination.customMessage) {
    const length = (destination.message ?? "").length;
    return (
      <div className="mt-2.5 space-y-1">
        <Textarea
          rows={2}
          autoFocus
          value={destination.message ?? ""}
          onChange={(event) => onChange({ message: event.target.value })}
          aria-label={`Mensagem do cartão para ${who}`}
          placeholder={`Mensagem só para ${who}`}
          className="text-sm"
        />
        <div className="flex items-center justify-between gap-2 text-xs">
          <button
            type="button"
            className="cursor-pointer font-medium text-primary hover:underline"
            onClick={() => onChange({ customMessage: false, message: "" })}
          >
            Usar a mensagem padrão
          </button>
          <span className={length > CARD_LIMIT ? "text-destructive" : "text-muted-foreground"}>
            {length}/{CARD_LIMIT}
          </span>
        </div>
      </div>
    );
  }
  return (
    <div className="mt-2.5 flex items-start gap-2 rounded-md bg-muted px-2.5 py-2 text-xs">
      <MessageSquareText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className={cn("min-w-0 flex-1 leading-relaxed", rendered ? "text-foreground" : "text-muted-foreground")}>
        {rendered ? `“${rendered}”` : "Sem mensagem no cartão"}
      </span>
      <button
        type="button"
        className="shrink-0 cursor-pointer font-medium text-primary hover:underline"
        onClick={() => onChange({ customMessage: true, message: rendered })}
        aria-label={`Personalizar a mensagem para ${who}`}
      >
        Personalizar
      </button>
    </div>
  );
}

/** Agenda dentro do pedido: marca vários e adiciona de uma vez. */
function RecipientPicker({
  recipients,
  already,
  onAdd,
  onClose,
}: {
  recipients: Recipient[];
  already: Set<string>;
  onAdd: (selected: Recipient[]) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const needle = normalizeSlug(search);
  const shown = recipients.filter((recipient) =>
    !needle || normalizeSlug([recipient.name, recipient.kind, recipient.address].join(" ")).includes(needle),
  );
  return (
    <div className="rounded-lg border border-border bg-background">
      <div className="relative border-b border-border/60 p-2">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input autoFocus value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar na agenda" className="h-9 pl-9 text-sm" />
      </div>
      <ul className="max-h-60 overflow-y-auto">
        {shown.map((recipient) => {
          const added = already.has(recipient.id);
          const checked = added || selected.has(recipient.id);
          return (
            <li key={recipient.id}>
              <label className={cn("flex cursor-pointer items-start gap-2.5 px-3 py-2 hover:bg-muted", added && "cursor-default opacity-60")}>
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 cursor-pointer accent-primary"
                  checked={checked}
                  disabled={added}
                  onChange={(event) =>
                    setSelected((current) => {
                      const next = new Set(current);
                      if (event.target.checked) next.add(recipient.id);
                      else next.delete(recipient.id);
                      return next;
                    })
                  }
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">
                    {recipient.name} <span className="text-xs font-normal text-muted-foreground">· {recipient.kind}{recipient.size ? ` · tam. ${recipient.size}` : ""}</span>
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">{recipient.address}</span>
                </span>
              </label>
            </li>
          );
        })}
        {!shown.length ? <li className="px-3 py-4 text-center text-sm text-muted-foreground">Ninguém na agenda com esse nome.</li> : null}
      </ul>
      <div className="flex items-center justify-between gap-2 border-t border-border/60 p-2">
        <Button type="button" variant="ghost" size="sm" className="cursor-pointer" onClick={onClose}>
          Fechar
        </Button>
        <Button
          type="button"
          size="sm"
          className="cursor-pointer"
          disabled={!selected.size}
          onClick={() => onAdd(recipients.filter((recipient) => selected.has(recipient.id)))}
        >
          Adicionar {selected.size ? formatNumber(selected.size) : ""} ao pedido
        </Button>
      </div>
    </div>
  );
}

function ProductDetailPanel({
  product,
  cart,
  draftQuantity,
  isPending,
  onClose,
  onDraftQuantityChange,
  onAdd,
  onReplenish,
  onArchive,
}: {
  product: StockProduct;
  cart: Record<string, number>;
  draftQuantity: number;
  isPending: boolean;
  onClose: () => void;
  onDraftQuantityChange: (quantity: number) => void;
  onAdd: () => void;
  onReplenish: () => void;
  onArchive: () => void;
}) {
  const liveAvailable = liveAvailableForProduct(product, cart);
  const remaining = Math.max(0, liveAvailable - draftQuantity);
  const status = productStatus(product, liveAvailable);
  const showPhysicalTotal = product.total > liveAvailable;

  return (
    <ModulePanel
      title="Detalhe do produto"
      description="Visão para pedido e reposição"
      icon={Eye}
      className="h-fit xl:sticky xl:top-4"
    >
      <div className="space-y-5">
        <div className="-mt-2 flex justify-end">
          <button
            type="button"
            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-2xl border border-border bg-card text-muted-foreground transition hover:bg-surface-hover"
            onClick={onClose}
            aria-label="Fechar detalhe"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <ProductVisual product={product} status={status} large />

        <div>
          <p className="text-xs font-medium uppercase tracking-normal text-muted-foreground">
            {product.clientCode}
          </p>
          <h2 className="mt-1 text-xl font-semibold leading-7 text-foreground">
            {productTitle(product)}
          </h2>
          <div className="mt-3 flex flex-wrap gap-2">
            <span className="rounded-full border border-border bg-card px-3 py-1 text-xs text-muted-foreground">
              {productType(product)}
            </span>
            <StockBadge status={status} />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <StockFact
            label="Disponível para pedido"
            value={formatNumber(liveAvailable)}
          />
          {draftQuantity > 0 ? (
            <StockFact
              label="Sobra apos este pedido"
              value={formatNumber(remaining)}
            />
          ) : (
            <StockFact
              label="No pedido"
              value={formatNumber(cart[product.key] ?? 0)}
            />
          )}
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
          {draftQuantity > 0 ? (
            <StockFact
              label="Quantidade selecionada"
              value={formatNumber(draftQuantity)}
            />
          ) : null}
        </div>

        <div className="rounded-lg border border-primary/15 bg-primary/10 p-4 text-sm leading-6 text-primary">
          <div className="flex items-start gap-3">
            <Sparkles className="mt-1 h-4 w-4 shrink-0" aria-hidden="true" />
            <p>{agentDuteSignal(product, liveAvailable)}</p>
          </div>
        </div>

        {product.available > 0 ? (
          <div className="space-y-3">
            <QuantityStepper
              label={product.name}
              value={draftQuantity}
              max={liveAvailable}
              onChange={onDraftQuantityChange}
            />
            <Button
              type="button"
              className="w-full cursor-pointer"
              disabled={liveAvailable <= 0 || draftQuantity <= 0}
              onClick={onAdd}
            >
              <ShoppingCart className="h-4 w-4" />
              Adicionar ao pedido
            </Button>
          </div>
        ) : (
          <ZeroStockActions
            disabled={isPending}
            archived={product.archived}
            onReplenish={onReplenish}
            onArchive={onArchive}
          />
        )}
      </div>
    </ModulePanel>
  );
}

function ProductVisual({
  product,
  status,
  large = false,
  compact = false,
  inCart = 0,
}: {
  product: StockProduct;
  status: ReturnType<typeof productStatus>;
  large?: boolean;
  compact?: boolean;
  inCart?: number;
}) {
  const initials = product.category.slice(0, 2).toUpperCase();

  // Foto real tirada pelo operador na entrada; sem foto, mantém o
  // placeholder atual.
  if (product.photoUrl) {
    return (
      <div
        className={cn(
          "relative overflow-hidden border-b border-border bg-muted",
          large ? "rounded-lg border border-border" : "",
        )}
      >
        <img
          src={product.photoUrl}
          alt={product.name}
          loading="lazy"
          className={cn(
            "w-full object-cover",
            large
              ? "min-h-[260px] max-h-[320px]"
              : compact
                ? "h-[104px]"
                : "h-[170px]",
          )}
        />
        <div
          className={cn("absolute", compact ? "left-3 top-3" : "left-4 top-4")}
        >
          <StockBadge status={status} compact={compact} inCart={inCart} />
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "relative overflow-hidden border-b border-border bg-muted",
        large ? "rounded-lg border border-border" : "",
      )}
    >
      <div
        className={cn(
          "absolute inset-0 opacity-80",
          "bg-[radial-gradient(circle_at_top_left,#EDF5F2_0%,transparent_36%),radial-gradient(circle_at_bottom_left,#F5F2E9_0%,transparent_42%),radial-gradient(circle_at_top_right,#EEF4F8_0%,transparent_34%)]",
        )}
      />
      <div
        className={cn(
          "relative flex flex-col items-center justify-center gap-3 p-6 text-center",
          large
            ? "min-h-[260px]"
            : compact
              ? "min-h-[104px] p-4"
              : "min-h-[170px]",
        )}
      >
        <div
          className={cn(
            "flex items-center justify-center border border-border bg-card text-primary",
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
      <div
        className={cn("absolute", compact ? "left-3 top-3" : "left-4 top-4")}
      >
        <StockBadge status={status} compact={compact} inCart={inCart} />
      </div>
    </div>
  );
}

function QuantityStepper({
  value,
  max,
  onChange,
  onIncrement,
  onDecrement,
  compact = false,
  label = "produto",
}: {
  value: number;
  max: number;
  onChange: (value: number) => void;
  onIncrement?: () => void;
  onDecrement?: () => void;
  compact?: boolean;
  label?: string;
}) {
  const normalizedMax = Math.max(0, Math.floor(max || 0));
  const normalizedValue =
    normalizedMax <= 0 ? 0 : clampQuantity(value, normalizedMax);

  return (
    <div
      className={cn(
        "flex items-center border border-border bg-card",
        compact ? "rounded-md p-0.5" : "rounded-lg p-1",
      )}
    >
      <button
        type="button"
        className={cn(
          "flex cursor-pointer items-center justify-center text-muted-foreground transition hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-40",
          compact ? "h-8 w-8 rounded-md max-md:h-11 max-md:w-11" : "h-9 w-9 rounded-md max-md:h-11 max-md:w-11",
        )}
        disabled={normalizedValue <= 0}
        onClick={() =>
          onDecrement ? onDecrement() : onChange(normalizedValue - 1)
        }
        aria-label={`Diminuir quantidade de ${label}`}
      >
        <Minus
          className={compact ? "h-3.5 w-3.5" : "h-4 w-4"}
          aria-hidden="true"
        />
      </button>
      <Input
        type="number"
        min={0}
        max={normalizedMax}
        value={normalizedValue}
        onChange={(event) => {
          const raw = event.target.value;
          if (raw === "") {
            onChange(0);
            return;
          }
          onChange(Number(raw));
        }}
        aria-label={`Quantidade de ${label}`}
        className={cn(
          "border-0 bg-transparent px-1 text-center shadow-none focus-visible:ring-0",
          compact ? "h-8 w-11 text-xs max-md:h-11" : "h-9 w-20 max-md:h-11",
        )}
      />
      <button
        type="button"
        className={cn(
          "flex cursor-pointer items-center justify-center text-muted-foreground transition hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-40",
          compact ? "h-8 w-8 rounded-md max-md:h-11 max-md:w-11" : "h-9 w-9 rounded-md max-md:h-11 max-md:w-11",
        )}
        disabled={normalizedValue >= normalizedMax}
        onClick={() =>
          onIncrement ? onIncrement() : onChange(normalizedValue + 1)
        }
        aria-label={`Aumentar quantidade de ${label}`}
      >
        <Plus
          className={compact ? "h-3.5 w-3.5" : "h-4 w-4"}
          aria-hidden="true"
        />
      </button>
    </div>
  );
}

function ZeroStockActions({
  compact = false,
  disabled = false,
  archived = false,
  onReplenish,
  onArchive,
}: {
  compact?: boolean;
  disabled?: boolean;
  archived?: boolean;
  onReplenish: () => void;
  onArchive: () => void;
}) {
  return (
    <div
      className={cn(
        "grid gap-2",
        compact ? "grid-cols-2" : "grid-cols-1 sm:grid-cols-2",
      )}
    >
      <Button
        type="button"
        variant="outline"
        size={compact ? "sm" : "default"}
        className="cursor-pointer"
        disabled={disabled}
        onClick={onReplenish}
      >
        <Truck className="h-4 w-4" />
        Avisar reposição
      </Button>
      <Button
        type="button"
        variant="ghost"
        size={compact ? "sm" : "default"}
        className="cursor-pointer text-muted-foreground"
        disabled={disabled}
        onClick={onArchive}
      >
        <Archive className="h-4 w-4" />
        {archived ? "Devolver à vitrine" : "Arquivar"}
      </Button>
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
          ? "bg-card text-primary"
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
    <UiChip selected={active} onClick={onClick} className="shrink-0">
      {label}
    </UiChip>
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
}: {
  status: ReturnType<typeof productStatus>;
  compact?: boolean;
  inCart?: number;
}) {
  // Etiqueta só quando importa; "Disponível" em todo card era ruído.
  const size = compact ? "px-2 py-0.5 text-xs" : "px-2.5 py-1 text-xs";
  if (inCart > 0) {
    return (
      <span className={cn("inline-flex items-center gap-1 rounded-md bg-primary font-semibold text-white shadow-sm", size)}>
        <ShoppingCart className="h-3.5 w-3.5" />
        {formatNumber(inCart)} no pedido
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
  if (status === "low") {
    return (
      <span className={cn("inline-flex items-center gap-1 rounded-md bg-card font-semibold text-warning-soft-foreground shadow-sm", size)}>
        <Sparkles className="h-3.5 w-3.5" />
        Baixo estoque
      </span>
    );
  }
  return null;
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

/** Produtos da vitrine (o Início usa para contar os abaixo do mínimo como o Estoque). */
export function groupInventoryProducts(items: InventoryItem[]) {
  const grouped = new Map<string, StockProduct>();

  for (const item of items) {
    if (inventoryItemSku(item) === "SKU") continue;
    const sku = inventoryItemSku(item);
    const name = inventoryItemName(item);
    const category = firstText(item.category, item.categoria, "Sem categoria")!;
    const clientCode = inventoryItemClientCode(item);
    const clientItemCode = firstText(item.client_item_code, item.cod_cliente) ?? null;
    const key = [sku, clientItemCode ?? "", name, category].join("::");
    const current = grouped.get(key) ?? {
      key,
      sku,
      clientCode,
      clientItemCode,
      name,
      category,
      available: 0,
      reserved: 0,
      total: 0,
      value: 0,
      photoUrl: null,
      minimum: undefined,
      archived: false,
      sources: [],
    };

    current.available += inventoryItemAvailable(item);
    current.reserved += inventoryItemReserved(item);
    current.total += inventoryItemTotal(item);
    current.value += inventoryItemValue(item);
    current.photoUrl = current.photoUrl ?? inventoryItemPhoto(item);
    current.sources.push(item);
    grouped.set(key, current);
  }

  for (const product of grouped.values()) {
    const minimums = product.sources
      .map((source) => (source as { estoque_minimo?: unknown }).estoque_minimo)
      .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
    product.minimum = minimums.length ? Math.max(...minimums) : undefined;
    // Arquivado só enquanto zerado: se o saldo voltar, reaparece na vitrine.
    product.archived =
      product.total <= 0 &&
      product.sources.length > 0 &&
      product.sources.every((source) => (source as { client_archived?: unknown }).client_archived === true);
  }

  return [...grouped.values()].sort((left, right) => {
    if (right.available !== left.available)
      return right.available - left.available;
    if (right.value !== left.value) return right.value - left.value;
    return left.name.localeCompare(right.name, "pt-BR");
  });
}

function filterProducts({
  products,
  cart,
  searchTerm,
  categoryFilter,
  stockFilter,
}: {
  products: StockProduct[];
  cart: Record<string, number>;
  searchTerm: string;
  categoryFilter: string;
  stockFilter: StockFilter;
}) {
  const query = normalizeSlug(searchTerm);

  return products.filter((product) => {
    const isArchived = product.archived;
    if (stockFilter === "arquivados") {
      if (!isArchived) return false;
    } else if (isArchived) {
      return false;
    }

    if (categoryFilter !== "todos" && typeValue(product) !== categoryFilter) {
      return false;
    }

    const liveAvailable = liveAvailableForProduct(product, cart);
    if (stockFilter === "disponiveis" && liveAvailable <= 0) return false;
    if (stockFilter === "baixo" && !isLowStock(product, liveAvailable)) {
      return false;
    }
    if (stockFilter === "zerado" && product.available > 0) return false;

    if (!query) return true;
    return normalizeSlug(
      [
        product.clientCode,
        product.clientItemCode,
        product.name,
        product.category,
      ]
        .filter(Boolean)
        .join(" "),
    ).includes(query);
  });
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
      return left.name.localeCompare(right.name, "pt-BR");
    }

    // Na demo, "mais relevante" é o que vale mais guardado: ícones e cenografia
    // antes de caneta e adesivo (o app ordena pelo saldo, que põe brinde no topo).
    return right.value - left.value || left.name.localeCompare(right.name, "pt-BR");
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
      product_name: productTitle(product) + (splitVariant(product.clientCode) ? ` · ${splitVariant(product.clientCode)!.variant}` : ""),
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
    title: `Reposição: ${productTitle(product)} (${product.clientCode})`,
    description: [
      `Aviso pelo portal: o item ${product.clientCode} está sem saldo e precisa de reposição.`,
      "Quando o fornecedor tiver data, avise a entrega pelo portal.",
    ].join(" "),
    items: [],
  };
}

/** Documentos de client_inventory do produto (um por SKU/projeção). */
function archiveIds(product: StockProduct) {
  return [...new Set(product.sources.map((source) => String(source.id ?? "")).filter(Boolean))];
}

async function setItemArchived(inventoryId: string, archived: boolean) {
  const response = await fetch(`/api/client/inventory/${encodeURIComponent(inventoryId)}/archive`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ archived }),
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

function liveAvailableForLine(product: StockProduct, line: CartLine) {
  return Math.max(0, product.available - line.quantity);
}

function draftQuantityForProduct(
  product: StockProduct,
  cart: Record<string, number>,
  draftQuantities: Record<string, number>,
) {
  const max = liveAvailableForProduct(product, cart);
  if (max <= 0) return 0;
  return clampQuantity(draftQuantities[product.key] ?? 1, max);
}

function productStatus(product: StockProduct, liveAvailable: number) {
  if (product.available <= 0) return "zero" as const;
  if (liveAvailable <= 0) return "cart" as const;
  if (isLowStock(product, liveAvailable)) return "low" as const;
  return "ok" as const;
}

function isLowStock(product: StockProduct, liveAvailable: number) {
  // Mesmo critério do Estoque interno: só com mínimo cadastrado na ficha.
  if (product.minimum === undefined) return false;
  return product.available > 0 && liveAvailable > 0 && liveAvailable <= product.minimum;
}

function agentDuteSignal(product: StockProduct, liveAvailable: number) {
  if (product.available <= 0) {
    return "Produto sem saldo disponível. Avise a Dutelog sobre a reposição ou arquive o produto; o histórico é preservado.";
  }

  if (liveAvailable <= 0) {
    return "Todo o saldo disponível já está no seu pedido. Ao enviar, a Dutelog separa, confere e entrega.";
  }

  if (isLowStock(product, liveAvailable)) {
    return "Estoque baixo. Vale acompanhar a reposição antes de pedidos grandes.";
  }

  return "Saldo disponível. Escolha a quantidade e clique em Adicionar para incluir no pedido.";
}

function clampQuantity(quantity: number, max: number) {
  if (max <= 0) return 0;
  const parsed = Math.floor(Number.isFinite(quantity) ? quantity : 0);
  return Math.min(max, Math.max(0, parsed));
}

function invalidateClientData(queryClient: ReturnType<typeof useQueryClient>) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: clientOverviewQueryKey }),
    queryClient.invalidateQueries({ queryKey: ["warehouse-ops"] }),
    queryClient.invalidateQueries({ queryKey: ["ai-overview"] }),
  ]);
}
