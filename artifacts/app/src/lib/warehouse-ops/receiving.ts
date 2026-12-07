import { recordStockId } from "../wms/stock-scope";
import { nomeComTamanho, nomeSemTamanho, tamanhoDoProduto } from "@workspace/dominio";
import {
  type NormalizedQueue,
  type TaskQueueEntry,
  type WarehouseTask,
  type WarehouseTaskItem,
  coerceNumber,
  coerceText,
  formatDate,
  formatNumber,
  isTerminalTask,
  normalizeStatus,
  statusLabel,
} from "./model";
import { chegadaPorCaixa, situacaoDaEtiqueta, totaisDaChegada, type LinhaDaCaixa } from "../wms/caixas-do-recebimento";

/**
 * Receber em grupos, como Pedidos: o que chegou e precisa de conferência, o
 * que foi conferido e espera endereço, e o que terminou. A chegada por caixa
 * recebida fica em aberto até a última guarda (decisão 5): "Recebidas, por
 * guardar". Em Recebidos, as chegadas e as guardas ficam em grupos separados
 * (06/11/2026): a chegada de uma caixa e a guarda dela encerram juntas, com
 * a mesma quantidade, e numa lista só pareciam o mesmo registro repetido.
 */
export type ReceivingBoard = {
  check: TaskQueueEntry[];
  /** A chegada por caixa com a entrada concluída e caixa ainda por guardar. */
  guardando: TaskQueueEntry[];
  store: TaskQueueEntry[];
  /** Recebidos › Chegadas: a chegada com a entrada concluída e nenhuma caixa por guardar. */
  chegadas: TaskQueueEntry[];
  /** Recebidos › Guardas: a guarda concluída, de caixa ou de linha. */
  guardas: TaskQueueEntry[];
  cancelled: TaskQueueEntry[];
};

/** A chegada por caixa recebida e ainda com caixa por guardar. */
export function recebidaPorGuardar(task: WarehouseTask) {
  return chegadaPorCaixa(task) && normalizeStatus(task.status) === "received" && task.putaway_status === "pending";
}

function lastActivityTime(task: WarehouseTask) {
  const events = task.timeline ?? [];
  const last = events[events.length - 1];
  const value =
    task.cancelled_at || last?.occurred_at || last?.created_at || last?.at || task.due_at || task.created_at || "";
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : 0;
}

export function buildReceivingBoard(queues: NormalizedQueue[]): ReceivingBoard {
  const entriesOf = (key: "receiving" | "putaway"): TaskQueueEntry[] => {
    const queue = queues.find((candidate) => candidate.key === key);
    return queue ? queue.tasks.map((task) => ({ task, queue })) : [];
  };
  const receiving = entriesOf("receiving");
  const putaway = entriesOf("putaway");
  const maisRecentePrimeiro = (left: TaskQueueEntry, right: TaskQueueEntry) =>
    lastActivityTime(right.task) - lastActivityTime(left.task);
  const encerrada = ({ task }: TaskQueueEntry) => isTerminalTask(task) && !isCancelledReceipt(task);
  return {
    check: receiving.filter(({ task }) => !isTerminalTask(task)),
    guardando: receiving.filter(({ task }) => recebidaPorGuardar(task)),
    store: putaway.filter(({ task }) => !isTerminalTask(task)),
    chegadas: receiving.filter((entry) => encerrada(entry) && !recebidaPorGuardar(entry.task)).sort(maisRecentePrimeiro),
    guardas: putaway.filter(encerrada).sort(maisRecentePrimeiro),
    cancelled: [...receiving, ...putaway].filter(({ task }) => isCancelledReceipt(task)).sort(maisRecentePrimeiro),
  };
}

/**
 * A tarefa da ação principal da tela (v3, parte 4.7e): a primeira a conferir,
 * senão a primeira a guardar. As outras ações da fila são secundárias.
 */
export function tarefaPrincipal(board: Pick<ReceivingBoard, "check" | "store">): string | null {
  return (board.check[0] ?? board.store[0])?.task.id ?? null;
}

export function isUnplannedReceipt(task: WarehouseTask) {
  return task.source === "wms_unplanned_receipt" || String(task.reference || task.id).includes("inb_avulso");
}

