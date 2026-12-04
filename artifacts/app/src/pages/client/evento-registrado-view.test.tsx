import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect } from "vitest";
import { Router } from "wouter";
import { EDICAO_ADOTADA_DA_DEMO_CERRADO, EDICAO_DA_DEMO_CERRADO, EDICAO_ENVIADA_SO_COLETA } from "@/test/edicao-da-demo-cerrado";
import { violacoesDeAcessibilidade } from "@/test/acessibilidade";
import { edicoesDoEvento } from "@/lib/eventos/registrada";
import type { EdicaoView } from "@/lib/eventos/tipos";
import { EventoRegistradoView } from "./evento-registrado-view";

const cancelar = { aberto: false, ocupado: false, erro: null, onAbrir() {}, onFechar() {}, onConfirmar() {} };
const render = (edicao: EdicaoView) => renderToStaticMarkup(
  <Router ssrPath="/portal/eventos/edicao"><EventoRegistradoView estado="pronta" edicao={edicao} edicoes={edicoesDoEvento([edicao], edicao.id)} onImprimir={() => undefined} cancelar={cancelar} /></Router>,
);

describe("a ficha registrada, impressa ou na tela", () => {
  it("mostra o pedido adotado e o romaneio no portal", async () => {
    const html = render(EDICAO_ADOTADA_DA_DEMO_CERRADO);
    expect(html).toContain("Pedido adotado");
    expect(html).toContain("PED-0042");
    expect(html).toContain(`/portal/eventos/romaneio?id=${EDICAO_ADOTADA_DA_DEMO_CERRADO.id}`);
    expect(html).not.toMatch(/CX-|R\$|Devoluções|sem_estoque|ret_democerrado/);
    expect(await violacoesDeAcessibilidade(html)).toEqual([]);
  });

  it("mostra status, fatos, equipe, local e os itens; imprime a edição inteira e só exibe ações possíveis", async () => {
    const html = render(EDICAO_DA_DEMO_CERRADO);
    for (const dado of ["Fechado", "O que aconteceu", "38 volumes · lacre 88412", "Romaneio", "O que foi e o que voltou", "Com diferença · 4", "Mostrando 8 de 10 itens", "Fechado", "Rafael S. e Marcos A.", "Hotel Unique"]) expect(html).toContain(dado);
    expect(html).toContain(`/portal/eventos/romaneio?id=${EDICAO_DA_DEMO_CERRADO.id}`);
    expect(html).toContain(`/portal/eventos/novo?a_partir_de=${EDICAO_DA_DEMO_CERRADO.id}`);
    expect(html).toMatch(/<article class="print-area /);
    expect(html).toContain("hidden print:block");
    expect(html).not.toMatch(/>Cancelar<|Fatura|CX-|R\$/);
    expect(await violacoesDeAcessibilidade(html)).toEqual([]);
  }, 15000);

  it("a enviada com coleta mostra Cancelar e os momentos previstos, sem indicar pedido ou romaneio", async () => {
    const html = render(EDICAO_ENVIADA_SO_COLETA);
    expect(html).toMatch(/>Cancelar</);
    expect(html).toContain("Edição enviada");
    expect(html).not.toMatch(/Romaneio|Separado|Pedido enviado/);
    expect(await violacoesDeAcessibilidade(html)).toEqual([]);
  });
});
