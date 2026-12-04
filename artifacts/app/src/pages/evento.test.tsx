// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { ROTULO_DO_MOMENTO } from "@workspace/dominio";

import { rotuloDaFoto } from "@/lib/eventos/ficha";
import type { EdicaoView, PrecoView } from "@/lib/eventos/tipos";
import { violacoesDeAcessibilidade } from "@/test/acessibilidade";
import { botaoPeloRotulo, rotuloDoBotao } from "@/test/botoes";
import { pedidoDaEdicao } from "@/test/eventos-agenda";
import { DEMO_CERRADO_FECHADA, DEMO_CERRADO_NO_EVENTO, DEMO_CERRADO_PARA_RETORNO, DEMO_CERRADO_RETORNADA, PRECO, SO_COLETA_CONFIRMADA, cronogramaNoEvento } from "@/test/eventos-ficha";
import { textosForaDaLista } from "@/test/textos";

/**
 * Armazenagem › Eventos › a ficha da edição, pelo caminho de verdade
 * (eventos, parte 8): a página abre a edição da busca (`?id=`), lida ao vivo,
 * e cada ação manda a callable dela com a chave da tentativa e sem campo
 * vazio. A recusa do servidor fica no diálogo, que não fecha em andamento;
 * a foto que subiu e a callable que falhou repetem o mesmo arquivo e a mesma
 * chave. Dados sintéticos; as callables, o Storage e a leitura simulados.
 */

const estado = vi.hoisted(() => ({
  edicao: null as EdicaoView | null,
  busca: { atual: "" },
  papel: { atual: "admin" },
  toast: vi.fn(),
  registrar: vi.fn(),
  salvarEdicao: vi.fn(),
  salvarEquipe: vi.fn(),
  anexarFoto: vi.fn(),
  anexarDocumento: vi.fn(),
  retirarFoto: vi.fn(),
  receberRetorno: vi.fn(),
  fecharPreco: vi.fn(),
  fecharEdicao: vi.fn(),
  leuPreco: vi.fn(),
  devolucoes: [] as Array<Record<string, unknown>>,
  lerVinculos: vi.fn(),
  url: vi.fn(),
  historicoDoPreco: false,
  preco: null as PrecoView | null,
  compactar: vi.fn(),
  enviar: vi.fn(),
}));

vi.mock("wouter", async (original) => ({
  ...(await original<typeof import("wouter")>()),
  useSearch: () => estado.busca.atual,
}));
vi.mock("@/lib/auth", () => ({ useAppUser: () => ({ user: { uid: "u_1", fullName: "Guilherme Dantas", publicMetadata: { role: estado.papel.atual } }, isLoaded: true }) }));
vi.mock("@/lib/active-customer-context", () => ({
  useActiveCustomer: () => ({
    code: "BTG",
    isLoading: false,
    falhou: false,
    options: [
      { code: "BTG", name: "BTG Pactual" },
      { code: "DEMO-Banco Aurora", name: "DEMO-Banco Aurora" },
    ],
  }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: estado.toast }) }));
vi.mock("@/lib/firebase", () => ({ firestore: {}, firebaseApp: {}, firebaseAuth: null, firebaseStorage: {} }));
vi.mock("firebase/firestore", async (original) => ({
  ...(await original<object>()),
  collection: (_db: unknown, nome: string) => nome,
  where: (campo: string, operador: string, ids: string[]) => ({ campo, operador, ids }),
  query: (colecao: string, filtro: object) => ({ colecao, ...filtro }),
  getDocs: estado.lerVinculos,
}));
vi.mock("firebase/storage", () => ({
  ref: (_storage: unknown, caminho: string) => ({ fullPath: caminho }),
  getDownloadURL: estado.url,
}));
vi.mock("@/lib/foto-interna", () => ({ prepararFotoInterna: estado.compactar }));
vi.mock("@/lib/envio-de-fotos", () => ({ enviarComProgresso: estado.enviar }));
vi.mock("@/lib/wms/eventos", () => ({
  registrarMomento: estado.registrar,
  salvarEdicao: estado.salvarEdicao,
  salvarEquipe: estado.salvarEquipe,
  anexarFoto: estado.anexarFoto,
  anexarDocumento: estado.anexarDocumento,
  retirarFoto: estado.retirarFoto,
  receberRetorno: estado.receberRetorno,
  fecharPreco: estado.fecharPreco,
  fecharEdicao: estado.fecharEdicao,
}));
vi.mock("@/lib/operacao/leitura", async (original) => ({
  ...(await original<object>()),
  useDocumento: (chave: string | null, _referencia: unknown, mapear: (id: string, data: Record<string, unknown>) => unknown) => {
    if (chave?.startsWith("evento-preco:")) {
      estado.leuPreco(chave);
      const item = estado.preco ? mapear(chave.slice("evento-preco:".length), estado.preco) : null;
      return { item, erro: false, tentando: false, tentar: async () => undefined, falta: null, lidaEm: null };
    }
    const id = chave?.replace(/^evento:/, "") ?? "";
    const lida = chave && estado.edicao && estado.edicao.id === id ? mapear(id, { ...estado.edicao }) : chave ? null : undefined;
    return { item: lida, erro: false, tentando: false, tentar: async () => undefined, falta: null, lidaEm: null };
  },
  useLeitura: (chave: string | null, _consulta: unknown, mapear: (id: string, dados: Record<string, unknown>) => unknown) => ({
    itens: chave?.startsWith("evento-devolucoes:") ? estado.devolucoes.map((d) => mapear(String(d.id), d)) : estado.historicoDoPreco ? [{ id: "e-preco", type: "evento.preco_fechado", title: "Preço fechado", occurred_at: "2026-12-05T14:02:01.000Z", actor: { name: "Guilherme" } }] : [],
    erro: false, tentando: false, tentar: async () => undefined, falta: null, lidaEm: null,
  }),
}));

import PaginaEvento from "./evento";

const recusa = (mensagem: string, code = "failed-precondition") => Object.assign(new Error(mensagem), { code });

/** A promessa que o teste resolve: a gravação em andamento. */
function adiada<T = unknown>() {
  let resolver!: (valor: T) => void;
  const promessa = new Promise<T>((pronto) => {
    resolver = pronto;
  });
  return { promessa, resolver };
}

/** A DEMO-Banco Cerrado separada pela bancada, por entregar: nenhum momento feito. */
const DEMO_CERRADO_SEPARADA: EdicaoView = {
  ...DEMO_CERRADO_NO_EVENTO,
  status: "separado",
  edicao: 7,
  cronograma: cronogramaNoEvento().map((item) => ({ ...item, feito: null })),
  pedido: { ...DEMO_CERRADO_NO_EVENTO.pedido!, entregue_em: null, entregue_por: null, comprovante: null },
  fotos: [],
};

/** A DEMO-Banco Cerrado confirmada: o pedido por separar, nenhum momento feito. */
const DEMO_CERRADO_CONFIRMADA: EdicaoView = {
  ...DEMO_CERRADO_SEPARADA,
  status: "confirmado",
  edicao: 6,
  pedido: pedidoDaEdicao({ request_id: "creq_0000000000000007", request_number: "PED-0007", order_id: "ord_creq_0000000000000007", order_number: "PED-0007" }),
};

