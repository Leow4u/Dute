// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";

/**
 * A ficha do RH com as callables de mentira (parte 8.2d e a correção da
 * revisão): depois de uma gravação que falha, a ficha é lida de novo, e a
 * próxima tentativa leva a edição nova; com o formulário aberto, as ações das
 * linhas ficam travadas. As datas do vínculo (parte 8.4b) gravam com a edição
 * que a ficha leu, e o formulário fecha depois de gravar.
 */

const COL = "col_aaaaaaaaaaaaaaaa";

const estado = vi.hoisted(() => ({
  chamadas: [] as Array<{ nome: string; dados: Record<string, unknown> }>,
  preparar: vi.fn<(arquivo: File) => Promise<File>>(),
  leiturasDaFicha: 0,
  edicao: 1,
  falhar: false,
  datas: null as null | { admissao: string; desligamento: string | null; edicao: number },
}));

vi.mock("@/lib/foto-interna", () => ({ prepararFotoInterna: estado.preparar }));

vi.mock("@/lib/liberacao", async (original) => ({
  ...(await original<typeof import("@/lib/liberacao")>()),
  RH_LIBERADO: true,
}));

vi.mock("@/lib/auth", () => ({
  useAppUser: () => ({ user: { uid: "rh-1", fullName: "Pessoa rh", publicMetadata: { role: "rh" } }, isLoaded: true }),
}));

vi.mock("wouter", async (original) => ({
  ...(await original<typeof import("wouter")>()),
  useSearch: () => `colaborador=${COL}`,
}));

vi.mock("@/lib/rh/api", () => ({
  novaChave: () => `k-${estado.chamadas.length}`,
  chamarRh: async (nome: string, dados: Record<string, unknown>) => {
    estado.chamadas.push({ nome, dados });
    if (nome === "getRhFicha") {
      estado.leiturasDaFicha += 1;
      return {
        hoje: "2026-10-23",
        colaborador: { id: COL, nome: "Ana Souza", funcao: "Montadora", vinculo: "proprio", ativo: true },
        registros: [
          {
            id: "reg_aaaaaaaaaaaaaaaa",
            colaborador_id: COL,
            categoria: "exame",
            tipo: "periodico",
            descricao: null,
            emitido_em: "2025-11-01",
            vence_em: "2026-11-01",
            resultado: "apto",
            situacao: "vigente",
            substituido_por: null,
            arquivo: null,
            edicao: estado.edicao,
          },
        ],
        datas_do_vinculo: estado.datas,
      };
    }
    if (nome === "requestRhUpload") {
      return { arquivo_id: "foto-1", upload_url: "https://example.invalid/envio", upload_headers: { "Content-Type": dados.content_type } };
    }
    if (nome === "saveRhVinculo") {
      const edicao = (estado.datas?.edicao ?? 0) + 1;
      estado.datas = { admissao: String(dados.admissao), desligamento: (dados.desligamento as string | null) ?? null, edicao };
      return { colaborador_id: COL, edicao };
    }
    if (estado.falhar) {
      // Outra pessoa alterou o registro: a edição dele subiu.
      estado.edicao = 2;
      throw new Error("O registro foi atualizado. Recarregue e tente de novo.");
    }
    return { id: "reg_aaaaaaaaaaaaaaaa", edicao: estado.edicao + 1, situacao: "arquivado" };
  },
}));

import RhFicha from "./ficha";
import { depoisDoToqueDuplo, rotuloDoBotao } from "@/test/botoes";

let raiz: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  estado.chamadas.length = 0;
  estado.preparar.mockReset();
  estado.leiturasDaFicha = 0;
  estado.edicao = 1;
  estado.falhar = false;
  estado.datas = null;
  container = document.createElement("div");
  document.body.appendChild(container);
  raiz = createRoot(container);
});

afterEach(() => {
  act(() => raiz?.unmount());
  container?.remove();
  vi.unstubAllGlobals();
});

async function esperar() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function montar() {
  const cliente = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    raiz!.render(
      <QueryClientProvider client={cliente}>
        <Router ssrPath="/rh/ficha">
          <RhFicha />
        </Router>
      </QueryClientProvider>,
    );
  });
  await esperar();
}

function botao(rotulo: string): HTMLButtonElement {
  const achado = [...container!.querySelectorAll("button")].find((item) => rotuloDoBotao(item) === rotulo);
  if (!achado) throw new Error(`Botão "${rotulo}" não encontrado.`);
  return achado;
}

async function clicar(rotulo: string) {
  await act(async () => {
    botao(rotulo).click();
  });
  await esperar();
}

