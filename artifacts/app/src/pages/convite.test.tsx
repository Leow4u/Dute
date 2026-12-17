import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { violacoesDeAcessibilidade } from "@/test/acessibilidade";
import { textosForaDaLista } from "@/test/textos";

vi.mock("@/lib/firebase", () => ({ firebaseConfigError: null, firebaseAuth: null, firebaseApp: null, firestore: null }));

import type { ConviteEncerrado, ConviteLido } from "@/lib/convite";

import { ConviteView, type AcaoDoConviteComEspera, type AcoesDoConvite, type TelaDoConvite } from "./convite";

const CONVITE: ConviteLido = {
  token: "3f9c2a7be1d04c58a6f1e2d3c4b5a69788aa",
  email: "maria.exemplo@demo-btg.com.br",
  nome: "Maria Exemplo",
  role: "cliente",
  cliente: "DEMO-BTG",
};

const ENCERRADO: ConviteEncerrado = {
  token: CONVITE.token,
  email: CONVITE.email,
  cliente: "DEMO-BTG",
  status: "expired",
  expires_at: "2026-12-15T21:10:00.000Z",
};

const NADA = () => undefined;
const ACOES: AcoesDoConvite = {
  lerDeNovo: NADA,
  senha: NADA,
  confirmacao: NADA,
  mostrar: NADA,
  mostrarConfirmacao: NADA,
  salvar: NADA,
  email: NADA,
  confirmarEmail: NADA,
  pedir: NADA,
  enviarLink: NADA,
  sairDaOutraConta: NADA,
  voltarAoLogin: NADA,
  voltarAoSistema: NADA,
  ir: NADA,
};

function render(estado: TelaDoConvite, extra: { erro?: string | null; ocupado?: boolean | AcaoDoConviteComEspera } = {}) {
  return renderToStaticMarkup(<ConviteView estado={estado} erro={extra.erro ?? null} ocupado={extra.ocupado ?? false} acoes={ACOES} />);
}

const RODAPE = /^© \d{4} Dutelog Soluções Logísticas$/;
const REGRAS = ["SUA SENHA PRECISA TER", "Pelo menos 8 caracteres", "Pelo menos 1 letra maiúscula", "Pelo menos 1 número", "As duas senhas conferem"];

describe("definir senha pelo link mágico", () => {
  it("saúda pelo primeiro nome, mostra o perfil e as regras da senha", () => {
    const html = render({
      tela: "senha",
      convite: CONVITE,
      senha: "Exemplo2026",
      confirmacao: "Exemplo2026",
      mostrar: false,
      mostrarConfirmacao: false,
      tentativa: false,
    });
    expect(html).toContain("Bem-vindo(a), Maria");
    expect(html).toContain("E-mail verificado pelo convite");
    expect(html).toContain("Cliente · DEMO-BTG");
    expect(html).toContain("Salvar senha e entrar");
    expect(html).toContain('type="password"');
    expect(textosForaDaLista(html, [
      "Bem-vindo(a), Maria",
      "Falta só criar sua senha. Seu e-mail já foi confirmado pelo próprio convite.",
      "Maria",
      "maria.exemplo@demo-btg.com.br",
      "Cliente · DEMO-BTG",
      "E-mail verificado pelo convite",
      "Criar senha",
      "Confirmar senha",
      "Mostrar criar senha",
      "Mostrar confirmar senha",
      ...REGRAS,
      "✓",
      "Salvar senha e entrar",
      "Salvando…",
      "Conferir",
      RODAPE,
    ])).toEqual([]);
  });

  it("marca em vermelho a regra que falta e as senhas diferentes", () => {
    const html = render({
      tela: "senha",
      convite: CONVITE,
      senha: "Exemplodemo",
      confirmacao: "outra",
      mostrar: true,
      mostrarConfirmacao: false,
      tentativa: true,
    });
    expect(html).toContain("As senhas não conferem");
    expect(html).toContain("✕");
    expect(html).toContain("O botão libera quando todos os itens ficarem verdes.");
    expect(html).toContain("Ocultar criar senha");
  });

  it("sucesso leva ao portal do cliente", () => {
    const html = render({ tela: "sucesso", convite: CONVITE });
    expect(html).toContain("Tudo pronto, Maria!");
    expect(html).toContain("Ir para o portal DEMO-BTG");
    expect(html).toContain("Levando você ao portal em 3 segundos…");
    expect(html).toContain("Criada agora");
    expect(html).toContain("Pelo convite");
  });

  it("sucesso da equipe leva a Pedidos", () => {
    const html = render({ tela: "sucesso", convite: { ...CONVITE, role: "wms", cliente: null, nome: "Rafael" } });
    expect(html).toContain("Ir para Pedidos");
    expect(html).toContain("Levando você a Pedidos em 3 segundos…");
  });

  it("convite vencido pede outro, sem abrir a senha", () => {
    const html = render({ tela: "encerrado", convite: ENCERRADO, pedido: false });
    expect(html).toContain("Este convite expirou ou já foi usado");
    expect(html).toContain("Pedir novo convite");
    expect(html).toContain("Vencido em");
    expect(html).toContain("maria.exemplo@demo-btg.com.br");
    expect(html).not.toContain("Criar senha");
  });

  it("outro aparelho pede o e-mail antes da senha", () => {
    const html = render({ tela: "confirmar_email", convite: CONVITE, email: "" });
    expect(html).toContain("Confirme seu e-mail para continuar");
    expect(html).toContain("Continuar para criar senha");
    expect(html).toContain("Você não vai receber outro e-mail.");
    expect(html).not.toContain("Já confirmei");
  });

  it("o código do Firebase gasto oferece outro link do mesmo convite", () => {
    const html = render({ tela: "link_gasto", convite: CONVITE, enviado: false });
    expect(html).toContain("Este link de acesso já não abre");
    expect(html).toContain("Enviar novo link de acesso");
    expect(html).toContain("O convite continua válido");
    expect(html).not.toContain("Pedir novo convite");
  });

  it("sem o link mágico, manda abrir o botão do e-mail", () => {
    expect(render({ tela: "sem_magico", convite: CONVITE })).toContain("Abra o link do e-mail");
  });

  it("outra conta pede para sair antes de entrar com o convite", () => {
    const html = render({ tela: "outra_conta", email: "admin@dutelog.com.br" });
    expect(html).toContain("Você já está conectado");
    expect(html).toContain("Sair e continuar com o convite");
    expect(html).toContain("admin@dutelog.com.br");
  });

  it("a leitura ainda não mostra o convite", () => {
    const lendo = render({ tela: "carregando" });
    expect(lendo).toContain("data-carregando-na-regiao");
    expect(textosForaDaLista(lendo, ["Validando convite", RODAPE])).toEqual([]);
  });

  it("passa no axe nas telas do fluxo", async () => {
    const telas: TelaDoConvite[] = [
      { tela: "senha", convite: CONVITE, senha: "", confirmacao: "", mostrar: false, mostrarConfirmacao: false, tentativa: false },
      { tela: "sucesso", convite: CONVITE },
      { tela: "encerrado", convite: ENCERRADO, pedido: false },
      { tela: "confirmar_email", convite: CONVITE, email: "maria.exemplo@demo-btg.com.br" },
      { tela: "link_gasto", convite: CONVITE, enviado: false },
      { tela: "outra_conta", email: "admin@dutelog.com.br" },
      { tela: "carregando" },
    ];
    for (const estado of telas) {
      expect(await violacoesDeAcessibilidade(render(estado)), estado.tela).toEqual([]);
    }
  });
});
