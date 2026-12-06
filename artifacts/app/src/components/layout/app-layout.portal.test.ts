import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const layout = readFileSync(new URL("./app-layout.tsx", import.meta.url), "utf8");
const firebase = readFileSync(new URL("../../lib/firebase.ts", import.meta.url), "utf8");
const receber = readFileSync(new URL("../../pages/receber.tsx", import.meta.url), "utf8");

describe("o portal não carrega o WMS na abertura", () => {
  it("o layout do portal importa o WmsLayout só para o papel interno", () => {
    expect(layout).not.toMatch(/import WmsLayout from/);
    expect(layout).toMatch(/import\("@\/components\/layout\/wms-layout"\)/);
    expect(layout).toContain("<WmsLayout>");
  });

  it("o shell não importa o SDK do Storage", () => {
    expect(firebase).not.toMatch(/import \{[^}]*\}\s+from ["']firebase\/storage["']/);
    expect(firebase).toContain('import("firebase/storage")');
  });

  it("o Receber não abre com a leitura completa do armazém", () => {
    expect(receber).toContain('"/api/warehouse/receber"');
    expect(receber).not.toContain('"/api/warehouse/ops"');
    expect(receber).toContain('["warehouse-ops", "receber"]');
  });
});