describe("a ficha do RH com as callables", () => {
  it("a falha relê a ficha, e a próxima tentativa leva a edição nova", async () => {
    await montar();
    expect(estado.leiturasDaFicha).toBe(1);
    estado.falhar = true;
    await clicar("Arquivar");
    await clicar("Confirmar arquivamento");
    expect(container!.textContent).toContain("O registro foi atualizado. Recarregue e tente de novo.");
    expect(estado.leiturasDaFicha).toBe(2);

    // A confirmação continua aberta para tentar de novo, agora com a ficha lida de novo.
    estado.falhar = false;
    // O Confirmar é o BotaoDeAcao, que ignora o segundo toque dentro de 1 s (parte 13g): a nova tentativa vem depois.
    const voltarORelogio = depoisDoToqueDuplo();
    await clicar("Confirmar arquivamento");
    voltarORelogio();
    const arquivamentos = estado.chamadas.filter((chamada) => chamada.nome === "archiveRhRecord").map((chamada) => chamada.dados.expected_edicao);
    expect(arquivamentos).toEqual([1, 2]);
  });

  it("com o formulário aberto, Alterar, o arquivo e Arquivar ficam travados nas linhas", async () => {
    await montar();
    await clicar("Alterar");
    expect(botao("Arquivar").disabled).toBe(true);
    // O seletor de arquivo é travado no código, nunca `disabled` (o foco de quem o usa pelo teclado não cai no body).
    const seletor = container!.querySelector<HTMLInputElement>('input[type="file"]')!;
    expect(seletor.disabled).toBe(false);
    expect(seletor.getAttribute("aria-disabled")).toBe("true");
    const abrir = new MouseEvent("click", { bubbles: true, cancelable: true });
    seletor.dispatchEvent(abrir);
    expect(abrir.defaultPrevented).toBe(true);
    const antes = estado.chamadas.length;
    Object.defineProperty(seletor, "files", { configurable: true, value: [new File(["x"], "rg.pdf", { type: "application/pdf" })] });
    await act(async () => {
      seletor.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(estado.chamadas.length).toBe(antes);
    expect([...container!.querySelectorAll("button")].filter((item) => item.textContent === "Alterar").every((item) => item.disabled)).toBe(true);
    expect(container!.querySelector<HTMLInputElement>("#registro-data")?.min).toBe("1900-01-01");
    expect(container!.querySelector<HTMLInputElement>("#registro-vencimento")?.max).toBe("2100-12-31");
  });

  it("assina, envia e vincula a foto preparada com o tipo e tamanho finais", async () => {
    const original = new File(["metadados e pixels"], "foto.png", { type: "image/png" });
    const pronta = new File(["pixels"], "foto.jpg", { type: "image/jpeg" });
    estado.preparar.mockResolvedValue(pronta);
    const put = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", put);
    await montar();
    const seletor = container!.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(seletor, "files", { value: [original] });
    await act(async () => {
      seletor.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await esperar();
    expect(estado.preparar).toHaveBeenCalledWith(original, { documento: true });
    expect(estado.chamadas).toContainEqual({
      nome: "requestRhUpload",
      dados: { registro_id: "reg_aaaaaaaaaaaaaaaa", content_type: pronta.type, tamanho: pronta.size },
    });
    expect(put).toHaveBeenCalledWith("https://example.invalid/envio", {
      method: "PUT",
      headers: { "Content-Type": pronta.type },
      body: pronta,
    });
    expect(estado.chamadas).toContainEqual({ nome: "attachRhFile", dados: expect.objectContaining({ content_type: pronta.type, arquivo_id: "foto-1" }) });
  });

  it("as datas do vínculo: a primeira gravação vai sem edição, a seguinte com a lida, e o formulário fecha", async () => {
    await montar();
    await clicar("Datas do vínculo");
    const admissao = container!.querySelector<HTMLInputElement>("#vinculo-admissao")!;
    expect(admissao.value).toBe("");
    await act(async () => {
      digitar(admissao, "2025-02-03");
    });
    await clicar("Salvar");
    expect(container!.querySelector("#vinculo-admissao")).toBeNull();
    expect(container!.textContent).toContain("Admissão 03/02/2025");

    await clicar("Datas do vínculo");
    expect(container!.querySelector<HTMLInputElement>("#vinculo-admissao")?.value).toBe("2025-02-03");
    await act(async () => {
      digitar(container!.querySelector<HTMLInputElement>("#vinculo-desligamento")!, "2026-10-31");
    });
    await clicar("Salvar");
    expect(container!.textContent).toContain("Admissão 03/02/2025 · Desligamento 31/10/2026");
    const gravacoes = estado.chamadas.filter((chamada) => chamada.nome === "saveRhVinculo").map((chamada) => chamada.dados);
    expect(gravacoes).toEqual([
      { idempotency_key: expect.any(String), colaborador_id: COL, expected_edicao: null, admissao: "2025-02-03", desligamento: null },
      { idempotency_key: expect.any(String), colaborador_id: COL, expected_edicao: 1, admissao: "2025-02-03", desligamento: "2026-10-31" },
    ]);
    expect(gravacoes[0].idempotency_key).not.toBe(gravacoes[1].idempotency_key);
  });
});

/** O valor no campo controlado do React: o setter nativo e o evento de input. */
function digitar(campo: HTMLInputElement, valor: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(campo, valor);
  campo.dispatchEvent(new Event("input", { bubbles: true }));
}
