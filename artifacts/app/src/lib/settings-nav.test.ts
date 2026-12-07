import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getRouteAppRoles, getRouteProfileRoles, type ProfileRole } from "./modules";
import {
  LEGACY_SETTINGS_REDIRECTS,
  SECOES_DA_CONFIGURACAO_NA_V3,
  SETTINGS_SECTIONS,
  getActiveSettingsSection,
  getReturnPath,
  getSettingsSections,
  isSettingsPath,
  rememberReturnPath,
  secaoDaConfiguracaoNaV3,
} from "./settings-nav";

const labels = (role: ProfileRole) => getSettingsSections(role).map((section) => section.label);

describe("seções da Configuração por perfil", () => {
  it.each<ProfileRole>(["owner", "admin"])("%s vê conta e Administração inteira", (role) => {
    expect(labels(role)).toEqual([
      "Minha conta",
      "Aplicativo no celular",
      "Pessoas e acessos",
      "Clientes",
      "Chaves de API",
      "Sistema",
    ]);
  });

  it("suporte vê Sistema, mas não pessoas nem cliente", () => {
    expect(labels("suporte")).toEqual(["Minha conta", "Aplicativo no celular", "Chaves de API", "Sistema"]);
  });

  it.each<ProfileRole>(["wms", "interno", "financeiro"])(
    "%s vê só a própria conta",
    (role) => {
      expect(labels(role)).toEqual(["Minha conta", "Aplicativo no celular", "Chaves de API"]);
    },
  );

  it("o cliente vê a conta e o aplicativo e não abre Chaves de API por link direto", () => {
    expect(labels("cliente")).toEqual(["Minha conta", "Aplicativo no celular"]);
    expect(getRouteProfileRoles("/configuracoes/integracoes")).not.toContain("cliente");
    expect(getRouteAppRoles("/configuracoes/integracoes")).not.toContain("cliente");
  });

  it("cada seção abre uma rota com os mesmos papéis do menu", () => {
    for (const section of SETTINGS_SECTIONS) {
      expect([...getRouteProfileRoles(section.href)].sort()).toEqual([...section.roles].sort());
    }
  });

  it("o portal do cliente também entra na própria conta", () => {
    expect(getRouteAppRoles("/configuracoes/conta")).toContain("cliente");
    expect(getRouteAppRoles("/configuracoes/pessoas")).not.toContain("cliente");
  });
});

describe("endereços antigos da Administração", () => {
  it("redirecionam para a seção com os mesmos papéis", () => {
    for (const [from, to] of Object.entries(LEGACY_SETTINGS_REDIRECTS)) {
      expect(getRouteProfileRoles(from)).toEqual(getRouteProfileRoles(to));
    }
  });
});

describe("rotas e seção ativa", () => {
  it("reconhece a Configuração", () => {
    expect(isSettingsPath("/configuracoes")).toBe(true);
    expect(isSettingsPath("/configuracoes/sistema")).toBe(true);
    expect(isSettingsPath("/configuracoes?x=1")).toBe(true);
    expect(isSettingsPath("/faturamento")).toBe(false);
  });

  it("a raiz acende Minha conta", () => {
    expect(getActiveSettingsSection("/configuracoes")).toBe("conta");
    expect(getActiveSettingsSection("/configuracoes/clientes")).toBe("clientes");
    expect(getActiveSettingsSection("/configuracoes/pessoas?convidar=cliente")).toBe("pessoas");
  });
});

describe("Voltar", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("window", {
      sessionStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => void store.set(key, value),
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("volta para a última tela do app", () => {
    rememberReturnPath("/faturamento?competencia=2026-08");
    expect(getReturnPath("admin")).toBe("/faturamento?competencia=2026-08");
  });

  it("ignora telas da própria Configuração", () => {
    rememberReturnPath("/estoque");
    rememberReturnPath("/configuracoes/sistema");
    expect(getReturnPath("admin")).toBe("/estoque");
  });

  it("sem storage (aba privada), cai na tela inicial do perfil", () => {
    vi.stubGlobal("window", {
      get sessionStorage(): Storage {
        throw new Error("blocked");
      },
    });
    rememberReturnPath("/estoque");
    expect(getReturnPath("financeiro")).toBe("/faturamento");
  });

  it("sem histórico, cai na tela inicial do perfil", () => {
    expect(getReturnPath("wms", false)).toBe("/pedidos");
    expect(getReturnPath("cliente", false)).toBe("/portal");
  });

  it("com a plataforma liberada, sem histórico, volta à entrada, que decide pelos módulos", () => {
    expect(getReturnPath("wms", true)).toBe("/");
    expect(getReturnPath("campo", true)).toBe("/");
  });
});

it.each<ProfileRole>(['owner', 'admin', 'suporte', 'interno', 'wms', 'financeiro', 'comercial', 'rh', 'campo', 'painel'])('%s encontra Chaves de API em Sua conta', role => {
  const section = getSettingsSections(role).find(section => section.id === 'integracoes');
  expect(section).toMatchObject({ label: 'Chaves de API', group: 'conta', href: '/configuracoes/integracoes' });
  expect(getRouteProfileRoles('/configuracoes/integracoes')).toContain(role);
});

describe("a Configuração na v3", () => {
  it("o conteúdo segue a v3 em Pessoas e acessos, Clientes e Chaves de API; nas outras seções, só a barra e o cabeçalho", () => {
    expect(SECOES_DA_CONFIGURACAO_NA_V3).toEqual(["pessoas", "clientes", "integracoes"]);
    expect(secaoDaConfiguracaoNaV3(getActiveSettingsSection("/configuracoes/clientes?cliente=BTG%20Pactual"))).toBe(true);
    expect(secaoDaConfiguracaoNaV3(getActiveSettingsSection("/configuracoes/integracoes"))).toBe(true);
    expect(secaoDaConfiguracaoNaV3(getActiveSettingsSection("/configuracoes/pessoas"))).toBe(true);
    expect(secaoDaConfiguracaoNaV3(getActiveSettingsSection("/configuracoes/conta"))).toBe(false);
    expect(secaoDaConfiguracaoNaV3(getActiveSettingsSection("/configuracoes"))).toBe(false);
    expect(secaoDaConfiguracaoNaV3(null)).toBe(false);
    // Toda seção da lista existe no menu da Configuração.
    for (const id of SECOES_DA_CONFIGURACAO_NA_V3) expect(SETTINGS_SECTIONS.some((section) => section.id === id)).toBe(true);
  });
});

