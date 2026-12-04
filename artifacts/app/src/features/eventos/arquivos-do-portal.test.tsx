// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Router } from "wouter";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LeituraPendente } from "@/lib/carregando/leitura-pendente";
import { documentosDaEdicao, precoDoPortal } from "@/lib/eventos/arquivos-do-portal";
import type { EdicaoView, PrecoView } from "@/lib/eventos/tipos";
import type { UrlsDasFotos } from "@/lib/operacao/use-urls-das-fotos";
import { violacoesDeAcessibilidade } from "@/test/acessibilidade";
import { EDICAO_DA_DEMO_CERRADO, EDICAO_ENVIADA_SO_COLETA } from "@/test/edicao-da-demo-cerrado";
import { PRECO } from "@/test/eventos-ficha";
import { conteudoDaEdicaoRegistrada } from "./arquivos-do-portal";

const storage = vi.hoisted(() => vi.fn<(caminhos: readonly string[]) => UrlsDasFotos>());
vi.mock("@/lib/operacao/use-urls-das-fotos", () => ({ useUrlsDasFotosComEstado: storage }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const anterior = PRECO.documentos[0]!;
const ultima = { ...anterior, id: "dc_nova", caminho: "eventos/BTG/edicao/valores/nova.pdf", nome: "nova-proposta.pdf" };
const preco = { ...PRECO, documentos: [anterior, ultima], valor_declarado_cents: 8_640_000 };
const urlsDe = (caminhos: readonly string[]): UrlsDasFotos => ({
  urls: Object.fromEntries(caminhos.map((caminho) => [caminho, `/storage/${caminho}`])),
  falharam: [], lendo: false, tentando: false, tentar: vi.fn(),
});
let raiz: Root;
let host: HTMLDivElement;
beforeEach(() => {
  storage.mockReset().mockImplementation(urlsDe);
  host = document.createElement("div");
  document.body.appendChild(host);
  raiz = createRoot(host);
});
afterEach(async () => { await act(async () => raiz.unmount()); host.remove(); });

async function mostrar(edicao: EdicaoView, valor: PrecoView | null, pendente?: LeituraPendente, arquivos?: UrlsDasFotos) {
  const caminhos = documentosDaEdicao(edicao, valor).flatMap((doc) => doc.caminho ? [doc.caminho] : []);
  const partes = conteudoDaEdicaoRegistrada(edicao, valor, arquivos ?? urlsDe(caminhos), undefined, pendente);
  await act(async () => raiz.render(<Router><main>{partes.cartaoDoPreco}{partes.blocoDoPreco}{partes.fotosEDocumentos}</main></Router>));
}
const secao = (titulo: string) => [...host.querySelectorAll("section")].find((s) => s.querySelector("h2")?.textContent === titulo)!;

describe("preço, fotos e documentos da edição no portal", () => {
  it("mostra o valor fechado e o declarado em seus lugares e dá acesso às duas versões da proposta", async () => {
    await mostrar(EDICAO_DA_DEMO_CERRADO, preco);
    expect(host.textContent?.replaceAll("\u00a0", " ")).toContain("R$ 9.800,00");
    expect(host.textContent?.replaceAll("\u00a0", " ")).toContain("R$ 86.400,00");
    expect(host.textContent?.match(/R\$/g)).toHaveLength(3);
    const bloco = secao("Preço fechado");
    expect(bloco.textContent).toContain("Frete, equipe e montagem");
    expect(bloco.textContent).toContain("05/12/2026");
    expect(bloco.querySelector("a")?.getAttribute("href")).toBe(`/storage/${ultima.caminho}`);
    const docs = secao("Documentos");
    expect(docs.textContent).toContain(anterior.nome);
    expect(docs.textContent).toContain(ultima.nome);
    expect(docs.textContent).toContain("38 volumes · lacre 88412");
    expect(docs.textContent).toContain("Recebido por Cristiane");
    expect(host.textContent).not.toContain("Fatura");
    expect(await violacoesDeAcessibilidade(host.innerHTML)).toEqual([]);
  }, 15000);

  it("distingue leitura pendente, falha, ausência e valores de zero centavos", async () => {
    const tentar = vi.fn();
    for (const estado of ["carregando", "erro"] as const) {
      await mostrar(EDICAO_ENVIADA_SO_COLETA, null, { estado, tentar, tentando: false });
      expect(host.textContent).not.toMatch(/Sem preço fechado|Nenhum documento registrado/);
    }
    await act(async () => secao("Preço fechado").querySelector("button")!.click());
    expect(tentar).toHaveBeenCalledOnce();
    await mostrar(EDICAO_ENVIADA_SO_COLETA, null);
    expect(host.textContent).toContain("Sem preço fechado");
    expect(host.textContent).toContain("Nenhum documento registrado.");
    expect(host.textContent).not.toMatch(/Romaneio|R\$/);
    const zero = precoDoPortal({ ...PRECO, fechado_cents: 0, valor_declarado_cents: 0, fechado_em: "2027-01-01T02:59:00Z" });
    expect(zero.fechado?.replaceAll("\u00a0", " ")).toBe("R$ 0,00");
    expect(zero.valorDeclarado).toBe(zero.fechado);
    expect(zero.fechadoEm).toBe("31/12/2026");
  });

  it("pede ao Storage só as fotos visíveis de cada momento e recupera a foto sem momento", async () => {
    const base = EDICAO_DA_DEMO_CERRADO.fotos[1]!;
    const setima = { ...base, id: "ft_extra", caminho: "fotos/extra.jpg", legenda: "Pavilhão montado" };
    const antiga = { ...base, id: "ft_antiga", caminho: "fotos/antiga.jpg", momento_id: null };
    await mostrar({ ...EDICAO_DA_DEMO_CERRADO, fotos: [...EDICAO_DA_DEMO_CERRADO.fotos, setima, antiga] }, preco);
    const fotos = secao("Fotos");
    expect([...fotos.querySelectorAll("h3")].map((no) => no.textContent)).toEqual([
      "Coleta no cliente · 28/01 · 1 foto", "Montagem · 28/01 · 7 fotos", "Evento · 29/01 · 4 fotos",
      "Desmontagem e coleta · 29/01 · 2 fotos", "Retorno ao estoque Dutelog · 30/01 · 2 fotos", "Outras fotos · 1 foto",
    ]);
    expect(storage.mock.lastCall![0]).not.toContain(setima.caminho);
    expect(fotos.querySelector("img")?.alt).toBe("Foto 1 de Coleta no cliente");
    const botao = fotos.querySelector("button")!;
    await act(async () => botao.click());
    expect(storage.mock.lastCall![0]).toContain(setima.caminho);
    expect(fotos.querySelector('img[alt="Pavilhão montado"]')?.closest("a")?.getAttribute("href")).toBe(`/storage/${setima.caminho}`);
    await act(async () => botao.click());
    expect(storage.mock.lastCall![0]).not.toContain(setima.caminho);
  });

  it("substitui o comprovante em texto pelo anexo da entrega e permite repetir falhas de arquivo e imagem", async () => {
    const entrega = { ...EDICAO_DA_DEMO_CERRADO.documentos[0]!, origem: "dutelog" as const, momento_id: "mo_00000002" };
    const edicao = { ...EDICAO_DA_DEMO_CERRADO, documentos: [entrega] };
    expect(documentosDaEdicao(edicao, null).map((doc) => doc.chave)).not.toContain("comprovante");
    const docs = { ...urlsDe([]), falharam: [entrega.caminho] };
    const fotos = urlsDe(edicao.fotos.map((f) => f.caminho));
    storage.mockReturnValue(fotos);
    await mostrar(edicao, null, undefined, docs);
    await act(async () => secao("Fotos").querySelector("img")!.dispatchEvent(new Event("error")));
    expect(secao("Fotos").textContent).toContain("Uma imagem não carregou.");
    const tentarFoto = [...secao("Fotos").querySelectorAll("button")].find((b) => b.textContent?.includes("Tentar de novo"))!;
    await act(async () => tentarFoto.click());
    expect(fotos.tentar).toHaveBeenCalledOnce();
    expect(secao("Documentos").textContent).toContain("pela Dutelog · Entrega no local");
    await act(async () => secao("Documentos").querySelector("button")!.click());
    expect(docs.tentar).toHaveBeenCalledOnce();
  });

  it.each([true, false])("só remonta a imagem após o Storage responder à nova tentativa (mesma URL: %s)", async (mesmaUrl) => {
    const foto = EDICAO_DA_DEMO_CERRADO.fotos[0]!;
    const edicao = { ...EDICAO_DA_DEMO_CERRADO, fotos: [foto] };
    const inicial = urlsDe([foto.caminho]);
    storage.mockReturnValue(inicial);
    await mostrar(edicao, null);
    await act(async () => secao("Fotos").querySelector("img")!.dispatchEvent(new Event("error")));
    await act(async () => secao("Fotos").querySelector("button")!.click());
    storage.mockReturnValue({ ...inicial, tentando: true });
    await mostrar(edicao, null);
    expect(secao("Fotos").querySelector("img")).toBeNull();
    const url = mesmaUrl ? inicial.urls[foto.caminho]! : "/storage/nova-url";
    storage.mockReturnValue({ ...inicial, urls: { [foto.caminho]: url } });
    await mostrar(edicao, null);
    expect(secao("Fotos").querySelector("img")?.getAttribute("src")).toBe(url);
    expect(secao("Fotos").textContent).not.toContain("Uma imagem não carregou.");
  });
});