export function isCancelledReceipt(task: WarehouseTask) {
  return ["cancelled", "canceled"].includes(normalizeStatus(task.status));
}

export type ChegadaParaCompararDuplicidade = {
  customer_code: string;
  invoice_number: string;
  items: Array<{
    sku_code?: string | null;
    client_item_code?: string | null;
    quantity: number;
    size?: string | null;
    color?: string | null;
  }>;
};

function chaveDaDuplicidade(value: unknown): string {
  return coerceText(value).toUpperCase().replace(/\s+/g, " ");
}

type LinhaDaDuplicidade = { sku: string; cliente: string; quantidade: number };

function linhasDaDuplicidade(items: ChegadaParaCompararDuplicidade["items"]): LinhaDaDuplicidade[] | null {
  if (!items.length) return null;
  const linhas: LinhaDaDuplicidade[] = [];
  for (const item of items) {
    const sku = chaveDaDuplicidade(item.sku_code);
    const codigo = chaveDaDuplicidade(item.client_item_code);
    if ((!sku && !codigo) || !Number.isFinite(item.quantity) || item.quantity <= 0) return null;
    linhas.push({
      sku,
      cliente: codigo ? JSON.stringify([codigo, chaveDaDuplicidade(item.size), chaveDaDuplicidade(item.color)]) : "",
      quantidade: item.quantity,
    });
  }
  return linhas;
}

type QuantidadeDecimal = { unidades: bigint; casas: number };

/** Soma decimal exata: dividir 0,3 em linhas de 0,1 e 0,2 não muda a assinatura. */
function quantidadeDecimal(quantidade: number): QuantidadeDecimal {
  const [numero, expoente = "0"] = String(quantidade).split("e");
  const [inteiro, fracao = ""] = numero.split(".");
  const casas = fracao.length - Number(expoente);
  const unidades = BigInt(inteiro + fracao);
  return { unidades: casas < 0 ? unidades * 10n ** BigInt(-casas) : unidades, casas: Math.max(0, casas) };
}

function assinaturaDasLinhas(linhas: LinhaDaDuplicidade[], clientesPorSku: Map<string, Set<string>>): string | null {
  const totais = new Map<string, QuantidadeDecimal>();
  for (const linha of linhas) {
    const alternativas = clientesPorSku.get(linha.sku);
    if (!linha.cliente && alternativas && alternativas.size > 1) return null;
    const cliente = linha.cliente || alternativas?.values().next().value;
    const chave = cliente ? `cliente:${cliente}` : `sku:${linha.sku}`;
    const quantidade = quantidadeDecimal(linha.quantidade);
    const atual = totais.get(chave) ?? { unidades: 0n, casas: 0 };
    const casas = Math.max(atual.casas, quantidade.casas);
    totais.set(chave, {
      unidades: atual.unidades * 10n ** BigInt(casas - atual.casas) + quantidade.unidades * 10n ** BigInt(casas - quantidade.casas),
      casas,
    });
  }
  return JSON.stringify([...totais].sort(([a], [b]) => a.localeCompare(b)).map(([chave, total]) => {
    let { unidades, casas } = total;
    while (casas > 0 && unidades % 10n === 0n) { unidades /= 10n; casas -= 1; }
    return [chave, String(unidades), casas];
  }));
}

/** Indício entre as chegadas carregadas, não uma garantia de unicidade no banco. */
export function possiveisChegadasDuplicadas(tasks: WarehouseTask[], draft: ChegadaParaCompararDuplicidade): WarehouseTask[] {
  const cliente = coerceText(draft.customer_code);
  const documento = chaveDaDuplicidade(draft.invoice_number);
  const declaradas = linhasDaDuplicidade(draft.items);
  if (!cliente || !documento || !declaradas) return [];
  return tasks.filter((task) => {
    if (isCancelledReceipt(task) || coerceText(task.customer_code ?? task.customer) !== cliente
      || chaveDaDuplicidade(task.invoice_number) !== documento) return false;
    const anteriores = linhasDaDuplicidade((task.items ?? []).map((item) => ({
      sku_code: item.sku_code || item.sku,
      client_item_code: item.client_item_code,
      quantity: item.expected_quantity ?? item.quantity ?? NaN,
      size: item.size,
      color: item.color,
    })));
    if (!anteriores) return false;
    const clientesPorSku = new Map<string, Set<string>>();
    for (const linha of [...declaradas, ...anteriores]) {
      if (!linha.sku || !linha.cliente) continue;
      const identidades = clientesPorSku.get(linha.sku) ?? new Set<string>();
      identidades.add(linha.cliente);
      clientesPorSku.set(linha.sku, identidades);
    }
    const assinatura = assinaturaDasLinhas(declaradas, clientesPorSku);
    return assinatura !== null && assinatura === assinaturaDasLinhas(anteriores, clientesPorSku);
  });
}

