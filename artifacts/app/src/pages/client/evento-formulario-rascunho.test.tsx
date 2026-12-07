// @vitest-environment jsdom
import { Fragment, StrictMode, Suspense, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Route, Router, Switch } from "wouter";
import { memoryLocation } from "wouter/memory-location";

import { CAMPOS_DO_MOMENTO, ROTULO_DO_OUTRO } from "@/lib/eventos/rotulos";
import type { EventoView, PrecoDaEdicao } from "@/lib/eventos/leitura";
import type { EdicaoView, ResultadoDoSalvar, TipoDeMomento } from "@/lib/eventos/tipos";
import { edicao as edicaoDeTeste, edicaoDaNecton, momento, produtosDaNecton } from "@/test/eventos-necton";

/**
 * O rascunho da edição no portal (spec, "As telas › Portal"; Review Focus da
 * parte 4): o nascimento pelo nome, a mesma chave na tentativa sem resposta,
 * o salvamento automático de um segundo, a recusa no campo, o conflito com
 * outra aba, a hora da entrega no local, a falta de saldo e o envio. Relógio
 * falso; as callables e as leituras ao vivo simuladas. Dados sintéticos.
 */

type Chamada<T> = { entrada: Record<string, unknown>; resolver: (resultado: T) => void; rejeitar: (erro: unknown) => void };

const estado = vi.hoisted(() => ({
  salvar: [] as Array<Chamada<unknown>>,
  enviar: [] as Array<Chamada<unknown>>,
  toasts: [] as Array<Record<string, unknown>>,
  viva: new Map<string, unknown>(),
  eventos: [] as unknown[],
  precos: [] as unknown[],
  overview: {} as Record<string, unknown>,
  falhaEventos: false,
  falhaPrecos: false,
  modulos: ["wms"],
  precoDaOrigem: vi.fn(),
  tentativas: [] as string[],
  versao: 0,
  ouvintes: new Set<() => void>(),
}));

vi.mock("@/lib/wms/eventos", () => ({
  salvarEdicao: (entrada: Record<string, unknown>) => new Promise((resolver, rejeitar) => estado.salvar.push({ entrada, resolver, rejeitar })),
  enviarEdicao: (entrada: Record<string, unknown>) => new Promise((resolver, rejeitar) => estado.enviar.push({ entrada, resolver, rejeitar })),
  cancelarEdicao: () => new Promise(() => undefined),
}));

vi.mock("@/lib/eventos/use-eventos", async () => {
  const { useSyncExternalStore } = await import("react");
  const ouvir = () =>
    useSyncExternalStore(
      (ouvinte) => {
        estado.ouvintes.add(ouvinte);
        return () => estado.ouvintes.delete(ouvinte);
      },
      () => estado.versao,
    );
  const aoVivo = { erro: false, tentando: false, tentar: () => undefined, falta: null, lidaEm: null };
  return {
    useEdicaoDoEvento: (id: string | null) => {
      ouvir();
      return { ...aoVivo, edicao: id ? estado.viva.get(id) : undefined };
    },
    useEventosDoCliente: () => {
      ouvir();
      if (estado.falhaEventos) return { ...aoVivo, erro: true, falta: "servidor", itens: null, tentar: () => estado.tentativas.push("eventos") };
      return { ...aoVivo, itens: estado.eventos };
    },
    usePrecosDoCliente: () => {
      ouvir();
      if (estado.falhaPrecos) return { ...aoVivo, erro: true, falta: "servidor", itens: null, tentar: () => estado.tentativas.push("precos") };
      return { ...aoVivo, itens: estado.precos };
    },
    usePrecoDaEdicaoDoCliente: (codigo: string, id: string | null) => {
      ouvir();
      return { ...aoVivo, ...estado.precoDaOrigem(codigo, id) };
    },
    useEdicoesDoCliente: () => {
      ouvir();
      return { ...aoVivo, itens: [] };
    },
  };
});

vi.mock("@/lib/auth", () => ({ useAppUser: () => ({ user: { publicMetadata: { customer_code: "BTG", role: "cliente" } }, isLoaded: true }) }));
vi.mock("@/lib/operation-profile", () => ({ useOperationProfile: () => ({ profile: { modules: estado.modulos } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: (aviso: Record<string, unknown>) => estado.toasts.push(aviso) }) }));
vi.mock("./shared", async (importOriginal) => {
  const original = await importOriginal<typeof import("./shared")>();
  const { useSyncExternalStore } = await import("react");
  return {
    ...original,
    ClientDataBoundary: ({ children }: { children: (overview: Record<string, unknown>) => React.ReactNode }) => {
      useSyncExternalStore(
        (ouvinte) => {
          estado.ouvintes.add(ouvinte);
          return () => estado.ouvintes.delete(ouvinte);
        },
        () => estado.versao,
      );
      return <>{children(estado.overview)}</>;
    },
  };
});

import { ClienteEventoEdicao, ClienteEventoNovo } from "./evento-formulario";

const NECTON = edicaoDaNecton();
const CAPA: EventoView = {
  id: NECTON.event_id,
  customer_code: "BTG",
  name: "B2B Conference Necton",
  description: "Lounge, balcão de recepção e brindes da conferência B2B da Necton",
  status: "active",
  editions_count: 1,
  last_edition_id: NECTON.id,
  last_edition_label: "2027",
};
const PRECO: PrecoDaEdicao = { id: NECTON.id, valor_declarado_cents: 10_000_000, fechado_cents: null };

/** O overview do portal com os produtos da Necton (o saldo livre e o valor de cada SKU). */
function overviewCom(disponivel: (sku: string, livre: number) => number = (_sku, livre) => livre) {
  return {
    inventory: {
      items: produtosDaNecton().map((produto, indice) => ({
        sku_code: produto.sku,
        client_item_code: produto.clientItemCode,
        product_name: NECTON.itens[indice].product_name,
        category: NECTON.itens[indice].category,
        qty_available: disponivel(produto.sku, produto.available),
        qty_on_hand: produto.total,
        total_value: produto.value,
      })),
    },
  };
}

let raiz: Root | null = null;
let container: HTMLDivElement | null = null;
let memoria: ReturnType<typeof memoryLocation>;

/**
 * Um irmão que suspende a primeira renderização da rota da edição, como uma
 * tela sob demanda que ainda baixa: o React descarta essa renderização e
 * refaz a rota do zero quando a espera acaba.
 */
