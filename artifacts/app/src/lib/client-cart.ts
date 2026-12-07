import { explicitDestination, isOrderPurpose, type OrderPurpose } from "@workspace/dominio";

export type StoredCart = {
  cart: Record<string, number>;
  orderName: string;
  destination: string;
  orderPurpose?: OrderPurpose;
  destinationState?: string;
  destinationPostalCode?: string;
  dueAt: string;
  notes: string;
  /**
   * A mensagem do Agent Dute de onde o pedido saiu ("Abrir no Estoque"): o
   * envio leva o id dela (agent_message_id), e o servidor liga o pedido ao
   * cartão da conversa, que deixa de oferecer o próprio envio.
   */
  mensagemDoAgente?: string;
  /** O envio deste pedido que ainda não deu certo na tela (envioDoPedido). */
  envio?: EnvioDoPedido;
};

/**
 * A chave com que o pedido foi enviado e o conteúdo que ela levou. A nova
 * tentativa do mesmo pedido repete a chave: se a resposta se perdeu depois de
 * o servidor gravar, ele devolve o pedido gravado em vez de criar outro e
 * reservar o estoque de novo. O pedido mudado é outro envio, com outra chave.
 */
export type OrderCartFields = Omit<StoredCart, "cart" | "envio" | "mensagemDoAgente">;

export type EnvioDoPedido = { chave: string; conteudo: string };

export type CartStorage = Pick<Storage, "getItem" | "setItem">;

// Sem storage (aba privada, bloqueado ou cheio), o pedido vale só nesta visita.
const visit = new Map<string, string>();
const cartWriteListeners = new Set<() => void>();

/** O evento storage só chega às outras abas. O painel também acompanha as gravações desta aba. */
export function subscribeCartWrites(listener: () => void) {
  cartWriteListeners.add(listener);
  return () => { cartWriteListeners.delete(listener); };
}

export function emptyStoredCart(): StoredCart {
  return { cart: {}, orderName: "", destination: "", dueAt: "", notes: "" };
}

/** O localStorage, ou null quando o navegador bloqueia até chegar nele. */
export function browserCartStorage(): CartStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Por cliente e por pessoa: quem entra depois no mesmo aparelho não abre o pedido de outro. */
export function cartStorageKey(customerCode: string, uid: string, stockId = "store") {
  if (!customerCode || !uid || !stockId) return "";
  // Os pedidos já guardados antes da divisão pertencem ao estoque original.
  return stockId === "store" ? `dute.portal.pedido.${customerCode}.${uid}`
    : `dute.portal.pedido-estoque.${JSON.stringify([customerCode, uid, stockId])}`;
}

function quantities(value: unknown): Record<string, number> {
  if (!value || typeof value !== "object") return {};
  const cart: Record<string, number> = {};
  for (const [key, quantity] of Object.entries(value as Record<string, unknown>)) {
    const parsed = Number(quantity);
    if (!key || !Number.isFinite(parsed) || parsed <= 0) continue;
    cart[key] = Math.floor(parsed);
  }
  return cart;
}

function text(value: unknown) {
  return typeof value === "string" ? value : "";
}

function parseStoredCart(raw: string | null | undefined): StoredCart {
  if (!raw) return emptyStoredCart();
  try {
    const parsed = JSON.parse(raw) as Partial<StoredCart>;
    const mensagem = text(parsed.mensagemDoAgente);
    const chave = text(parsed.envio?.chave);
    const conteudo = text(parsed.envio?.conteudo);
    return {
      cart: quantities(parsed.cart),
      orderName: text(parsed.orderName),
      destination: text(parsed.destination),
      ...(isOrderPurpose(parsed.orderPurpose) ? { orderPurpose: parsed.orderPurpose } : {}),
      ...(text(parsed.destinationState) ? { destinationState: text(parsed.destinationState) } : {}),
      ...(text(parsed.destinationPostalCode) ? { destinationPostalCode: text(parsed.destinationPostalCode) } : {}),
      dueAt: text(parsed.dueAt),
      notes: text(parsed.notes),
      ...(mensagem ? { mensagemDoAgente: mensagem } : {}),
      ...(chave && conteudo ? { envio: { chave, conteudo } } : {}),
    };
  } catch {
    return emptyStoredCart();
  }
}

export function readStoredCart(storage: Pick<Storage, "getItem"> | null, key: string): StoredCart {
  if (!key) return emptyStoredCart();
  try {
    return parseStoredCart(visit.get(key) ?? storage?.getItem(key));
  } catch {
    return emptyStoredCart();
  }
}

/** O pedido está gravado no storage, e não só na cópia desta visita. */
export function isStoredCartSaved(storage: CartStorage | null, key: string) {
  if (!key || !storage || visit.has(key)) return false;
  try {
    return storage.getItem(key) !== null;
  } catch {
    return false;
  }
}