/**
 * Linhas da chegada com falta, sobra ou divergência na conferência salva. Com
 * alguma delas, o servidor só conclui a entrada com a justificativa
 * (advanceWarehouseTaskTransaction). Vale para o Receber e para o painel da
 * tarefa.
 */
export function linhasDivergentesDoRecebimento(task: WarehouseTask): WarehouseTaskItem[] {
  return (task.items ?? []).filter((item) => {
    const difference =
      typeof item.difference_qty === "number"
        ? item.difference_qty
        : typeof item.received_qty === "number" || typeof item.picked_quantity === "number"
          ? coerceNumber(item.received_qty ?? item.picked_quantity) - coerceNumber(item.expected_quantity ?? item.quantity)
          : 0;
    return (
      difference !== 0 ||
      normalizeStatus(item.status) === "divergence" ||
      ["short", "over", "divergent"].includes(normalizeStatus(item.conference_status))
    );
  });
}

/** Concluir a chegada em conferência com divergência pede a justificativa. */
export function pedeJustificativaDoRecebimento(task: WarehouseTask): boolean {
  return normalizeStatus(task.status) === "checking" && linhasDivergentesDoRecebimento(task).length > 0;
}

export const MINIMO_DA_JUSTIFICATIVA_DO_RECEBIMENTO = 12;

export function problemaDaJustificativaDoRecebimento(nota: string): string | null {
  return nota.trim().length < MINIMO_DA_JUSTIFICATIVA_DO_RECEBIMENTO
    ? "Justifique a divergência física antes de concluir o recebimento."
    : null;
}

function unitsText(task: WarehouseTask) {
  const units = coerceNumber(task.quantity ?? task.total_units);
  return units ? `${formatNumber(units)} un.` : "qtde aberta";
}

export type ShipmentNotice = {
  stock_id?: string;
  stock_name?: string;
  id: string;
  customer_code: string;
  number: string;
  supplier: string;
  invoice: string;
  units: number;
};

function noticeUnits(request: Record<string, unknown>) {
  const items = Array.isArray(request.items) ? request.items : [];
  const fromItems = items.reduce<number>((sum, item) => {
    const row = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    const quantity = Number(row.quantity ?? row.qty ?? 0);
    return sum + (Number.isFinite(quantity) ? quantity : 0);
  }, 0);
  if (fromItems > 0) return fromItems;
  const total = Number(request.quantity_total ?? request.quantity ?? 0);
  return Number.isFinite(total) ? total : 0;
}

/** Avisos de envio que a coordenação ainda não aprovou. Saída e aviso já decidido ficam de fora. */
export function openShipmentNotices(requests: Array<Record<string, unknown>>): ShipmentNotice[] {
  return requests.flatMap((request) => {
    const id = coerceText(request.id);
    const type = coerceText(request.type);
    if (!id || !/receb|inbound/i.test(type) || coerceText(request.status) !== "open") return [];
    return [{
      id,
      customer_code: coerceText(request.customer_code),
      ...(request.stock_id ? {stock_id: coerceText(request.stock_id)} : {}),
      ...(request.stock_name ? {stock_name: coerceText(request.stock_name)} : {}),
      number: coerceText(request.request_number),
      supplier: coerceText(request.supplier),
      invoice: coerceText(request.invoice_number),
      units: noticeUnits(request),
    }];
  });
}

/**
 * Aviso já vinculado a uma chegada do quadro sai da lista: a chegada o
 * representa até a aprovação. `keepRequestId` mantém o aviso da própria
 * chegada na ficha dela.
 */