/** A confirmada com a Desmontagem lida sem a hora prevista. */
const SEM_HORA: EdicaoView = {
  ...DEMO_CERRADO_CONFIRMADA,
  cronograma: DEMO_CERRADO_CONFIRMADA.cronograma.map((item) => (item.tipo === "desmontagem" ? { ...item, previsto: { ...item.previsto, hora: null } } : item)),
};

/** A DEMO-Banco Cerrado no evento com três fotos: uma na Coleta no cliente e duas na Montagem. */
const fotoEm = (id: string, momentoId: string) => ({ ...DEMO_CERRADO_NO_EVENTO.fotos[0]!, id, caminho: `eventos/BTG/${DEMO_CERRADO_NO_EVENTO.id}/fotos/${id}.jpg`, momento_id: momentoId });
const COM_TRES_FOTOS: EdicaoView = {
  ...DEMO_CERRADO_NO_EVENTO,
  fotos: [fotoEm("ft_0000000000000001", "mo_00000001"), fotoEm("ft_0000000000000002", "mo_00000003"), fotoEm("ft_0000000000000003", "mo_00000003")],
};

let raiz: Root | null = null;
let container: HTMLDivElement;
let clienteDaLeitura: QueryClient | null = null;

/** A página, com o mesmo QueryClient: cada render monta elementos novos, e a página renderiza de novo. */
function arvore() {
  return (
    <QueryClientProvider client={clienteDaLeitura!}>
      <Router ssrPath="/eventos/edicao">
        <PaginaEvento />
      </Router>
    </QueryClientProvider>
  );
}

/** O relógio falso anda 1 s: as respostas simuladas chegam e o Radix liga o diálogo. */
async function esperar() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1_000);
  });
}

async function montar(edicao: EdicaoView) {
  estado.edicao = edicao;
  estado.busca.atual = `id=${edicao.id}`;
  clienteDaLeitura = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  raiz = createRoot(container);
  await act(async () => {
    raiz!.render(arvore());
  });
  await esperar();
}

/** A leitura ao vivo traz a edição gravada em outra aba: a página renderiza com ela. */
async function relerAoVivo(edicao: EdicaoView) {
  estado.edicao = edicao;
  await act(async () => {
    raiz!.render(arvore());
  });
  await esperar();
}

async function tocar(elemento: Element | null | undefined) {
  if (!elemento) throw new Error("Nada para tocar.");
  await act(async () => (elemento as HTMLElement).click());
  await esperar();
}

const dialogo = () => document.querySelector<HTMLElement>('[role="dialog"]');
const peloNome = (nome: string) => document.querySelector<HTMLElement>(`[aria-label="${nome}"]`);

/** O campo do diálogo pelo rótulo dele. */
function campo(rotulo: string): HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement {
  const label = [...dialogo()!.querySelectorAll("label")].find((item) => item.textContent === rotulo);
  const alvo = label ? document.getElementById(label.htmlFor) : null;
  if (!alvo) throw new Error(`Sem o campo ${rotulo}.`);
  return alvo as HTMLInputElement;
}