const suspensao = { liberada: false, espera: null as Promise<void> | null, liberar: () => undefined as void };

function SuspendeUmaVez() {
  if (!suspensao.liberada) {
    suspensao.espera ??= new Promise<void>((resolver) => {
      suspensao.liberar = () => {
        suspensao.liberada = true;
        resolver();
      };
    });
    throw suspensao.espera;
  }
  return null;
}

async function abrir(caminho: string, opcoes: { edicaoQueSuspende?: boolean; strictMode?: boolean } = {}) {
  memoria = memoryLocation({ path: caminho, record: true });
  const Modo = opcoes.strictMode ? StrictMode : Fragment;
  container = document.createElement("div");
  document.body.appendChild(container);
  raiz = createRoot(container);
  await act(async () =>
    raiz!.render(
      <Modo><Router hook={memoria.hook} searchHook={memoria.searchHook}>
        <Switch>
          <Route path="/portal/eventos/novo" component={ClienteEventoNovo} />
          {opcoes.edicaoQueSuspende ? (
            <Route path="/portal/eventos/edicao">
              <Suspense fallback={<p>Abrindo a edição</p>}>
                <ClienteEventoEdicao />
                <SuspendeUmaVez />
              </Suspense>
            </Route>
          ) : (
            <Route path="/portal/eventos/edicao" component={ClienteEventoEdicao} />
          )}
          <Route path="/portal/eventos">
            <p>Lista dos eventos</p>
          </Route>
        </Switch>
      </Router></Modo>,
    ),
  );
}

const abrirANecton = () => abrir(`/portal/eventos/edicao?id=${NECTON.id}`);

function servidor(mudanca: () => void) {
  act(() => {
    mudanca();
    estado.versao += 1;
    for (const ouvinte of [...estado.ouvintes]) ouvinte();
  });
}

const novaEtapa = () => container!.querySelector<HTMLFieldSetElement>('fieldset[aria-label="Nova etapa"]');

const campo = (seletor: string) => {
  const achado = novaEtapa()?.querySelector<HTMLInputElement>(seletor) ?? container!.querySelector<HTMLInputElement>(seletor);
  if (!achado) throw new Error(`Sem o campo ${seletor}`);
  return achado;
};

async function abrirDetalhesDo(alvo: Element) {
  const detalhes = alvo.closest("details");
  if (detalhes && !detalhes.open) await act(async () => detalhes.querySelector("summary")!.click());
}