export function unlinkedShipmentNotices(
  notices: ShipmentNotice[],
  tasks: WarehouseTask[],
  keepRequestId?: string | null,
) {
  const linked = new Set(tasks.map((task) => coerceText(task.customer_request_id)).filter(Boolean));
  if (keepRequestId) linked.delete(keepRequestId);
  return notices.filter((notice) => !linked.has(notice.id));
}

/** Aviso vinculado à chegada que já saiu de "open", lido à parte. */
export type LinkedShipmentNotice = {
  id: string;
  number: string;
  status: string;
  inbound_id: string;
};

export function linkedShipmentNotice(request: Record<string, unknown>): LinkedShipmentNotice {
  const created =
    request.created_entities && typeof request.created_entities === "object"
      ? (request.created_entities as Record<string, unknown>)
      : {};
  return {
    id: coerceText(request.id),
    number: coerceText(request.request_number),
    status: normalizeStatus(coerceText(request.status)),
    inbound_id: coerceText(created.inbound_id),
  };
}

export type NoticeOption = { id: string; title: string; detail: string };

export type NoticeLinkChoice = {
  editable: boolean;
  selectedId: string;
  options: NoticeOption[];
};

const DECIDED_NOTICE_LABEL: Record<string, string> = {
  approved: "aprovado",
  rejected: "recusado",
  cancelled: "cancelado",
};

function openNoticeOption(notice: ShipmentNotice): NoticeOption {
  return {
    id: notice.id,
    title: [notice.number, notice.supplier].filter(Boolean).join(" · "),
    detail: [notice.invoice ? `NF ${notice.invoice}` : null, "aguardando aprovação"].filter(Boolean).join(" · "),
  };
}

/**
 * Aviso do cliente na ficha da chegada avulsa, com as travas de
 * linkInboundNotice (functions/wms/src/domain/inbound-notice.ts): só a
 * chegada ainda aberta do cliente ativo troca de aviso, e não a que já foi
 * aprovada com ele. Fora disso a ficha só mostra o aviso vinculado. `linked` é o aviso
 * vinculado que não está entre os abertos: `undefined` enquanto carrega,
 * `null` se não deu para ler.
 */
export function noticeLinkChoice(
  task: WarehouseTask,
  notices: ShipmentNotice[],
  linked?: LinkedShipmentNotice | null,
  activeCustomer?: string,
): NoticeLinkChoice | null {
  if (!isUnplannedReceipt(task)) return null;
  const requestId = coerceText(task.customer_request_id);
  const openNotice = notices.find((notice) => notice.id === requestId);
  if (requestId && !openNotice && linked === undefined) return null;
  const linkedOption: NoticeOption | null = !requestId
    ? null
    : openNotice
      ? openNoticeOption(openNotice)
      : {
          id: requestId,
          title: linked?.number || requestId,
          detail: DECIDED_NOTICE_LABEL[linked?.status ?? ""] ?? "",
        };
  // A ficha recebe o id da fila ("receiving:<id>"); a aprovação grava o do recebimento.
  const receiptId = coerceText(task.reference) || task.id.replace(/^receiving:/, "");
  const approvedWithArrival = Boolean(linked && linked.id === requestId && linked.inbound_id === receiptId);
  const taskCustomer = coerceText(task.customer);
  const otherCustomer = Boolean(activeCustomer && taskCustomer && taskCustomer !== activeCustomer);
  if (isTerminalTask(task) || approvedWithArrival || otherCustomer) {
    return linkedOption ? { editable: false, selectedId: requestId, options: [linkedOption] } : null;
  }
  return {
    editable: true,
    selectedId: requestId,
    options: [
      { id: "", title: "Sem aviso", detail: "" },
      ...(linkedOption && !openNotice ? [linkedOption] : []),
      ...notices.filter(notice => recordStockId(notice) === recordStockId(task)).map(openNoticeOption),
    ],
  };
}

