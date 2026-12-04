import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { Router } from "wouter";

import SettingsLayout, { SettingsSectionList } from "./settings-layout";

const perfil = vi.hoisted(() => ({ role: "cliente" }));
vi.mock("@/lib/auth", () => ({
  useAppAuth: () => ({ signOut: vi.fn() }),
  useAppUser: () => ({ user: { publicMetadata: perfil } }),
}));
vi.mock("@/lib/build-info", () => ({ BUILD_COMMIT: "abc1234" }));
vi.mock("./account-menu", () => ({ AccountMenu: () => null }));

function configuracao(role: string) {
  perfil.role = role;
  return renderToStaticMarkup(
    <Router ssrPath="/configuracoes"><SettingsLayout><SettingsSectionList /></SettingsLayout></Router>,
  );
}

it("o menu e a lista do celular omitem as chaves de API e a versão para o cliente", () => {
  const portal = configuracao("cliente");
  expect(portal).toContain("Minha conta");
  expect(portal).not.toContain("Chaves de API");
  expect(portal).not.toContain("abc1234");

  const equipe = configuracao("suporte");
  expect(equipe).toContain("Chaves de API");
  expect(equipe).toContain("abc1234");
});