async function digitar(seletor: string, valor: string) {
  const alvo = campo(seletor);
  await abrirDetalhesDo(alvo);
  await act(async () => {
    const prototipo = alvo instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototipo, "value")!.set!.call(alvo, valor);
    alvo.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function sair(seletor: string) {
  await act(async () => {
    campo(seletor).dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
}

async function avancar(ms: number) {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
}

async function responder<T>(chamada: Chamada<T> | undefined, resultado: T) {
  if (!chamada) throw new Error("Sem a chamada");
  await act(async () => chamada.resolver(resultado));
}

async function recusar(chamada: Chamada<unknown> | undefined, code: string, message: string) {
  if (!chamada) throw new Error("Sem a chamada");
  await act(async () => chamada.rejeitar(Object.assign(new Error(message), { code })));
}

function botao(rotulo: string): HTMLButtonElement {
  const achado = Array.from(container!.querySelectorAll<HTMLButtonElement>("button")).find(
    (item) => item.getAttribute("aria-label") === rotulo || item.textContent?.trim() === rotulo || item.querySelector(".botao-acao-camada[data-atual]")?.textContent?.trim() === rotulo,
  );
  if (!achado) throw new Error(`Sem o botão ${rotulo}`);
  return achado;
}

function link(rotulo: string): HTMLAnchorElement {
  const achado = Array.from(container!.querySelectorAll<HTMLAnchorElement>("a")).find((item) => item.textContent?.trim() === rotulo);
  if (!achado) throw new Error(`Sem o link ${rotulo}`);
  return achado;
}

async function clicar(rotulo: string) {
  const alvo = botao(rotulo);
  await abrirDetalhesDo(alvo);
  await act(async () => alvo.click());
}

async function escolherTipoDeEtapa(tipo: TipoDeMomento) {
  await clicar("Adicionar etapa");
  const seletor = novaEtapa()!.querySelector<HTMLSelectElement>("#tipo-da-etapa")!;
  await act(async () => {
    seletor.value = tipo;
    seletor.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function adicionarEtapa(tipo: TipoDeMomento, data: string, nome?: string) {
  await escolherTipoDeEtapa(tipo);
  if (nome) await digitar(`[aria-label="${ROTULO_DO_OUTRO}"]`, nome);
  await digitar(`[aria-label="${CAMPOS_DO_MOMENTO[tipo].data}"]`, data);
  await clicar("Adicionar ao cronograma");
  expect(novaEtapa()).toBeNull();
}

function salvo(edicao: EdicaoView, extra: Partial<EdicaoView> = {}): ResultadoDoSalvar {
  const edition = { ...edicao, ...extra };
  return { id: edition.id, edicao: edition.edicao, created: false, edition };
}

const ultimoPatch = () => estado.salvar.at(-1)!.entrada as { id: string; expected_edicao: number; patch: Record<string, unknown> };
const textoDe = (seletor: string) => container!.querySelector(seletor)?.textContent ?? null;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  estado.salvar = [];
  estado.enviar = [];
  estado.toasts = [];
  estado.viva = new Map([[NECTON.id, NECTON]]);
  estado.eventos = [CAPA];
  estado.precos = [PRECO];
  estado.overview = overviewCom();
  estado.falhaEventos = false;
  estado.falhaPrecos = false;
  estado.modulos = ["wms"];
  estado.precoDaOrigem.mockReset().mockReturnValue({ itens: [PRECO] });
  estado.tentativas = [];
  estado.versao = 0;
  suspensao.liberada = false;
  suspensao.espera = null;
});

afterEach(() => {
  act(() => raiz?.unmount());
  raiz = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
  estado.ouvintes.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("o nascimento a partir da edição anterior", () => {
  const origem = {
    ...NECTON,
    status: "fechado" as const,
    cronograma: [
      momento("outro", { data: "2027-01-27", hora: "15:00" }, { rotulo: "Teste de som" }),
      NECTON.cronograma.find((linha) => linha.tipo === "evento")!,
    ],
  };
  const rota = `/portal/eventos/novo?a_partir_de=${origem.id}`;

  it("espera o valor declarado, cria uma vez em StrictMode e grava a primeira data só no rascunho novo", async () => {
    estado.viva.set(origem.id, origem);
    estado.precoDaOrigem.mockReturnValue({ itens: null });
    await abrir(rota, { strictMode: true });
    expect(estado.salvar).toHaveLength(0);
    servidor(() => estado.precoDaOrigem.mockReturnValue({ itens: [PRECO] }));
    expect(estado.salvar).toHaveLength(1);
    expect(estado.salvar[0].entrada).toMatchObject({
      event_id: origem.event_id, origem_edicao_id: origem.id, idempotency_key: expect.any(String),
      patch: { coleta: { valor_declarado_cents: PRECO.valor_declarado_cents }, observacoes: origem.observacoes },
    });
    expect(estado.salvar[0].entrada.patch).not.toHaveProperty("cronograma");
    const nova = { ...origem, id: "ced_000000000000ab11", status: "rascunho" as const, edicao: 1, cronograma: [], origem_edicao_id: origem.id };
    await responder(estado.salvar[0], { id: nova.id, edicao: 1, created: true, edition: nova });
    expect(memoria.history).toEqual([`/portal/eventos/edicao?id=${nova.id}`]);
    const datas = [...container!.querySelectorAll<HTMLInputElement>('input[placeholder="dd/mm/aaaa"]')];
    expect(datas).toHaveLength(origem.cronograma.length);
    expect(campo(`[aria-label="${ROTULO_DO_OUTRO}"]`).value).toBe("Teste de som");
    expect(datas.every((data) => data.value === "")).toBe(true);
    const horas = [...container!.querySelectorAll<HTMLInputElement>('input[type="time"]')];
    expect(horas.some((hora) => hora.value === origem.cronograma[0].previsto.hora)).toBe(true);
    await avancar(1_001);
    expect(estado.salvar).toHaveLength(1);
    await digitar('input[placeholder="dd/mm/aaaa"]', "2028-01-05");
    await avancar(1_001);
    expect(ultimoPatch()).toMatchObject({ id: nova.id, expected_edicao: 1, patch: { cronograma: [{ data: "2028-01-05", hora: origem.cronograma[0].previsto.hora }] } });
    const [momento] = ultimoPatch().patch.cronograma as object[];
    expect(momento).not.toHaveProperty("id");
    expect(momento).not.toHaveProperty("feito");
  });

  it("repete a mesma chave e o conteúdo original após perder a resposta; ao sair, a resposta tardia não troca a rota", async () => {
    estado.viva.set(origem.id, origem);
    await abrir(rota, { strictMode: true });
    expect(estado.salvar).toHaveLength(1);
    await recusar(estado.salvar[0], "unavailable", "Sem confirmação do servidor");
    servidor(() => estado.precoDaOrigem.mockReturnValue({ itens: [] }));
    await clicar("Tentar de novo");
    expect(estado.salvar).toHaveLength(2);
    expect(estado.salvar[1].entrada).toEqual(estado.salvar[0].entrada);
    await act(async () => memoria.navigate("/portal/eventos"));
    await responder(estado.salvar[1], { id: "ced_000000000000ab11", edicao: 1, created: false, edition: { ...origem, status: "rascunho" } });
    expect(memoria.history.at(-1)).toBe("/portal/eventos");
  });

  it("recusa origem de outro cliente antes de ler seus valores ou criar o rascunho", async () => {
    estado.viva.set(origem.id, { ...origem, customer_code: "Outro cliente" });
    await abrir(rota);
    expect(estado.precoDaOrigem.mock.calls.every(([, id]) => id == null)).toBe(true);
    expect(estado.salvar).toHaveLength(0);
    expect(memoria.history).toEqual(["/portal/eventos"]);
  });

  it("fora do contrato de Armazenagem, nem assina o preço; uma falha de leitura também não vira preço em branco", async () => {
    estado.viva.set(origem.id, origem);
    estado.modulos = [];
    await abrir(rota);
    expect(estado.salvar).toHaveLength(0);
    expect(estado.precoDaOrigem).not.toHaveBeenCalled();
    expect(memoria.history).toEqual(["/portal/eventos"]);

    estado.modulos = ["wms"];
    const tentar = vi.fn();
    estado.precoDaOrigem.mockReturnValue({ itens: null, erro: true, falta: "servidor", tentar });
    await act(async () => memoria.navigate(rota));
    expect(estado.salvar).toHaveLength(0);
    await clicar("Tentar de novo");
    expect(tentar).toHaveBeenCalledOnce();
    servidor(() => estado.precoDaOrigem.mockReturnValue({ itens: [] }));
    expect(estado.salvar).toHaveLength(1);
    expect(estado.salvar[0].entrada.patch).not.toHaveProperty("coleta.valor_declarado_cents");
  });
});

describe("o nascimento", () => {
  it("nasce ao sair do nome: salvarEdicao com idempotency_key e name, e a rota vira edicao?id= sem entrada no histórico", async () => {
    estado.viva = new Map();
    await abrir("/portal/eventos/novo");
    await digitar("#evento-nome", "B2B Conference Necton");
    await avancar(2_000);
    expect(estado.salvar).toHaveLength(0);
    await sair("#evento-nome");
    expect(estado.salvar).toHaveLength(1);
    const criacao = estado.salvar[0].entrada as Record<string, unknown>;
    expect(criacao).toMatchObject({ name: "B2B Conference Necton", description: null });
    expect(typeof criacao.idempotency_key).toBe("string");
    expect("id" in criacao).toBe(false);
    const nascida = edicaoDeTeste({ id: NECTON.id, event_id: NECTON.event_id, event_name: "B2B Conference Necton", edicao: 1 });
    await responder(estado.salvar[0], { id: nascida.id, edicao: 1, created: true, edition: nascida });
    expect(memoria.history).toEqual([`/portal/eventos/edicao?id=${NECTON.id}`]);
    expect(campo("#evento-nome").value).toBe("B2B Conference Necton");
    expect(estado.salvar).toHaveLength(1);
    // Depois do nascimento, a mudança grava pelo patch, com a versão da criação.
    await digitar("#evento-local", "Hotel Unique");
    await avancar(1_000);
    expect(ultimoPatch()).toMatchObject({ id: NECTON.id, expected_edicao: 1, patch: { onde: { local: "Hotel Unique" } } });
  });

  it("a mesma chave repete na tentativa sem resposta; created: false não cria segunda rota", async () => {
    estado.viva = new Map();
    await abrir("/portal/eventos/novo");
    await digitar("#evento-nome", "Feira de Investimentos");
    await sair("#evento-nome");
    await recusar(estado.salvar[0], "unavailable", "Sem conexão.");
    expect(estado.toasts.at(-1)).toMatchObject({ title: "Rascunho não salvo" });
    expect(memoria.history).toEqual(["/portal/eventos/novo"]);
    await sair("#evento-nome");
    expect(estado.salvar).toHaveLength(2);
    expect((estado.salvar[1].entrada as { idempotency_key: string }).idempotency_key).toBe((estado.salvar[0].entrada as { idempotency_key: string }).idempotency_key);
    const ja = edicaoDeTeste({ id: "ced_00000000000000c9", event_name: "Feira de Investimentos", edicao: 2 });
    await responder(estado.salvar[1], { id: ja.id, edicao: 2, created: false, edition: ja });
    expect(memoria.history).toEqual([`/portal/eventos/edicao?id=${ja.id}`]);
    // A criação repetida pode ter achado outra coisa no servidor: o patch seguinte leva o formulário inteiro.
    await avancar(0);
    expect(ultimoPatch()).toMatchObject({ id: ja.id, expected_edicao: 2, patch: { evento: { name: "Feira de Investimentos" } } });
    expect(estado.salvar).toHaveLength(3);
  });
});

describe("o que se digita enquanto o rascunho nasce", () => {
  it.each([false, true])("chega à rota nova e grava uma vez, e a entrega sai do mapa quando a tela monta (a primeira renderização da rota nova descartada: %s)", async (edicaoQueSuspende) => {
    estado.viva = new Map();
    await abrir("/portal/eventos/novo", { edicaoQueSuspende });
    await digitar("#evento-nome", "B2B Conference Necton");
    await sair("#evento-nome");
    expect(estado.salvar).toHaveLength(1);
    // A criação ainda não respondeu e a pessoa já passou para o local.
    await digitar("#evento-local", "Hotel Unique");
    const nascida = edicaoDeTeste({ id: NECTON.id, event_id: NECTON.event_id, event_name: "B2B Conference Necton", edicao: 1 });
    estado.viva = new Map([[nascida.id, nascida]]);
    await responder(estado.salvar[0], { id: nascida.id, edicao: 1, created: true, edition: nascida });
    expect(memoria.history).toEqual([`/portal/eventos/edicao?id=${NECTON.id}`]);
    if (edicaoQueSuspende) await act(async () => suspensao.liberar());
    await avancar(1_000);
    expect(campo("#evento-local").value).toBe("Hotel Unique");
    // "Edição de", travado depois do nascimento, mostra o evento que a criação fez.
    expect(container!.querySelector<HTMLSelectElement>("#evento-edicao-de")?.value).toBe(NECTON.event_id);
    expect(estado.salvar).toHaveLength(2);
    expect(ultimoPatch()).toMatchObject({ id: NECTON.id, expected_edicao: 1, patch: { onde: { local: "Hotel Unique" } } });
    // Quem montou tirou a entrega: a mesma edição, aberta de novo, vem do documento vivo.
    act(() => raiz?.unmount());
    container?.remove();
    estado.viva = new Map([[nascida.id, { ...nascida, edicao: 2, onde: { ...nascida.onde, local: "Hotel Fasano" } }]]);
    await abrir(`/portal/eventos/edicao?id=${NECTON.id}`);
    expect(campo("#evento-local").value).toBe("Hotel Fasano");
  });

  it("'Cancelar' durante a criação grava, pelo patch, o que se digitou depois do nome, e a tela fica na lista", async () => {
    estado.viva = new Map();
    await abrir("/portal/eventos/novo");
    await digitar("#evento-nome", "B2B Conference Necton");
    await sair("#evento-nome");
    await digitar("#evento-local", "Hotel Unique");
    await act(async () => link("Cancelar").click());
    expect(memoria.history.at(-1)).toBe("/portal/eventos");
    const nascida = edicaoDeTeste({ id: NECTON.id, event_id: NECTON.event_id, event_name: "B2B Conference Necton", edicao: 1 });
    await responder(estado.salvar[0], { id: nascida.id, edicao: 1, created: true, edition: nascida });
    await avancar(0);
    expect(estado.salvar).toHaveLength(2);
    expect(ultimoPatch()).toMatchObject({ id: NECTON.id, expected_edicao: 1, patch: { onde: { local: "Hotel Unique" } } });
    expect(memoria.history.at(-1)).toBe("/portal/eventos");
  });
});

describe("o salvamento automático", () => {
  it("a mudança no local grava aos 1 000 ms com expected_edicao, sem o evento, o valor e os itens que não mudaram, e duas mudanças em 600 ms gravam uma vez", async () => {
    await abrirANecton();
    expect(campo("#coleta-valor").value).toBe("R$ 100.000,00");
    await digitar("#evento-local", "Hotel Unique Jardins");
    await avancar(600);
    await digitar("#evento-local", "Hotel Unique Jardins SP");
    await avancar(600);
    expect(estado.salvar).toHaveLength(0);
    await avancar(400);
    expect(estado.salvar).toHaveLength(1);
    const { id, expected_edicao, patch } = ultimoPatch();
    expect({ id, expected_edicao }).toEqual({ id: NECTON.id, expected_edicao: 3 });
    expect(patch.onde).toMatchObject({ local: "Hotel Unique Jardins SP" });
    expect(patch.coleta).toEqual({ onde: "BTG Pactual · Av. Brigadeiro Faria Lima, 3477", quantidade: 2190 });
    expect("itens" in patch).toBe(false);
    expect("evento" in patch).toBe(false);
    await responder(estado.salvar[0], salvo(NECTON, { edicao: 4 }));
    expect(textoDe("header")).toMatch(/Salvo \d{2}:\d{2}/);
    await digitar("#evento-endereco", "Av. Brigadeiro Luís Antônio, 4700 · Jardim Paulista");
    await avancar(1_000);
    expect(ultimoPatch().expected_edicao).toBe(4);
  });

  it.each(["29/02/2028", "29022028", "290220289"])("exibe %s com quatro dígitos no ano e grava a data civil", async (digitada) => {
    await abrirANecton();
    const seletor = '[aria-label="Data do evento"]';
    await digitar(seletor, digitada);
    expect(campo(seletor).value).toBe("29/02/2028");
    await clicar("Salvar rascunho");
    expect(textoDe("header")).toContain("Salvando…");
    expect(ultimoPatch().patch.cronograma).toContainEqual(expect.objectContaining({ tipo: "evento", data: "2028-02-29" }));
    await responder(estado.salvar[0], salvo(NECTON, { edicao: 4 }));
    expect(textoDe("header")).toMatch(/Salvo \d{2}:\d{2}/);
  });

  it.each(["automático", "manual"])("salvamento %s mostra o erro 400 junto à data sem manter o sucesso anterior", async (modo) => {
    await abrirANecton();
    await digitar("#evento-local", "Salão de teste");
    await clicar("Salvar rascunho");
    await responder(estado.salvar[0], salvo(NECTON, { edicao: 4 }));
    const seletor = '[aria-label="Data do evento"]';
    await digitar(seletor, "03052028");
    if (modo === "manual") await clicar("Salvar rascunho");
    else await avancar(1_000);
    await recusar(estado.salvar[1], "invalid-argument", "Data inválida");
    expect(campo(seletor).getAttribute("aria-invalid")).toBe("true");
    expect(textoDe(`#${campo(seletor).getAttribute("aria-describedby")}`)).toBe("Data inválida");
    expect(textoDe("header")).not.toContain("Salvo");
  });

  it.each(["mover", "remover"])("a recusa de data depois de %s a etapa não aponta para uma vizinha", async (acao) => {
    await abrirANecton();
    const seletor = '[aria-label="Data do evento"]';
    await digitar(seletor, "03052028");
    await clicar("Salvar rascunho");
    if (acao === "mover") await clicar("Mover Evento para cima");
    else await clicar("Remover Evento");
    await recusar(estado.salvar[0], "invalid-argument", "Data inválida");
    const invalidas = Array.from(container!.querySelectorAll('input[aria-invalid="true"]')).map((input) => input.getAttribute("aria-label"));
    expect(invalidas).toEqual(acao === "mover" ? ["Data do evento"] : []);
  });

  it("mantém a data incompleta ou impossível junto ao campo para correção", async () => {
    await abrirANecton();
    const seletor = '[aria-label="Data do evento"]';
    for (const valor of ["2802", "31022028"]) {
      await digitar(seletor, valor);
      await clicar("Salvar rascunho");
      expect(estado.salvar).toHaveLength(0);
      expect(campo(seletor).getAttribute("aria-invalid")).toBe("true");
    }
  });

  it("a mudança nos itens pelo diálogo grava aos 1 000 ms os itens só com as seis chaves de entrada; Escolher mais no Estoque leva ao Estoque montando o evento", async () => {
    await abrirANecton();
    await clicar("Ver os 100 itens");
    const dialogo = () => document.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialogo()?.textContent).toContain("Itens do evento · B2B Conference Necton");
    const gg = dialogo()!.querySelector<HTMLInputElement>('input[aria-label="Polo Masculino Piquet Arpoador GG"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(gg, "0");
      gg.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      gg.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    await avancar(1_000);
    const itens = ultimoPatch().patch.itens as Array<Record<string, unknown>>;
    expect(itens).toHaveLength(99);
    for (const item of itens) expect(Object.keys(item).sort()).toEqual(["category", "client_item_code", "product_name", "quantity", "size", "sku_code"]);
    await act(async () => {
      Array.from(dialogo()!.querySelectorAll("button"))
        .find((item) => item.textContent?.trim() === "Escolher mais no Estoque")!
        .click();
    });
    expect(memoria.history.at(-1)).toBe(`/portal/estoque?evento=${NECTON.id}`);
  });

  it("'A edição mudou em outra aba' refaz o formulário com o documento vivo e mostra a frase", async () => {
    await abrirANecton();
    await digitar("#evento-local", "Texto da aba velha");
    await avancar(1_000);
    await recusar(estado.salvar[0], "failed-precondition", "A edição mudou em outra aba");
    expect(estado.toasts.at(-1)).toMatchObject({ title: "A edição mudou em outra aba" });
    servidor(() => estado.viva.set(NECTON.id, { ...NECTON, edicao: 5, onde: { ...NECTON.onde, local: "Hotel Unique (outra aba)" } }));
    expect(campo("#evento-local").value).toBe("Hotel Unique (outra aba)");
    await avancar(2_000);
    expect(estado.salvar).toHaveLength(1);
    await digitar("#evento-telefone", "11 99999-0000");
    await avancar(1_000);
    expect(ultimoPatch()).toMatchObject({ expected_edicao: 5, patch: { onde: { local: "Hotel Unique (outra aba)", contato: { telefone: "11 99999-0000" } } } });
  });

  it("'A observação de Montagem passa de 300 caracteres' aparece sob o cronograma, sem o toast", async () => {
    await abrirANecton();
    await digitar('[aria-label="Observação da montagem"]', "x".repeat(301));
    await avancar(1_000);
    await recusar(estado.salvar[0], "invalid-argument", "A observação de Montagem passa de 300 caracteres");
    expect(textoDe("#evento-cronograma-problema")).toBe("A observação de Montagem passa de 300 caracteres");
    expect(estado.toasts).toEqual([]);
  });

  it.each(["apagar a data", "remover a etapa"])("%s da montagem com documento vinculado restaura a etapa e preserva seu ID na próxima gravação", async (acao) => {
    const comDocumento: EdicaoView = {
      ...NECTON,
      documentos: [
        { id: "dc_0000000000000001", caminho: "eventos/BTG/x/docs/dc_0000000000000001.pdf", nome: "montagem.pdf", tipo: "application/pdf", tamanho: 1000, origem: "dutelog", momento_id: "mo_00000003", registrado_por: null, registrado_em: null },
      ],
    };
    estado.viva.set(NECTON.id, comDocumento);
    await abrirANecton();
    if (acao === "remover a etapa") await clicar("Remover Montagem");
    else await digitar('[aria-label="Data da montagem"]', "");
    await avancar(1_000);
    expect((ultimoPatch().patch.cronograma as Array<{ tipo: string }>).some((momento) => momento.tipo === "montagem")).toBe(false);
    await recusar(estado.salvar[0], "failed-precondition", "Montagem já tem registro e não sai do cronograma");
    expect(textoDe("#evento-cronograma-problema")).toBe("Montagem já tem registro e não sai do cronograma");
    expect(estado.toasts).toEqual([]);
    expect(campo('[aria-label="Data da montagem"]').value).toBe("28/01/2027");
    await digitar("#evento-local", "Hotel Unique Jardins");
    await avancar(1_000);
    expect((ultimoPatch().patch.cronograma as Array<{ id?: string; tipo: string }>).find((momento) => momento.tipo === "montagem")).toMatchObject({ id: "mo_00000003", data: "2027-01-28" });
  });

  it("a entrega no local só com o dia grava: aos 1 000 ms o patch.cronograma leva a entrega com hora: null, 'Salvo HH:MM' aparece e nenhuma frase fica sob o cronograma", async () => {
    await abrirANecton();
    await digitar('[aria-label="Hora da entrega no local"]', "");
    await avancar(1_000);
    expect((ultimoPatch().patch.cronograma as Array<{ tipo: string }>).find((momento) => momento.tipo === "entrega_no_local")).toMatchObject({ id: "mo_00000002", data: "2027-01-28", hora: null });
    await responder(estado.salvar[0], salvo(NECTON, { edicao: 4 }));
    expect(textoDe("header")).toMatch(/Salvo \d{2}:\d{2}/);
    expect(container!.querySelector("#evento-cronograma-problema")).toBeNull();
  });
});

describe("as etapas escolhidas para a edição", () => {
  it("mantém a linha em edição durante a criação do rascunho e só a grava após a confirmação", async () => {
    estado.viva = new Map();
    await abrir("/portal/eventos/novo");
    await digitar("#evento-nome", "Encontro da equipe");
    await sair("#evento-nome");
    await escolherTipoDeEtapa("outro");
    await digitar(`[aria-label="${ROTULO_DO_OUTRO}"]`, "Boas-vindas");
    await digitar('[aria-label="Data do outro momento"]', "28012027");
    const nova = edicaoDeTeste({ id: NECTON.id, event_id: CAPA.id, event_name: "Encontro da equipe", edicao: 1, cronograma: [] });
    await responder(estado.salvar[0], { id: nova.id, edicao: 1, created: true, edition: nova });
    await avancar(1_001);
    expect(memoria.history.at(-1)).toBe(`/portal/eventos/edicao?id=${nova.id}`);
    expect(novaEtapa()).not.toBeNull();
    expect(campo(`[aria-label="${ROTULO_DO_OUTRO}"]`).value).toBe("Boas-vindas");
    expect(campo('[aria-label="Data do outro momento"]').value).toBe("28/01/2027");
    expect(estado.salvar).toHaveLength(1);
    await clicar("Adicionar ao cronograma");
    await avancar(1_001);
    expect(estado.salvar).toHaveLength(2);
    expect(ultimoPatch().patch.cronograma).toEqual([expect.objectContaining({ tipo: "outro", rotulo: "Boas-vindas", data: "2027-01-28" })]);
  });

  it.each(["Salvar rascunho", "Enviar para a Dutelog"])("%s inclui a linha já preenchida no cronograma", async (acao) => {
    await abrirANecton();
    await escolherTipoDeEtapa("outro");
    await digitar(`[aria-label="${ROTULO_DO_OUTRO}"]`, "Sessão de perguntas");
    await digitar('[aria-label="Data do outro momento"]', "29012027");
    await clicar(acao);
    expect(novaEtapa()).toBeNull();
    expect(ultimoPatch().patch.cronograma).toContainEqual(expect.objectContaining({ tipo: "outro", rotulo: "Sessão de perguntas", data: "2027-01-29" }));
    const personalizada = momento("outro", { data: "2027-01-29" }, { rotulo: "Sessão de perguntas" });
    await responder(estado.salvar[0], salvo(NECTON, { edicao: 4, cronograma: [...NECTON.cronograma, personalizada] }));
    expect(estado.enviar).toHaveLength(acao === "Enviar para a Dutelog" ? 1 : 0);
  });

  it.each(["Salvar rascunho", "Enviar para a Dutelog"])("%s aponta o campo da linha incompleta e mantém o conteúdo digitado", async (acao) => {
    await abrirANecton();
    await escolherTipoDeEtapa("outro");
    await digitar(`[aria-label="${ROTULO_DO_OUTRO}"]`, "Passagem de som");
    await clicar(acao);
    expect(novaEtapa()).not.toBeNull();
    expect(document.activeElement).toBe(campo('[aria-label="Data do outro momento"]'));
    expect(campo('[aria-label="Data do outro momento"]').getAttribute("aria-invalid")).toBe("true");
    expect(campo(`[aria-label="${ROTULO_DO_OUTRO}"]`).value).toBe("Passagem de som");
    expect(estado.salvar).toHaveLength(0);
    expect(estado.enviar).toHaveLength(0);
  });

  it("a nova etapa fica no cronograma e pode ser cancelada sem alterar o rascunho", async () => {
    await abrirANecton();
    await escolherTipoDeEtapa("outro");
    const secao = container!.querySelector('[aria-labelledby="secao-cronograma"]')!;
    expect(secao.contains(novaEtapa())).toBe(true);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await digitar(`[aria-label="${ROTULO_DO_OUTRO}"]`, "Sessão extra");
    await digitar('[aria-label="Data do outro momento"]', "27012027");
    await clicar("Cancelar");
    await avancar(1_001);
    expect(novaEtapa()).toBeNull();
    expect(secao.querySelectorAll("details")).toHaveLength(NECTON.cronograma.length);
    expect(estado.salvar).toHaveLength(0);
    expect(memoria.history.at(-1)).toBe(`/portal/eventos/edicao?id=${NECTON.id}`);
  });

  it("só acrescenta a etapa personalizada quando ela tem nome e data válida", async () => {
    await abrir("/portal/eventos/novo");
    await escolherTipoDeEtapa("outro");
    const confirmar = () => clicar("Adicionar ao cronograma");
    await digitar(`[aria-label="${ROTULO_DO_OUTRO}"]`, "Ensaio técnico");
    await digitar('[aria-label="Data do outro momento"]', "31022027");
    await confirmar();
    expect(novaEtapa()).not.toBeNull();
    await digitar(`[aria-label="${ROTULO_DO_OUTRO}"]`, "");
    await digitar('[aria-label="Data do outro momento"]', "28012027");
    await confirmar();
    expect(novaEtapa()).not.toBeNull();
    await digitar(`[aria-label="${ROTULO_DO_OUTRO}"]`, "Ensaio técnico");
    await confirmar();
    expect(novaEtapa()).toBeNull();
    expect(container!.querySelectorAll('[aria-labelledby="secao-cronograma"] details')).toHaveLength(1);
    expect(container!.querySelector("aside")?.textContent).toContain("Ensaio técnico");
  });

  it("salva a nova ordem por ID, retira só a etapa escolhida e reabre o mesmo cronograma", async () => {
    const montagem = NECTON.cronograma.find((linha) => linha.tipo === "montagem")!;
    const evento = NECTON.cronograma.find((linha) => linha.tipo === "evento")!;
    const oficina = momento("outro", { data: "2027-01-28", hora: "13:00" }, { rotulo: "Oficina", id: "mo_000000ab" });
    estado.viva.set(NECTON.id, { ...NECTON, cronograma: [montagem, evento, oficina] });
    await abrirANecton();
    await clicar("Mover Oficina para cima");
    await clicar("Remover Montagem");
    await avancar(1_000);
    const gravadas = ultimoPatch().patch.cronograma as { id: string }[];
    expect(gravadas.map((etapa) => etapa.id)).toEqual([oficina.id, evento.id]);
    const edicao = { ...NECTON, edicao: 4, cronograma: [oficina, evento] };
    await responder(estado.salvar[0], salvo(edicao));
    act(() => raiz?.unmount());
    container?.remove();
    estado.viva.set(NECTON.id, edicao);
    await abrirANecton();
    const etapas = [...container!.querySelectorAll('[aria-labelledby="secao-cronograma"] details > summary')];
    expect(etapas).toHaveLength(2);
    expect(etapas[0].textContent).toContain("Oficina");
    expect(etapas[1].textContent).toContain("Evento");
    expect(container!.querySelector('input[aria-label="Data da montagem"]')).toBeNull();
  });
});

describe("o envio", () => {
  it("Enviar sem a data do evento mostra 'Informe a data do evento' e não chama enviarEdicao; com tudo, grava o que espera, chama e volta à lista", async () => {
    await abrirANecton();
    await digitar('[aria-label="Data do evento"]', "");
    await clicar("Enviar para a Dutelog");
    expect(textoDe("#evento-cronograma-problema")).toBe("Informe a data do evento");
    expect(estado.enviar).toHaveLength(0);
    await digitar('[aria-label="Data do evento"]', "2027-01-29");
    expect(container!.querySelector("#evento-cronograma-problema")).toBeNull();
    await clicar("Enviar para a Dutelog");
    expect(estado.salvar).toHaveLength(1);
    await responder(estado.salvar[0], salvo(NECTON, { edicao: 4 }));
    expect(estado.enviar).toHaveLength(1);
    expect(estado.enviar[0].entrada).toMatchObject({ id: NECTON.id, expected_edicao: 4 });
    expect(typeof estado.enviar[0].entrada.idempotency_key).toBe("string");
    await responder(estado.enviar[0], { id: NECTON.id, status: "enviado", request_id: null, edition: { ...NECTON, status: "enviado", edicao: 5 } });
    expect(memoria.history.at(-1)).toBe("/portal/eventos");
    expect(estado.toasts.at(-1)).toMatchObject({ title: "Edição enviada à Dutelog" });
  });

  it("Enviar com a entrega no local só com o dia mostra 'Informe a data e a hora da entrega no local' sob o cronograma e não chama enviarEdicao, na edição com itens e na edição só com coleta", async () => {
    estado.viva.set(NECTON.id, { ...NECTON, cronograma: NECTON.cronograma.map((momento) => (momento.tipo === "entrega_no_local" ? { ...momento, previsto: { ...momento.previsto, hora: null } } : momento)) });
    await abrirANecton();
    await clicar("Enviar para a Dutelog");
    expect(textoDe("#evento-cronograma-problema")).toBe("Informe a data e a hora da entrega no local");
    expect(estado.enviar).toHaveLength(0);
    act(() => raiz?.unmount());
    container?.remove();

    estado.viva.set(NECTON.id, { ...(estado.viva.get(NECTON.id) as EdicaoView), itens: [] });
    await abrirANecton();
    await clicar("Enviar para a Dutelog");
    expect(textoDe("#evento-cronograma-problema")).toBe("Informe a data e a hora da entrega no local");
    expect(estado.enviar).toHaveLength(0);
  });

  it("com o GG acima do disponível, 'Falta saldo em 1 item: …' aparece sob 'O que vai · do estoque Dutelog'; Enviar põe a frase em itens e não chama enviarEdicao; o 'Saldo insuficiente para o SKU …' do servidor cai no mesmo campo", async () => {
    const gg = NECTON.itens[3].sku_code;
    estado.overview = overviewCom((sku, livre) => (sku === gg ? 60 : livre));
    await abrirANecton();
    const falta = "Falta saldo em 1 item: Polo Masculino Piquet Arpoador · GG (no evento 80, disponível 60)";
    expect(container!.textContent).toContain(falta);
    await clicar("Enviar para a Dutelog");
    expect(textoDe("#evento-itens-problema")).toBe(falta);
    expect(container!.textContent!.split(falta)).toHaveLength(2);
    expect(estado.enviar).toHaveLength(0);
    servidor(() => {
      estado.overview = overviewCom();
    });
    expect(container!.querySelector("#evento-itens-problema")).toBeNull();
    // O segundo toque logo depois do primeiro é o toque duplo, que o botão trava: a pessoa volta depois.
    await avancar(1_000);
    await clicar("Enviar para a Dutelog");
    expect(estado.enviar).toHaveLength(1);
    await recusar(estado.enviar[0], "failed-precondition", `Saldo insuficiente para o SKU ${gg}. Disponível: 60; solicitado: 80.`);
    expect(textoDe("#evento-itens-problema")).toBe(`Saldo insuficiente para o SKU ${gg}. Disponível: 60; solicitado: 80.`);
  });
});

describe("os achados da revisão final", () => {
  const FEIRA: EventoView = { ...CAPA, id: "cve_00000000000000c1", name: "Feira de Investimentos", description: null };
  const CONVENCAO: EventoView = { ...CAPA, id: "cve_00000000000000d1", name: "Convenção de vendas", description: "Vendas" };
  const select = () => campo("#evento-edicao-de") as unknown as HTMLSelectElement;

  async function escolherEdicaoDe(valor: string) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select(), valor);
      select().dispatchEvent(new Event("change", { bubbles: true }));
    });
  }

  it("'Edição de' fica travada enquanto a edição nasce; depois da falha, outro evento faz a criação com outra chave", async () => {
    estado.viva = new Map();
    estado.eventos = [FEIRA, CONVENCAO];
    await abrir("/portal/eventos/novo");
    await escolherEdicaoDe(FEIRA.id);
    await avancar(1_000);
    expect(estado.salvar).toHaveLength(1);
    expect(estado.salvar[0].entrada).toMatchObject({ event_id: FEIRA.id });
    expect(select().disabled).toBe(true);
    await recusar(estado.salvar[0], "unavailable", "Sem conexão.");
    expect(select().disabled).toBe(false);
    await escolherEdicaoDe(CONVENCAO.id);
    await avancar(1_000);
    expect(estado.salvar).toHaveLength(2);
    expect(estado.salvar[1].entrada).toMatchObject({ event_id: CONVENCAO.id });
    expect(estado.salvar[1].entrada.idempotency_key).not.toBe(estado.salvar[0].entrada.idempotency_key);
  });

  it("o id que o servidor dá ao outro momento volta à linha: a segunda gravação o leva", async () => {
    await abrirANecton();
    await adicionarEtapa("outro", "27012027", "Ensaio");
    await avancar(1_000);
    const primeiro = (ultimoPatch().patch.cronograma as Array<{ id?: string; tipo: string }>).find((momento) => momento.tipo === "outro");
    expect(primeiro).toMatchObject({ rotulo: "Ensaio" });
    expect(primeiro && "id" in primeiro).toBe(false);
    const ensaio = { id: "mo_000000aa", tipo: "outro" as const, rotulo: "Ensaio", previsto: { data: "2027-01-27", hora: null, ate: null, local: null, observacao: null }, feito: null };
    await responder(estado.salvar[0], salvo(NECTON, { edicao: 4, cronograma: [...NECTON.cronograma, ensaio] }));
    await digitar("#evento-observacoes", "Outra observação");
    await avancar(1_000);
    expect((ultimoPatch().patch.cronograma as Array<{ id?: string; tipo: string }>).find((momento) => momento.tipo === "outro")).toMatchObject({ id: "mo_000000aa" });
  });

  it("depois do nascimento, as linhas têm os ids: a Montagem com documento ligado volta da recusa", async () => {
    estado.viva = new Map();
    await abrir("/portal/eventos/novo");
    await digitar("#evento-nome", "Feira de Investimentos");
    await adicionarEtapa("montagem", "28012027");
    await sair("#evento-nome");
    const nascida = edicaoDeTeste({
      id: "ced_00000000000000c7",
      event_name: "Feira de Investimentos",
      edicao: 1,
      cronograma: [{ id: "mo_00000003", tipo: "montagem", rotulo: null, previsto: { data: "2027-01-28", hora: null, ate: null, local: null, observacao: null }, feito: null }],
    });
    await responder(estado.salvar.at(-1), { id: nascida.id, edicao: 1, created: true, edition: nascida });
    servidor(() =>
      estado.viva.set(nascida.id, {
        ...nascida,
        documentos: [
          { id: "dc_0000000000000001", caminho: "x", nome: "montagem.pdf", tipo: "application/pdf", tamanho: 1, origem: "dutelog", momento_id: "mo_00000003", registrado_por: null, registrado_em: null },
        ],
      }),
    );
    await digitar('[aria-label="Data da montagem"]', "");
    await avancar(1_000);
    await recusar(estado.salvar.at(-1), "failed-precondition", "Montagem já tem registro e não sai do cronograma");
    expect(campo('[aria-label="Data da montagem"]').value).toBe("28/01/2027");
  });

  it("sair do /novo enquanto a edição nasce não puxa de volta ao formulário: a lista fica", async () => {
    estado.viva = new Map();
    await abrir("/portal/eventos/novo");
    await digitar("#evento-nome", "Feira de Investimentos");
    await sair("#evento-nome");
    expect(estado.salvar).toHaveLength(1);
    await act(async () => memoria.navigate("/portal/eventos"));
    expect(container!.textContent).toContain("Lista dos eventos");
    const nascida = edicaoDeTeste({ id: "ced_00000000000000c8", event_name: "Feira de Investimentos", edicao: 1 });
    await responder(estado.salvar[0], { id: nascida.id, edicao: 1, created: true, edition: nascida });
    expect(memoria.history.at(-1)).toBe("/portal/eventos");
    expect(container!.textContent).toContain("Lista dos eventos");
  });

  it("a leitura que falha na abertura mostra a falha com 'Tentar de novo', não a espera sem fim; no novo, a dos eventos aparece no formulário", async () => {
    estado.falhaPrecos = true;
    await abrirANecton();
    expect(container!.textContent).toContain("Não foi possível carregar a edição.");
    await clicar("Tentar de novo");
    expect(estado.tentativas).toContain("precos");
    act(() => raiz?.unmount());
    container?.remove();

    estado.falhaPrecos = false;
    estado.falhaEventos = true;
    estado.viva = new Map();
    await abrir("/portal/eventos/novo");
    expect(container!.textContent).toContain("Não foi possível carregar os eventos.");
    expect(campo("#evento-nome")).toBeTruthy();
  });
});

describe("o nome e a descrição da capa", () => {
  it("mudar a Descrição depois do nascimento grava patch.evento só com a description, sem name; a mudança seguinte, no local, grava sem evento; com a capa renomeada noutra edição aberta do mesmo evento depois da adoção, a Descrição mudada grava ainda sem name, e a renomeação não se desfaz", async () => {
    await abrirANecton();
    await digitar("#evento-descricao", "Lounge e brindes");
    await avancar(1_000);
    expect(ultimoPatch().patch.evento).toEqual({ description: "Lounge e brindes" });
    await responder(estado.salvar[0], salvo(NECTON, { edicao: 4 }));
    await digitar("#evento-local", "Hotel Unique Jardins");
    await avancar(1_000);
    expect("evento" in ultimoPatch().patch).toBe(false);
    await responder(estado.salvar[1], salvo(NECTON, { edicao: 5 }));
    servidor(() => {
      estado.eventos = [{ ...CAPA, name: "B2B Necton 2027", description: "Lounge e brindes" }];
    });
    await digitar("#evento-descricao", "Lounge, balcão e brindes");
    await avancar(1_000);
    expect(ultimoPatch().patch.evento).toEqual({ description: "Lounge, balcão e brindes" });
  });
});