/** "ENV-0001 · Camisaria Alfa · NF 1842 · Avulsa · 10 un." */
export function receivingArrivalMeta(
  task: WarehouseTask,
  notice?: Pick<ShipmentNotice, "number" | "supplier" | "invoice"> | null,
) {
  const base = receivingRowMeta(task);
  if (!notice) return base;
  return [notice.number, notice.supplier, notice.invoice ? `NF ${notice.invoice}` : null, base]
    .filter(Boolean)
    .join(" · ");
}

/**
 * A situação da chegada por caixa: com caixa iniciada, ela já está em
 * conferência, embora o servidor só mude a chegada na conclusão.
 */
export function situacaoDaChegada(task: WarehouseTask) {
  if (chegadaPorCaixa(task) && normalizeStatus(task.status) === "created" && (task.boxes?.length ?? 0) > 0) {
    return statusLabel("checking");
  }
  return statusLabel(task.status);
}

function caixasText(count: number) {
  return count ? `${formatNumber(count)} ${count === 1 ? "caixa" : "caixas"}` : null;
}

/** "Prevista · em conferência · 1 linha · 1.000 un. · prazo 09/10/2026, 14:00" */
export function receivingRowMeta(task: WarehouseTask) {
  const lines = task.items?.length ?? 0;
  const status = normalizeStatus(task.status);
  // A chegada por caixa: o modo, a NF e as caixas (mockups WmsReceberFila e WmsRecebimentoCaixa).
  if (chegadaPorCaixa(task)) {
    return [
      isUnplannedReceipt(task) ? "Avulsa" : "Prevista",
      situacaoDaChegada(task),
      "por caixa",
      task.invoice_number ? `NF ${task.invoice_number}` : null,
      unitsText(task),
      caixasText(task.boxes?.length ?? 0),
    ]
      .filter(Boolean)
      .join(" · ");
  }
  return [
    isUnplannedReceipt(task) ? "Avulsa" : "Prevista",
    status && status !== "planned" ? statusLabel(task.status) : null,
    lines ? `${formatNumber(lines)} ${lines === 1 ? "linha" : "linhas"}` : null,
    unitsText(task),
    task.due_at ? `prazo ${formatDate(task.due_at)}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** "Avulsa · recebida · NF 48.230 · 59 un. · falta marcada 12 un. · entrada concluída 03/11/2026, 16:14" */
export function guardandoRowMeta(task: WarehouseTask) {
  const linhas = (task.items ?? []).map((item) => ({ ...item, id: item.id ?? "" }));
  const totais = totaisDaChegada(linhas);
  return [
    isUnplannedReceipt(task) ? "Avulsa" : "Prevista",
    statusLabel(task.status),
    task.invoice_number ? `NF ${task.invoice_number}` : null,
    `${formatNumber(totais.emCaixas)} un.`,
    totais.faltaMarcada ? `falta marcada ${formatNumber(totais.faltaMarcada)} un.` : null,
    task.received_at ? `entrada concluída ${formatDate(task.received_at)}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** O destino da guarda; o "local" igual à origem (a fila preenche assim a guarda sem prateleira) não é destino. */
export function destinoDaGuarda(task: WarehouseTask) {
  const firstItem = task.items?.[0];
  const origem = coerceText(task.source_location_id, firstItem?.source_location_id) || "RECEBIMENTO";
  const destino = coerceText(task.destination_location_id, task.location, firstItem?.destination_location_id);
  return destino && destino.toUpperCase() !== origem.toUpperCase() ? destino : "";
}

/** "Guardar caixa CX-000131 em B-02"; sem destino, só a caixa. */
export function tituloDaGuarda(task: WarehouseTask) {
  if (!task.box_code) return null;
  const destino = destinoDaGuarda(task);
  return destino ? `Guardar caixa ${task.box_code} em ${destino}` : `Guardar caixa ${task.box_code}`;
}

/** A guarda da caixa que ainda não tem prateleira (decisão 14): o selo "sem prateleira". */
export function guardaSemPrateleira(task: WarehouseTask) {
  return Boolean(task.box_code) && !destinoDaGuarda(task);
}

const produtoDaLinha = (linha: LinhaDaCaixa) => ({ nome: linha.product_name, codigo: linha.client_item_code, tamanho: linha.size });
const codigoDaLinha = (linha: LinhaDaCaixa) => coerceText(linha.client_item_code, linha.sku_code);
// Sem o nome do produto, a linha vai pelo código, que já termina no tamanho.
const nomeDaLinha = (linha: LinhaDaCaixa) =>
  coerceText(linha.product_name) ? nomeComTamanho(produtoDaLinha(linha)) : codigoDaLinha(linha);
const familiaDaLinha = (linha: LinhaDaCaixa) =>
  coerceText(linha.product_name) ? nomeSemTamanho(produtoDaLinha(linha)) : codigoDaLinha(linha);

/**
 * O conteúdo da caixa na fila "Para guardar", no padrão do nome (06/11/2026):
 * as linhas se agrupam pelo nome sem o tamanho. Um produto só: o nome uma
 * vez e o tamanho de cada linha (sem tamanho, o código do cliente) com a
 * quantidade, "Polo Masculino Piquet Preto · XG 29 · GG 12 · 41 un."; uma
 * linha: "Polo Masculino Piquet Preto · GG · 18 un."; produtos diferentes:
 * cada linha com o nome e o tamanho, "Camisa Azul · M 3 · Calça Preta · 42 2
 * · 5 un.". O total fecha a frase.
 */
export function conteudoDaGuarda(lines: WarehouseTask["box_lines"]) {
  const linhas = (lines ?? []).filter((linha) => linha && coerceNumber(linha.counted_qty) > 0);
  if (!linhas.length) return null;
  const total = `${formatNumber(linhas.reduce((soma, linha) => soma + coerceNumber(linha.counted_qty), 0))} un.`;
  const quantidade = (linha: LinhaDaCaixa) => formatNumber(coerceNumber(linha.counted_qty));
  if (linhas.length === 1) return `${nomeDaLinha(linhas[0]!)} · ${total}`;
  const familias = new Set(linhas.map(familiaDaLinha));
  if (familias.size === 1) {
    const tamanhos = linhas.map(
      (linha) => `${tamanhoDoProduto({ codigo: linha.client_item_code, tamanho: linha.size }) ?? codigoDaLinha(linha)} ${quantidade(linha)}`,
    );
    return [...familias, ...tamanhos, total].join(" · ");
  }
  return [...linhas.map((linha) => `${nomeDaLinha(linha)} ${quantidade(linha)}`), total].join(" · ");
}

/** "280 un. · está em RECEBIMENTO · guardar em A-03-2" */
/**
 * A guarda que terminou: concluída (o saldo já está no destino) ou cancelada.
 * A fila e a ficha mostram onde ficou, não a origem nem "guardar em".
 */
export function situacaoDaGuardaEncerrada(task: WarehouseTask): string | null {
  if (!isTerminalTask(task)) return null;
  if (normalizeStatus(task.status) !== "completed") return "guarda cancelada";
  const destino = destinoDaGuarda(task);
  return destino ? `guardada em ${destino}` : "guardada";
}

export function putawayRowMeta(task: WarehouseTask) {
  const encerrada = situacaoDaGuardaEncerrada(task);
  if (encerrada) {
    return [task.box_code ? conteudoDaGuarda(task.box_lines) ?? unitsText(task) : unitsText(task), encerrada].join(" · ");
  }
  const firstItem = task.items?.[0];
  const source =
    coerceText(task.source_location_id, firstItem?.source_location_id) || "RECEBIMENTO";
  // A guarda da caixa: o conteúdo e onde ela está; o destino vai no título.
  if (task.box_code) {
    return [
      conteudoDaGuarda(task.box_lines) ?? unitsText(task),
      `está em ${source}`,
      task.box ? situacaoDaEtiqueta(task.box) : null,
      normalizeStatus(task.status) === "in_progress" ? "em execução" : null,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  const destination = coerceText(
    task.destination_location_id,
    task.location,
    firstItem?.destination_location_id,
  );
  const status = normalizeStatus(task.status);
  return [
    unitsText(task),
    `está em ${source}`,
    destination && destination.toUpperCase() !== source.toUpperCase()
      ? `guardar em ${destination}`
      : null,
    status === "in_progress" ? "em execução" : null,
    // A guarda aberta no Estoque (parte 7e, decisão 16).
    task.source === "wms_area_putaway" ? "aberta no Estoque" : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