/** Escreve no campo controlado do React. */
async function escrever(rotulo: string, valor: string) {
  const alvo = campo(rotulo);
  const prototipo = alvo instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : alvo instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototipo, "value")!.set!.call(alvo, valor);
    alvo.dispatchEvent(new Event(alvo instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
}

/** O input escondido dentro do rótulo ("Adicionar fotos", "Anexar"), com os arquivos escolhidos. */
async function escolher(rotulo: string, arquivos: File[]) {
  const label = [...container.querySelectorAll("label")].find((item) => item.textContent?.trim() === rotulo);
  const input = label?.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error(`Sem o seletor ${rotulo}.`);
  Object.defineProperty(input, "files", { configurable: true, value: arquivos });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await esperar();
}

/** Escape no diálogo: em andamento, ele não fecha. */
async function escapar() {
  await act(async () => {
    dialogo()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  await esperar();
}

const semUndefined = (valor: unknown): boolean =>
  valor === undefined ? false : valor && typeof valor === "object" ? Object.values(valor).every(semUndefined) : true;

/** Os nomes das ações da tela: botões, links e os rótulos dos seletores de arquivo. */
function nomesDasAcoes(): string[] {
  const botoes = [...container.querySelectorAll("button, a")].map((item) => item.getAttribute("aria-label") ?? rotuloDoBotao(item));
  const seletores = [...container.querySelectorAll("label")].filter((item) => item.querySelector('input[type="file"]')).map((item) => item.textContent?.trim() ?? "");
  return [...botoes, ...seletores];
}

const SEM_ACAO = /^(Registrar|Registrar fim|Registrar momento|Adicionar fotos|Adicionar|Anexar|Editar)\b/;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse("2027-01-28T13:00:00Z"));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  estado.papel.atual = "admin";
  estado.preco = null;
  estado.historicoDoPreco = false;
  estado.devolucoes = [];
  estado.lerVinculos.mockReset();
  estado.url.mockReset().mockImplementation(async (alvo: { fullPath: string }) => `https://fotos.test/${alvo.fullPath}`);
  for (const simulada of [estado.fecharPreco, estado.fecharEdicao, estado.leuPreco]) simulada.mockReset();
  for (const simulada of [estado.toast, estado.registrar, estado.salvarEdicao, estado.salvarEquipe, estado.anexarFoto, estado.anexarDocumento, estado.retirarFoto, estado.receberRetorno, estado.compactar, estado.enviar]) simulada.mockReset();
  estado.compactar.mockImplementation(async (arquivo: File) => new File([arquivo], "foto.jpg", { type: "image/jpeg" }));
  estado.enviar.mockResolvedValue(undefined);
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(() => {
  act(() => raiz?.unmount());
  vi.useRealTimers();
  raiz = null;
  container.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("a ficha da edição pela página", () => {
  it("retira da seleção as devoluções já ligadas, inclusive quando somente a edição A guarda o vínculo", async () => {
    const base = { reference: "PED-0042", received_at: "2026-11-24T12:00:00Z", qty_total: 10 };
    estado.devolucoes = [
      { id: "no-cabecalho", ...base, event_edition_id: "ced_a" },
      { id: "somente-na-edicao", ...base }, { id: "disponivel", ...base },
    ];
    const resposta = adiada<{ docs: { data: () => object }[]; metadata: { fromCache: boolean } }>();
    estado.lerVinculos.mockReturnValueOnce(resposta.promessa);
    await montar({ ...DEMO_CERRADO_PARA_RETORNO, pedido: { ...DEMO_CERRADO_PARA_RETORNO.pedido!, adotado_em: base.received_at, order_number: "SOL-A1234567", request_number: "PED-0042" } });
    expect(estado.lerVinculos).not.toHaveBeenCalled();
    await tocar(container.querySelector('input[type="checkbox"]'));
    expect(estado.lerVinculos).toHaveBeenCalledWith({ colecao: "client_event_editions", campo: "retorno.return_id", operador: "in", ids: ["somente-na-edicao", "disponivel"] });
    const valores = () => [...container.querySelectorAll<HTMLOptionElement>("#retorno-devolucao option")].map((opcao) => opcao.value);
    expect(valores()).toEqual([""]);
    await act(async () => resposta.resolver({ docs: [{ data: () => ({ retorno: { return_id: "somente-na-edicao" } }) }], metadata: { fromCache: false } }));
    await esperar();
    expect(valores()).toEqual(["", "disponivel"]);
  });

  it("deixa as opções fora da seleção se a conferência falha e busca apenas o lote adicional ao carregar anteriores", async () => {
    const recebida = "2026-11-24T12:00:00Z";
    estado.devolucoes = Array.from({ length: 32 }, (_, i) => ({ id: `ret_${i}`, received_at: recebida, qty_total: 10 }));
    estado.lerVinculos.mockRejectedValueOnce(new Error("Indisponível")).mockResolvedValue({ docs: [], metadata: { fromCache: false } });
    await montar({ ...DEMO_CERRADO_PARA_RETORNO, pedido: { ...DEMO_CERRADO_PARA_RETORNO.pedido!, adotado_em: recebida } });
    await tocar(container.querySelector('input[type="checkbox"]'));
    expect(container.textContent).toContain("Não foi possível carregar as devoluções.");
    const opcoes = () => container.querySelectorAll("#retorno-devolucao option");
    expect(opcoes()).toHaveLength(1);
    await tocar(botaoPeloRotulo(container, "Tentar de novo"));
    expect(opcoes()).toHaveLength(31);
    await tocar(botaoPeloRotulo(container, "Carregar devoluções anteriores"));
    expect(estado.lerVinculos).toHaveBeenCalledTimes(3);
    expect(estado.lerVinculos.mock.lastCall?.[0].ids).toEqual(["ret_30", "ret_31"]);
    expect(opcoes()).toHaveLength(33);
  });

  it("abre a proposta no clique e leva a aba ao arquivo quando o Storage responde; a falha fecha a aba e avisa", async () => {
    estado.preco = PRECO;
    await montar(DEMO_CERRADO_NO_EVENTO);
    const aba = { opener: window, location: { href: "" }, close: vi.fn() };
    const abrir = vi.spyOn(window, "open").mockReturnValue(aba as unknown as Window);
    try {
      const resposta = adiada<string>();
      estado.url.mockReturnValueOnce(resposta.promessa);
      await tocar(botaoPeloRotulo(container, "proposta-demo-cerrado-2027.pdf"));
      expect(abrir).toHaveBeenCalledWith("", "_blank");
      expect(aba.opener).toBeNull();
      expect(aba.location.href).toBe("");
      expect(estado.url).toHaveBeenLastCalledWith({ fullPath: PRECO.documentos[0]!.caminho });
      await act(async () => resposta.resolver("https://documentos.test/proposta"));
      expect(aba.location.href).toBe("https://documentos.test/proposta");
      estado.url.mockRejectedValueOnce(new Error("Sem conexão"));
      await tocar(botaoPeloRotulo(container, "proposta-demo-cerrado-2027.pdf"));
      expect(aba.close).toHaveBeenCalledOnce();
      expect(estado.toast).toHaveBeenCalledWith({ title: "Não foi possível abrir o documento.", variant: "destructive" });
    } finally {
      abrir.mockRestore();
    }
  });

  it("Alterar mostra o preço gravado e repete o mesmo arquivo e a chave se a callable não confirmar", async () => {
    estado.preco = PRECO;
    const gravacao = adiada();
    estado.fecharPreco.mockRejectedValueOnce(recusa("Sem resposta.", "unavailable")).mockReturnValueOnce(gravacao.promessa);
    await montar(DEMO_CERRADO_RETORNADA);
    await tocar(botaoPeloRotulo(container, "Alterar"));
    expect(campo("Preço fechado").value.replace(/\s/g, " ")).toBe("R$ 9.800,00");
    expect(campo("Cobre").value).toBe("Frete, equipe e montagem");
    const proposta = new File(["proposta"], "segunda-proposta.pdf", { type: "application/pdf" });
    const seletor = campo("Proposta");
    Object.defineProperty(seletor, "files", { configurable: true, value: [proposta] });
    await act(async () => { seletor.dispatchEvent(new Event("change", { bubbles: true })); });
    await tocar(botaoPeloRotulo(dialogo()!, "Fechar preço"));
    const [primeira] = estado.fecharPreco.mock.calls[0]!;
    expect(primeira).toEqual({ edition_id: DEMO_CERRADO_RETORNADA.id, fechado_cents: 980000, fechado_observacao: "Frete, equipe e montagem",
      proposta: { nome: "segunda-proposta.pdf", arquivo: expect.stringMatching(/^dc_[0-9a-f]{16}\.pdf$/) }, idempotency_key: expect.any(String) });
    await tocar(botaoPeloRotulo(dialogo()!, "Tentar de novo"));
    expect(estado.fecharPreco.mock.calls[1]?.[0]).toEqual(primeira);
    expect(estado.enviar.mock.calls.map(([alvo]) => alvo.fullPath)).toEqual(Array(2).fill(`eventos/BTG/${DEMO_CERRADO_RETORNADA.id}/valores/${primeira.proposta.arquivo}`));
    expect(dialogo()?.textContent).toContain("Fechando preço…");
    await escapar();
    expect(dialogo()).not.toBeNull();
    await act(async () => gravacao.resolver({}));
    await esperar();
    expect(dialogo()).toBeNull();
    expect(estado.toast).toHaveBeenCalledWith({ title: "Preço fechado" });
  });

  it("a coordenação fecha mesmo com registros faltando; o resultado incerto repete a chave e o diálogo fica aberto durante o envio", async () => {
    estado.papel.atual = "interno";
    const gravacao = adiada();
    estado.fecharEdicao.mockRejectedValueOnce(recusa("Sem resposta.", "unavailable")).mockReturnValueOnce(gravacao.promessa);
    await montar(DEMO_CERRADO_RETORNADA);
    expect(estado.leuPreco).not.toHaveBeenCalled();
    await tocar(botaoPeloRotulo(container, "Fechar edição"));
    expect(dialogo()?.textContent).toContain("Faltam desmontagem, entrega de volta e as fotos do retorno");
    await tocar(botaoPeloRotulo(dialogo()!, "Fechar edição"));
    await tocar(botaoPeloRotulo(dialogo()!, "Tentar de novo"));
    const [primeira] = estado.fecharEdicao.mock.calls[0]!;
    expect(primeira).toEqual({ edition_id: DEMO_CERRADO_RETORNADA.id, idempotency_key: expect.any(String) });
    expect(estado.fecharEdicao.mock.calls[1]?.[0]).toEqual(primeira);
    expect(dialogo()?.textContent).toContain("Fechando…");
    await escapar();
    expect(dialogo()).not.toBeNull();
    await act(async () => gravacao.resolver({}));
    await esperar();
    expect(dialogo()).toBeNull();
    expect(estado.toast).toHaveBeenCalledWith({ title: "Edição fechada" });
  });

  it("o WMS não assina os valores nem recebe o preço ou a proposta na ficha", async () => {
    estado.papel.atual = "wms";
    estado.historicoDoPreco = true;
    estado.preco = PRECO;
    await montar(DEMO_CERRADO_RETORNADA);
    expect(estado.leuPreco).not.toHaveBeenCalled();
    expect(container.textContent).not.toMatch(/R\$|proposta|preço fechado|Fechar edição/i);
  });

  it("abre a edição da busca (?id=) e 'Registrar' em Montagem manda registrarMomento com edition_id, momento_id, inicio, observacao e a chave, sem campo undefined; o diálogo não fecha em andamento e fecha no sucesso", async () => {
    const gravacao = adiada();
    estado.registrar.mockReturnValue(gravacao.promessa);
    await montar(SO_COLETA_CONFIRMADA);
    expect(container.textContent).toContain("Encontro de clientes");
    await tocar(peloNome("Registrar Montagem"));
    expect(dialogo()?.textContent).toContain("Montagem");
    await escrever("Início", "2027-01-28T07:10");
    await escrever("Observação", "Doca B");
    await tocar(botaoPeloRotulo(dialogo()!, "Salvar"));
    expect(estado.registrar).toHaveBeenCalledTimes(1);
    const [entrada] = estado.registrar.mock.calls[0]!;
    expect(entrada).toEqual({
      edition_id: SO_COLETA_CONFIRMADA.id,
      momento_id: "mo_000000b2",
      inicio: "2027-01-28T07:10:00-03:00",
      observacao: "Doca B",
      idempotency_key: expect.any(String),
    });
    expect(semUndefined(entrada)).toBe(true);
    // Em andamento, o Escape não fecha.
    await escapar();
    expect(dialogo()).not.toBeNull();
    await act(async () => gravacao.resolver({ id: SO_COLETA_CONFIRMADA.id }));
    await esperar();
    expect(dialogo()).toBeNull();
    expect(estado.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Salvo." }));
  });

  it("Entrega no local com o pedido separado e sem entregue_em: Quem levou, Placa e Quem recebeu; sem a placa não manda; manda entrega e não manda inicio", async () => {
    estado.registrar.mockResolvedValue({ id: DEMO_CERRADO_SEPARADA.id });
    await montar(DEMO_CERRADO_SEPARADA);
    await tocar(peloNome("Registrar Entrega no local"));
    expect(() => campo("Início")).toThrow();
    await escrever("Quem levou", "Rafael");
    await tocar(botaoPeloRotulo(dialogo()!, "Salvar"));
    expect(estado.registrar).not.toHaveBeenCalled();
    expect(dialogo()?.querySelector('[role="alert"]')?.textContent).toBe("Informe quem levou e a placa.");
    await escrever("Placa", "DUT-0001");
    await escrever("Quem recebeu", "Ana");
    await tocar(botaoPeloRotulo(dialogo()!, "Salvar"));
    expect(estado.registrar).toHaveBeenCalledTimes(1);
    const [entrada] = estado.registrar.mock.calls[0]!;
    expect(entrada).toEqual({
      edition_id: DEMO_CERRADO_SEPARADA.id,
      momento_id: "mo_00000002",
      entrega: { quem_levou: "Rafael", placa: "DUT-0001", quem_recebeu: "Ana" },
      idempotency_key: expect.any(String),
    });
    expect(semUndefined(entrada)).toBe(true);
    expect(dialogo()).toBeNull();
  });

  it("'Registrar fim' manda fim; 'Editar' do feito manda corrigir e expected_edicao; a recusa 'A edição mudou em outra aba' aparece no diálogo", async () => {
    estado.registrar.mockResolvedValueOnce({ id: DEMO_CERRADO_NO_EVENTO.id }).mockRejectedValueOnce(recusa("A edição mudou em outra aba"));
    await montar(DEMO_CERRADO_NO_EVENTO);
    await tocar(peloNome("Registrar fim de Evento"));
    await escrever("Fim", "2027-01-29T19:30");
    await tocar(botaoPeloRotulo(dialogo()!, "Salvar"));
    expect(estado.registrar.mock.calls[0]![0]).toEqual({ edition_id: DEMO_CERRADO_NO_EVENTO.id, momento_id: "mo_00000004", fim: "2027-01-29T19:30:00-03:00", idempotency_key: expect.any(String) });
    expect(dialogo()).toBeNull();

    await tocar(peloNome("Editar Montagem"));
    // A correção abre com o que está gravado, na hora de São Paulo.
    expect((campo("Início") as HTMLInputElement).value).toBe("2027-01-28T10:05");
    expect((campo("Fim") as HTMLInputElement).value).toBe("2027-01-28T18:40");
    await escrever("Início", "2027-01-28T10:00");
    await tocar(botaoPeloRotulo(dialogo()!, "Salvar"));
    const correcao = estado.registrar.mock.calls[1]![0];
    expect(correcao).toEqual({
      edition_id: DEMO_CERRADO_NO_EVENTO.id,
      momento_id: "mo_00000003",
      inicio: "2027-01-28T10:00:00-03:00",
      fim: "2027-01-28T18:40:00-03:00",
      observacao: "",
      corrigir: true,
      expected_edicao: 9,
      idempotency_key: expect.any(String),
    });
    expect(semUndefined(correcao)).toBe(true);
    expect(dialogo()?.querySelector('[role="alert"]')?.textContent).toBe("A edição mudou em outra aba");
    expect(botaoPeloRotulo(dialogo()!, "Salvar")).toBeTruthy();
  });

  it("'Adicionar fotos' pede o momento, compacta, sobe em eventos/<code>/<edition>/fotos/ft_<16 hex>.jpg e chama anexarFoto com edition_id, arquivo (o ft_<16 hex>.jpg), momento_id e a chave; a callable que falha deixa 'Tentar de novo' com o mesmo arquivo e a mesma chave", async () => {
    estado.anexarFoto.mockRejectedValueOnce(recusa("Sem conexão.", "unavailable")).mockResolvedValueOnce({ id: DEMO_CERRADO_NO_EVENTO.id });
    await montar(DEMO_CERRADO_NO_EVENTO);
    await escolher("Adicionar fotos", [new File(["x"], "IMG_0001.jpg", { type: "image/jpeg" })]);
    expect(dialogo()?.textContent).toContain("Adicionar fotos");
    expect(estado.compactar).not.toHaveBeenCalled();
    await escrever("Momento", "mo_00000003");
    await tocar(botaoPeloRotulo(dialogo()!, "Enviar"));
    expect(dialogo()).toBeNull();
    expect(estado.compactar).toHaveBeenCalledTimes(1);
    expect(estado.enviar).toHaveBeenCalledTimes(1);
    const caminho = estado.enviar.mock.calls[0]![0].fullPath as string;
    expect(caminho).toMatch(/^eventos\/BTG\/ced_0123456789abcdef\/fotos\/ft_[a-f0-9]{16}\.jpg$/);
    const arquivo = caminho.split("/").at(-1);
    expect(estado.anexarFoto).toHaveBeenCalledTimes(1);
    const [primeira] = estado.anexarFoto.mock.calls[0]!;
    expect(primeira).toEqual({ edition_id: DEMO_CERRADO_NO_EVENTO.id, arquivo, momento_id: "mo_00000003", idempotency_key: expect.any(String) });
    expect(semUndefined(primeira)).toBe(true);

    // A foto já subiu: a nova tentativa chama só a callable, com o mesmo arquivo e a mesma chave.
    await tocar(botaoPeloRotulo(container, "Tentar de novo"));
    expect(estado.enviar).toHaveBeenCalledTimes(1);
    expect(estado.anexarFoto).toHaveBeenCalledTimes(2);
    expect(estado.anexarFoto.mock.calls[1]![0]).toEqual(primeira);
    expect(estado.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Foto anexada." }));
  });

  it("a nova tentativa da foto que já subiu e cujo envio falhou depois do bucket: storage/unauthorized conta como subida, com o mesmo arquivo", async () => {
    estado.enviar.mockRejectedValueOnce(recusa("Sem conexão.", "storage/retry-limit-exceeded")).mockRejectedValueOnce(recusa("Sem permissão.", "storage/unauthorized"));
    estado.anexarFoto.mockResolvedValue({ id: DEMO_CERRADO_NO_EVENTO.id });
    await montar(DEMO_CERRADO_NO_EVENTO);
    await escolher("Adicionar fotos", [new File(["x"], "IMG_0002.jpg", { type: "image/jpeg" })]);
    await tocar(botaoPeloRotulo(dialogo()!, "Enviar"));
    expect(estado.anexarFoto).not.toHaveBeenCalled();
    await tocar(botaoPeloRotulo(container, "Tentar de novo"));
    expect(estado.enviar).toHaveBeenCalledTimes(2);
    expect(estado.enviar.mock.calls[1]![0].fullPath).toBe(estado.enviar.mock.calls[0]![0].fullPath);
    expect(estado.anexarFoto).toHaveBeenCalledTimes(1);
    expect(estado.anexarFoto.mock.calls[0]![0].arquivo).toBe(estado.enviar.mock.calls[0]![0].fullPath.split("/").at(-1));
  });

  it("'Anexar' sobe o .xlsx em eventos/<code>/<edition>/docs/dc_<16 hex>.xlsx e chama anexarDocumento com edition_id, arquivo e nome, sem tipo, tamanho nem momento; o .exe recusa antes de subir com 'Use PDF, imagem ou planilha (.xlsx).'", async () => {
    estado.anexarDocumento.mockResolvedValue({ id: DEMO_CERRADO_NO_EVENTO.id });
    await montar(DEMO_CERRADO_NO_EVENTO);
    await escolher("Anexar", [new File(["x"], "programa.exe", { type: "application/x-msdownload" })]);
    expect(estado.enviar).not.toHaveBeenCalled();
    expect(estado.anexarDocumento).not.toHaveBeenCalled();
    expect(estado.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Documento não anexado", description: "Use PDF, imagem ou planilha (.xlsx).", variant: "destructive" }));

    // O .xlsx sem tipo no navegador: o tipo vem da extensão.
    await escolher("Anexar", [new File(["x"], " Lista de produtos.xlsx ", { type: "" })]);
    expect(estado.enviar).toHaveBeenCalledTimes(1);
    const caminho = estado.enviar.mock.calls[0]![0].fullPath as string;
    expect(caminho).toMatch(/^eventos\/BTG\/ced_0123456789abcdef\/docs\/dc_[a-f0-9]{16}\.xlsx$/);
    expect(estado.enviar.mock.calls[0]![2]).toEqual({ contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const [entrada] = estado.anexarDocumento.mock.calls[0]!;
    expect(entrada).toEqual({ edition_id: DEMO_CERRADO_NO_EVENTO.id, arquivo: caminho.split("/").at(-1), nome: "Lista de produtos.xlsx", idempotency_key: expect.any(String) });
    expect(semUndefined(entrada)).toBe(true);
    expect(estado.toast).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Documento anexado." }));
  });

  it("recusa o documento que ultrapassa 10 MiB após remover os metadados", async () => {
    await montar(DEMO_CERRADO_NO_EVENTO);
    estado.compactar.mockResolvedValueOnce(new File([new Uint8Array(10 * 1024 * 1024 + 1)], "teste.png", { type: "image/png" }));
    await escolher("Anexar", [new File(["foto de teste"], "teste.png", { type: "image/png" })]);
    expect(estado.enviar).not.toHaveBeenCalled();
    expect(estado.anexarDocumento).not.toHaveBeenCalled();
    expect(estado.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Documento não anexado", description: "O documento passa de 10 MB." }));
    expect(botaoPeloRotulo(container, "Tentar de novo")).toBeUndefined();
  });

  it("'Editar' de 'Onde' manda salvarEdicao com id, expected_edicao, customer_code e patch.onde (local, endereço, contato e telefone), sem campo undefined", async () => {
    estado.salvarEdicao.mockResolvedValue({ id: SO_COLETA_CONFIRMADA.id });
    await montar(SO_COLETA_CONFIRMADA);
    await tocar(peloNome("Editar onde"));
    expect((campo("Local") as HTMLInputElement).value).toBe("Casa Fasano");
    await escrever("Endereço", "Rua Vittorio Fasano, 88 · portão 2");
    await escrever("Telefone", "");
    await tocar(botaoPeloRotulo(dialogo()!, "Salvar"));
    const [entrada] = estado.salvarEdicao.mock.calls[0]!;
    expect(entrada).toEqual({
      id: SO_COLETA_CONFIRMADA.id,
      expected_edicao: 5,
      customer_code: "DEMO-Banco Aurora",
      patch: { onde: { local: "Casa Fasano", endereco: "Rua Vittorio Fasano, 88 · portão 2", contato: { nome: "Marina" } } },
    });
    expect(semUndefined(entrada)).toBe(true);
    expect(dialogo()).toBeNull();
  });

  it("'Editar' do 'Separar até' manda salvarEdicao com expected_edicao e patch.separar_ate; o do previsto manda patch.cronograma com o id de cada momento e só o previsto da linha mudado", async () => {
    estado.salvarEdicao.mockResolvedValue({ id: DEMO_CERRADO_CONFIRMADA.id });
    await montar(DEMO_CERRADO_CONFIRMADA);
    await tocar(peloNome("Editar o Separar até"));
    await escrever("Separar até", "2027-01-25");
    await tocar(botaoPeloRotulo(dialogo()!, "Salvar"));
    expect(estado.salvarEdicao.mock.calls[0]![0]).toEqual({ id: DEMO_CERRADO_CONFIRMADA.id, expected_edicao: 6, customer_code: DEMO_CERRADO_CONFIRMADA.customer_code, patch: { separar_ate: "2027-01-25" } });

    await tocar(peloNome("Editar o previsto de Montagem"));
    await escrever("Até", "20:00");
    await tocar(botaoPeloRotulo(dialogo()!, "Salvar"));
    const entrada = estado.salvarEdicao.mock.calls[1]![0];
    expect(semUndefined(entrada)).toBe(true);
    expect(Object.keys(entrada.patch)).toEqual(["cronograma"]);
    const cronograma = entrada.patch.cronograma as Array<Record<string, unknown>>;
    expect(cronograma.map((item) => item.id)).toEqual(DEMO_CERRADO_CONFIRMADA.cronograma.map((item) => item.id));
    for (const [indice, lido] of DEMO_CERRADO_CONFIRMADA.cronograma.entries()) {
      const esperado = { data: lido.previsto.data, hora: lido.previsto.hora, ate: lido.previsto.ate, local: lido.previsto.local, observacao: lido.previsto.observacao };
      expect(cronograma[indice]).toEqual({ id: lido.id, tipo: lido.tipo, ...esperado, ...(lido.tipo === "montagem" ? { ate: "20:00" } : {}) });
    }
  });

  it("o previsto sem hora, na edição confirmada com a Desmontagem lida com previsto.hora null: o 'Editar' dela abre com a Hora vazia; a Hora apagada em Montagem manda patch.cronograma com hora null nela e na Desmontagem, sem '' nem undefined; em Entrega no local a Hora apagada também manda hora null, e a recusa do servidor aparece no diálogo, que não fecha", async () => {
    estado.salvarEdicao.mockResolvedValueOnce({ id: SEM_HORA.id }).mockRejectedValueOnce(recusa("Informe a data e a hora da entrega no local"));
    await montar(SEM_HORA);
    await tocar(peloNome("Editar o previsto de Desmontagem e coleta"));
    expect((campo("Hora") as HTMLInputElement).value).toBe("");
    await tocar(botaoPeloRotulo(dialogo()!, "Voltar"));
    expect(dialogo()).toBeNull();

    await tocar(peloNome("Editar o previsto de Montagem"));
    await escrever("Hora", "");
    await tocar(botaoPeloRotulo(dialogo()!, "Salvar"));
    const montagem = estado.salvarEdicao.mock.calls[0]![0];
    expect(semUndefined(montagem)).toBe(true);
    const horas = Object.fromEntries((montagem.patch.cronograma as Array<{ tipo: string; hora: unknown }>).map((item) => [item.tipo, item.hora]));
    expect(horas.montagem).toBeNull();
    expect(horas.desmontagem).toBeNull();
    expect(Object.values(horas)).not.toContain("");
    expect(dialogo()).toBeNull();

    const avisos = estado.toast.mock.calls.length;
    await tocar(peloNome("Editar o previsto de Entrega no local"));
    await escrever("Hora", "");
    await tocar(botaoPeloRotulo(dialogo()!, "Salvar"));
    const entrega = estado.salvarEdicao.mock.calls[1]![0];
    expect((entrega.patch.cronograma as Array<{ tipo: string; hora: unknown }>).find((item) => item.tipo === "entrega_no_local")?.hora).toBeNull();
    expect(dialogo()?.querySelector('[role="alert"]')?.textContent).toBe("Informe a data e a hora da entrega no local");
    expect(estado.toast).toHaveBeenCalledTimes(avisos);
  });

  it("'Editar' da equipe manda salvarEquipe com expected_edicao e os quatro campos, null no vazio", async () => {
    estado.salvarEquipe.mockResolvedValue({ id: DEMO_CERRADO_NO_EVENTO.id, edicao: 10 });
    await montar(DEMO_CERRADO_NO_EVENTO);
    await tocar(peloNome("Editar a equipe"));
    expect((campo("Estoquistas") as HTMLInputElement).value).toBe("Rafael, Marcos");
    await escrever("Do cliente", "");
    await escrever("Observações da Dutelog", "Levar a escada");
    await tocar(botaoPeloRotulo(dialogo()!, "Salvar"));
    const [entrada] = estado.salvarEquipe.mock.calls[0]!;
    expect(entrada).toEqual({
      edition_id: DEMO_CERRADO_NO_EVENTO.id,
      expected_edicao: 9,
      equipe: { estoquistas: "Rafael, Marcos", do_cliente: null, veiculo: "Fiorino · ABC-1D23", contato_no_local: "Cristiane" },
      observacoes_dutelog: "Levar a escada",
    });
    expect(semUndefined(entrada)).toBe(true);
  });

  it("a equipe aberta na edição 9 salva com expected_edicao 9 mesmo depois de a leitura ao vivo trazer a 10 com outra equipe; a recusa do servidor fica no diálogo", async () => {
    estado.salvarEquipe.mockRejectedValue(recusa("A edição mudou em outra aba"));
    await montar(DEMO_CERRADO_NO_EVENTO);
    await tocar(peloNome("Editar a equipe"));
    await escrever("Veículo", "Van · XYZ-9A87");
    await relerAoVivo({ ...DEMO_CERRADO_NO_EVENTO, edicao: 10, equipe: { ...DEMO_CERRADO_NO_EVENTO.equipe, estoquistas: "Bruno" } });
    expect((campo("Estoquistas") as HTMLInputElement).value).toBe("Rafael, Marcos");
    await tocar(botaoPeloRotulo(dialogo()!, "Salvar"));
    expect(estado.salvarEquipe).toHaveBeenCalledTimes(1);
    expect(estado.salvarEquipe.mock.calls[0]![0]).toMatchObject({ edition_id: DEMO_CERRADO_NO_EVENTO.id, expected_edicao: 9 });
    expect(dialogo()?.querySelector('[role="alert"]')?.textContent).toBe("A edição mudou em outra aba");
  });

  it("o Onde, o Separar até e o previsto salvam com a versão de quando o diálogo abriu, mesmo depois de a leitura ao vivo trazer a seguinte", async () => {
    estado.salvarEdicao.mockRejectedValue(recusa("A edição mudou em outra aba"));
    const casos: Array<[EdicaoView, string]> = [
      [SO_COLETA_CONFIRMADA, "Editar onde"],
      [SO_COLETA_CONFIRMADA, "Editar o previsto de Montagem"],
      [DEMO_CERRADO_CONFIRMADA, "Editar o Separar até"],
    ];
    for (const [indice, [lida, nome]] of casos.entries()) {
      await montar(lida);
      await tocar(peloNome(nome));
      await relerAoVivo({ ...lida, edicao: lida.edicao + 1 });
      await tocar(botaoPeloRotulo(dialogo()!, "Salvar"));
      expect(estado.salvarEdicao.mock.calls[indice]![0].expected_edicao).toBe(lida.edicao);
      expect(dialogo()?.querySelector('[role="alert"]')?.textContent).toBe("A edição mudou em outra aba");
      act(() => raiz?.unmount());
    }
  });

  it("a correção aberta na edição 9 manda expected_edicao 9 depois de a leitura ao vivo trazer a 10; depois do resultado incerto, 'Tentar de novo' repete a mesma chave e a mesma versão; a recusa fica no diálogo", async () => {
    estado.registrar.mockRejectedValueOnce(recusa("Sem conexão.", "unavailable")).mockRejectedValueOnce(recusa("A edição mudou em outra aba"));
    await montar(DEMO_CERRADO_NO_EVENTO);
    await tocar(peloNome("Editar Montagem"));
    await escrever("Observação", "Doca B");
    await relerAoVivo({ ...DEMO_CERRADO_NO_EVENTO, edicao: 10 });
    await tocar(botaoPeloRotulo(dialogo()!, "Salvar"));
    const primeira = estado.registrar.mock.calls[0]![0];
    expect(primeira).toMatchObject({ corrigir: true, observacao: "Doca B", expected_edicao: 9 });
    // A primeira pode ter valido: a leitura ao vivo vai a 11, e a repetição leva a mesma chave e a versão 9.
    await relerAoVivo({ ...DEMO_CERRADO_NO_EVENTO, edicao: 11 });
    await tocar(botaoPeloRotulo(dialogo()!, "Tentar de novo"));
    expect(estado.registrar).toHaveBeenCalledTimes(2);
    expect(estado.registrar.mock.calls[1]![0]).toEqual(primeira);
    expect(dialogo()?.querySelector('[role="alert"]')?.textContent).toBe("A edição mudou em outra aba");
  });

  it("o 'Fim' só aparece no momento com fim previsto (ou no outro): Registrar Desmontagem e Editar Coleta no cliente, sem o 'Até', não têm Fim; Editar Montagem e Registrar fim de Evento têm", async () => {
    await montar(DEMO_CERRADO_NO_EVENTO);
    await tocar(peloNome("Registrar Desmontagem e coleta"));
    expect((campo("Início") as HTMLInputElement).value).toBe("");
    expect(() => campo("Fim")).toThrow();
    await tocar(botaoPeloRotulo(dialogo()!, "Voltar"));
    await tocar(peloNome("Editar Coleta no cliente"));
    expect(campo("Início")).toBeTruthy();
    expect(() => campo("Fim")).toThrow();
    await tocar(botaoPeloRotulo(dialogo()!, "Voltar"));
    await tocar(peloNome("Editar Montagem"));
    expect(campo("Fim")).toBeTruthy();
    await tocar(botaoPeloRotulo(dialogo()!, "Voltar"));
    await tocar(peloNome("Registrar fim de Evento"));
    expect(campo("Fim")).toBeTruthy();
  });

  it("o suporte não vê Registrar, Adicionar fotos, Anexar nem Editar; a fechada não tem ação", async () => {
    estado.papel.atual = "suporte";
    await montar(DEMO_CERRADO_NO_EVENTO);
    expect(container.textContent).toContain("B2B Conference DEMO-Banco Cerrado");
    expect(nomesDasAcoes().filter((nome) => SEM_ACAO.test(nome))).toEqual([]);
    act(() => raiz?.unmount());

    estado.papel.atual = "admin";
    await montar(DEMO_CERRADO_FECHADA);
    expect(nomesDasAcoes().filter((nome) => SEM_ACAO.test(nome))).toEqual([]);
  });

  it("o admin retira a foto: 'Retirar foto 2 de Montagem' abre a confirmação 'Retirar a foto 2 de Montagem?'; 'Retirar foto' chama retirarFoto com edition_id, foto_id e a chave, sem campo undefined; a confirmação não fecha em andamento e fecha no sucesso, com o toast 'Foto retirada'", async () => {
    const gravacao = adiada();
    estado.retirarFoto.mockReturnValue(gravacao.promessa);
    await montar(COM_TRES_FOTOS);
    await tocar(peloNome("Retirar foto 2 de Montagem"));
    const confirmacao = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
    expect(confirmacao()?.textContent).toContain("Retirar a foto 2 de Montagem?");
    await tocar(botaoPeloRotulo(confirmacao()!, "Retirar foto"));
    expect(estado.retirarFoto).toHaveBeenCalledTimes(1);
    const [entrada] = estado.retirarFoto.mock.calls[0]!;
    expect(entrada).toEqual({ edition_id: COM_TRES_FOTOS.id, foto_id: "ft_0000000000000003", idempotency_key: expect.any(String) });
    expect(Object.keys(entrada)).toHaveLength(3);
    expect(semUndefined(entrada)).toBe(true);
    await act(async () => {
      confirmacao()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await esperar();
    expect(confirmacao()).not.toBeNull();
    await act(async () => gravacao.resolver({ id: COM_TRES_FOTOS.id, edicao: 9, fotos: 2 }));
    await esperar();
    expect(confirmacao()).toBeNull();
    expect(estado.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Foto retirada" }));
  });

  it("a recusa do servidor (not-found, 'Foto não encontrada.') deixa a confirmação aberta, e o toast diz 'Foto não retirada' com a frase na descrição", async () => {
    estado.retirarFoto.mockRejectedValue(recusa("Foto não encontrada.", "not-found"));
    await montar(COM_TRES_FOTOS);
    await tocar(peloNome("Retirar foto 1 de Coleta no cliente"));
    const confirmacao = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
    await tocar(botaoPeloRotulo(confirmacao()!, "Retirar foto"));
    expect(confirmacao()).not.toBeNull();
    expect(estado.toast).toHaveBeenCalledWith({ title: "Foto não retirada", variant: "destructive", description: "Foto não encontrada." });
  });

  it("as miniaturas mostram as fotos mais recentes primeiro: pela hora do registro, e na mesma hora a gravada por último", async () => {
    const retirar = () => [...container.querySelectorAll('button[aria-label^="Retirar foto "]')].map((botao) => botao.getAttribute("aria-label"));
    await montar(COM_TRES_FOTOS);
    expect(retirar()).toEqual(["Retirar foto 2 de Montagem", "Retirar foto 1 de Montagem", "Retirar foto 1 de Coleta no cliente"]);
    act(() => raiz?.unmount());
    const emHoras: EdicaoView = {
      ...COM_TRES_FOTOS,
      fotos: COM_TRES_FOTOS.fotos.map((foto, indice) => ({ ...foto, registrado_em: ["2027-01-28T22:00:00.000Z", "2027-01-28T20:00:00.000Z", "2027-01-28T21:00:00.000Z"][indice]! })),
    };
    await montar(emHoras);
    expect(retirar()).toEqual(["Retirar foto 1 de Coleta no cliente", "Retirar foto 2 de Montagem", "Retirar foto 1 de Montagem"]);
  });

  it("o wms não vê o botão de retirar a foto", async () => {
    estado.papel.atual = "wms";
    await montar(COM_TRES_FOTOS);
    expect(nomesDasAcoes().filter((nome) => nome.startsWith("Retirar foto"))).toEqual([]);
    expect(nomesDasAcoes()).toContain("Adicionar fotos");
  });

  it("com as onze fotos da DEMO-Banco Cerrado, 'Ver as 11 fotos' deixa as onze com o botão de retirar", async () => {
    await montar(DEMO_CERRADO_NO_EVENTO);
    await tocar(botaoPeloRotulo(container, "Ver as 11 fotos"));
    const nomes = new Set(nomesDasAcoes().filter((nome) => nome.startsWith("Retirar foto")));
    expect([...nomes].sort()).toEqual(DEMO_CERRADO_NO_EVENTO.fotos.map((foto) => `Retirar ${rotuloDaFoto(DEMO_CERRADO_NO_EVENTO, foto.id)}`).sort());
    expect(nomes.size).toBe(11);
  });

  it("os diálogos só têm rótulos, campos e ações, e passam no axe", async () => {
    const PERMITIDOS: ReadonlyArray<string | RegExp> = [
      "Registrar",
      "Registrar fim",
      "Corrigir",
      "Registrar a entrega",
      "Editar o previsto",
      "Separar até",
      "Onde",
      "Equipe e veículo",
      "Adicionar fotos",
      "1 foto",
      "Momento",
      ...Object.values(ROTULO_DO_MOMENTO),
      ...["Quem levou", "Placa", "Quem recebeu", "Início", "Fim", "Observação", "Data", "Hora", "Até", "Local", "Endereço", "Contato", "Telefone"],
      ...["Estoquistas", "Do cliente", "Veículo", "Contato no local", "Observações da Dutelog"],
      "Voltar",
      "Salvar",
      "Salvando…",
      "Enviar",
      "Enviando…",
      "Salvo",
      "Enviado",
      "Não salvo",
      "Não enviado",
      "Conferir",
      "Fechar",
      "Retirar a foto 2 de Montagem?",
      "Cancelar",
      "Retirar foto",
      "Retirando…",
      "Preço fechado",
      "Cobre",
      "Proposta",
      "Escolher arquivo",
      "Fechar preço",
      "Fechando preço…",
      "Fechar a edição",
      "Fechar edição",
      "Fechando…",
      "Faltam desmontagem, entrega de volta, o preço fechado e as fotos do retorno",
    ];
    const abertos: string[] = [];
    const conferir = async (abrir: () => Promise<void>) => {
      await abrir();
      const html = dialogo()!.outerHTML;
      abertos.push(html);
      await tocar(botaoPeloRotulo(dialogo()!, "Voltar"));
    };
    await montar(DEMO_CERRADO_SEPARADA);
    await conferir(() => tocar(peloNome("Registrar Entrega no local")));
    await conferir(() => tocar(peloNome("Registrar Montagem")));
    await conferir(() => tocar(peloNome("Editar o Separar até")));
    await conferir(() => tocar(peloNome("Editar a equipe")));
    await conferir(() => escolher("Adicionar fotos", [new File(["x"], "IMG.jpg", { type: "image/jpeg" })]));
    act(() => raiz?.unmount());
    await montar(DEMO_CERRADO_NO_EVENTO);
    await conferir(() => tocar(peloNome("Registrar fim de Evento")));
    await conferir(() => tocar(peloNome("Editar Montagem")));
    act(() => raiz?.unmount());
    await montar(SO_COLETA_CONFIRMADA);
    await conferir(() => tocar(peloNome("Editar o previsto de Montagem")));
    await conferir(() => tocar(peloNome("Editar onde")));
    act(() => raiz?.unmount());
    await montar(DEMO_CERRADO_RETORNADA);
    await conferir(() => tocar(botaoPeloRotulo(container, "Fechar preço")));
    await conferir(() => tocar(botaoPeloRotulo(container, "Fechar edição")));
    act(() => raiz?.unmount());
    // A confirmação da retirada da foto.
    await montar(COM_TRES_FOTOS);
    await tocar(peloNome("Retirar foto 2 de Montagem"));
    const confirmacao = document.querySelector<HTMLElement>('[role="alertdialog"]')!;
    abertos.push(confirmacao.outerHTML);
    await tocar(botaoPeloRotulo(confirmacao, "Cancelar"));
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(abertos).toHaveLength(12);
    // O axe espera pelo relógio de verdade: a tela já foi lida, o relógio falso sai.
    act(() => raiz?.unmount());
    raiz = null;
    vi.useRealTimers();
    for (const html of abertos) {
      expect(textosForaDaLista(html, PERMITIDOS)).toEqual([]);
      expect(await violacoesDeAcessibilidade(html)).toEqual([]);
    }
  }, 60_000);

  it("o retorno ao estoque: 'Registrar retorno' da linha leva o foco a 'Chegou em'; 'Confirmar retorno' manda receberRetorno com a entrada da tela e a chave, sem campo undefined; o resultado incerto deixa 'Tentar de novo' com a mesma chave; no sucesso, o toast", async () => {
    estado.receberRetorno.mockRejectedValueOnce(recusa("Sem conexão.", "unavailable")).mockResolvedValueOnce({ ok: true, edition_id: DEMO_CERRADO_PARA_RETORNO.id, status: "retornado" });
    await montar(DEMO_CERRADO_PARA_RETORNO);
    await tocar(botaoPeloRotulo(container, "Registrar retorno"));
    expect(document.activeElement?.id).toBe("retorno-chegou-em");
    await tocar(botaoPeloRotulo(container, "Os outros 3 voltaram iguais"));
    const coleta = peloNome("Voltou: produtos coletados no cliente") as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(coleta, "1930");
      coleta.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await tocar(botaoPeloRotulo(container, "Confirmar retorno"));
    expect(estado.receberRetorno).toHaveBeenCalledTimes(1);
    const [primeira] = estado.receberRetorno.mock.calls[0]!;
    expect(primeira).toEqual({
      edition_id: DEMO_CERRADO_PARA_RETORNO.id,
      chegou_em: "2027-01-28T13:00:00.000Z",
      itens: DEMO_CERRADO_PARA_RETORNO.itens.map((item) => ({ sku_code: item.sku_code, client_item_code: item.client_item_code, voltou: item.foi, avariadas: 0 })),
      coleta: { voltou: 1930 },
      idempotency_key: expect.any(String),
    });
    expect(semUndefined(primeira)).toBe(true);
    await tocar(botaoPeloRotulo(container, "Tentar de novo"));
    expect(estado.receberRetorno).toHaveBeenCalledTimes(2);
    expect(estado.receberRetorno.mock.calls[1]![0]).toEqual(primeira);
    expect(estado.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Retorno registrado" }));
  });

  it("a recusa do servidor fica no rodapé do bloco; 'Fotos do retorno' abre as fotos no momento do retorno", async () => {
    estado.receberRetorno.mockRejectedValueOnce(recusa("O pedido ainda não foi entregue."));
    estado.anexarFoto.mockResolvedValue({ id: DEMO_CERRADO_PARA_RETORNO.id });
    await montar({ ...DEMO_CERRADO_PARA_RETORNO, coleta: { ...DEMO_CERRADO_PARA_RETORNO.coleta, quantidade: 0 } });
    await tocar(botaoPeloRotulo(container, "Os outros 3 voltaram iguais"));
    await tocar(botaoPeloRotulo(container, "Confirmar retorno"));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("O pedido ainda não foi entregue.");
    expect(estado.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Retorno registrado" }));
    await escolher("Fotos do retorno", [new File(["x"], "IMG_0002.jpg", { type: "image/jpeg" })]);
    await tocar(botaoPeloRotulo(dialogo()!, "Enviar"));
    expect(estado.anexarFoto.mock.calls[0]![0]).toMatchObject({ momento_id: "mo_00000006" });
  });

  it("o suporte não vê o bloco do retorno nem o 'Registrar retorno'", async () => {
    estado.papel.atual = "suporte";
    await montar(DEMO_CERRADO_PARA_RETORNO);
    expect(container.textContent).not.toContain("Registrar o retorno ao estoque");
    expect(nomesDasAcoes()).not.toContain("Registrar retorno");
  });
});