export function writeStoredCart(storage: Pick<Storage, "setItem"> | null, key: string, draft: StoredCart) {
  if (!key) return;
  const raw = JSON.stringify(draft);
  visit.set(key, raw);
  try {
    if (!storage) return;
    storage.setItem(key, raw);
    visit.delete(key);
  } catch {
    // Storage bloqueado ou cheio: fica a cópia desta visita.
  } finally {
    for (const listener of cartWriteListeners) listener();
  }
}

export function patchStoredCart(storage: CartStorage | null, key: string, patch: Partial<StoredCart>): StoredCart {
  const next = { ...readStoredCart(storage, key), ...patch };
  // O pedido vazio (enviado ou esvaziado) não fica ligado ao cartão do agente
  // nem ao envio de antes: o próximo é outro pedido.
  if (!Object.keys(next.cart).length) {
    delete next.mensagemDoAgente;
    delete next.envio;
  }
  writeStoredCart(storage, key, next);
  return next;
}

/** Ao confirmar, consome só as peças enviadas e conserva as edições feitas por outra aba durante o POST. */
export function consumirEnvioGuardado(storage: CartStorage | null, key: string, enviado: StoredCart): StoredCart {
  const atual = readStoredCart(storage, key);
  if (!key || atual.envio?.chave !== enviado.envio?.chave || atual.mensagemDoAgente !== enviado.mensagemDoAgente) return atual;
  const restante = emptyStoredCart();
  for (const [produto, quantidade] of Object.entries(atual.cart)) {
    const sobra = quantidade - (enviado.cart[produto] ?? 0);
    if (sobra > 0) restante.cart[produto] = sobra;
  }
  for (const campo of ["orderName", "destination", "dueAt", "notes"] as const) {
    if (atual[campo] !== enviado[campo]) restante[campo] = atual[campo];
  }
  if (atual.orderPurpose && atual.orderPurpose !== enviado.orderPurpose) restante.orderPurpose = atual.orderPurpose;
  if (atual.destinationState && atual.destinationState !== enviado.destinationState) restante.destinationState = atual.destinationState;
  if (atual.destinationPostalCode && atual.destinationPostalCode !== enviado.destinationPostalCode) restante.destinationPostalCode = atual.destinationPostalCode;
  writeStoredCart(storage, key, restante);
  return restante;
}

/** O envio guardado, se o pedido é o mesmo; senão, um envio novo com outra chave. */
export function envioDoPedido(
  guardado: EnvioDoPedido | null | undefined,
  conteudo: string,
  novaChave: () => string,
): EnvioDoPedido {
  return guardado?.conteudo === conteudo ? guardado : { chave: novaChave(), conteudo };
}

type CartStorageEvent = Pick<StorageEvent, "key" | "newValue" | "storageArea">;

/**
 * Outra aba mudou ou apagou este pedido: o pedido guardado agora, ou null
 * quando o evento é de outra coisa. Lê o storage, não o `newValue`: um evento
 * atrasado não traz de volta um pedido que já mudou de novo.
 */
export function storedCartFromStorageEvent(
  event: CartStorageEvent,
  storage: CartStorage | null,
  key: string,
): StoredCart | null {
  if (!key || !storage || event.storageArea !== storage) return null;
  // Sem chave, a outra aba limpou o storage inteiro.
  if (event.key !== null && event.key !== key) return null;
  // A outra aba gravou no storage: a cópia desta visita ficou velha.
  visit.delete(key);
  return readStoredCart(storage, key);
}

/** Ouve as outras abas; devolve como parar. Sem storage ou sem chave, não ouve nada. */
export function watchStoredCart(
  target: EventTarget | null,
  storage: CartStorage | null,
  key: string,
  onChange: (draft: StoredCart) => void,
): () => void {
  if (!target || !storage || !key) return () => undefined;
  const listener = (event: Event) => {
    try {
      const next = storedCartFromStorageEvent(event as StorageEvent, storage, key);
      if (next) onChange(next);
    } catch {
      // Evento que não dá para ler não derruba a tela.
    }
  };
  target.addEventListener("storage", listener);
  return () => target.removeEventListener("storage", listener);
}

/** Um pedido enviado antes desta escolha conserva a finalidade original ao repetir o envio. */
export function cartPurpose(stored: StoredCart, stockId: string): OrderPurpose {
  if (stored.orderPurpose) return stored.orderPurpose;
  if (stored.envio) {
    try {
      const sent = JSON.parse(stored.envio.conteudo);
      if (sent?.type === "retirada" && (sent.stock_id || "store") === stockId) {
        return isOrderPurpose(sent.order_purpose) ? sent.order_purpose : "store_replenishment";
      }
    } catch { /* Conteúdo legado irregular: use o padrão do estoque. */ }
  }
  return stockId === "store" ? "store_replenishment" : "other_delivery";
}

/** A gravação anterior ao novo formulário não tinha geografia estruturada. */
export function usesLegacyOrderFields(fields: OrderCartFields) {
  const inferred = explicitDestination(fields.destination);
  return fields.orderPurpose === "store_replenishment" &&
    (!fields.destinationState || fields.destinationState === inferred.state) &&
    (!fields.destinationPostalCode || fields.destinationPostalCode.replace("-", "") === inferred.postal);
}
