import { recordedFurniturePalletQty } from "@workspace/dominio";
import { fmtNum, GRUPOS } from "./billing-format";

/**
 * A fatura que vai para a cliente (e para o PDF) só mostra o que foi
 * cobrado: serviços com quantidade no mês, agrupados, com o Ad Valorem por
 * último. Serve tanto a prévia/snapshot do painel quanto o client_invoices
 * do portal — os dois guardam grupos com as mesmas linhas.
 */

type AnyRecord = Record<string, unknown>;

export type InvoiceLine = {
  pallets?: StoragePallets;
  item: string;
  unidade: string;
  qtde: number;
  valorUnit: number;
  total: number;
  adValorem: boolean;
};

export type InvoiceGroup = {
  key: string;
  label: string;
  total: number;
  lines: InvoiceLine[];
};

export type StoragePallets = { group: string; furniture: number; total: number };

export function storagePalletLabel(pallets: StoragePallets) {
  return `Pallets de móveis · ${fmtNum(pallets.furniture)} de ${fmtNum(pallets.total)} no total`;
}

export type InvoiceView = {
  pallets?: StoragePallets;
  groups: InvoiceGroup[];
  total: number;
};

function num(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function text(value: unknown) {
  return typeof value === "string" || typeof value === "number"
    ? String(value).trim()
    : "";
}

function cents(value: number) {
  return Math.round(value * 100);
}

export function isAdValoremLine(line: { auto_source?: unknown; item?: unknown }, grupo = "") {
  return (
    text(line.auto_source) === "ad_valorem" ||
    grupo === "ad_valorem" ||
    /ad\s*valorem/i.test(text(line.item))
  );
}

export function groupLabel(grupo: string, fallback?: unknown) {
  return GRUPOS[grupo]?.label ?? (text(fallback) || grupo || "Outros");
}

function groupsFrom(source: AnyRecord): AnyRecord[] {
  for (const key of ["grupos", "groups"]) {
    if (Array.isArray(source[key]) && (source[key] as unknown[]).length) {
      return source[key] as AnyRecord[];
    }
  }
  // Sem grupos gravados: agrupa as linhas soltas.
  const lines = (["linhas", "lines"]
    .map((key) => source[key])
    .find(Array.isArray) ?? []) as AnyRecord[];
  const byGroup = new Map<string, AnyRecord[]>();
  for (const line of lines) {
    const grupo = text(line.grupo) || "outros";
    byGroup.set(grupo, [...(byGroup.get(grupo) ?? []), line]);
  }
  return [...byGroup.entries()].map(([grupo, itens]) => ({ grupo, itens }));
}

export function buildInvoiceView(source: AnyRecord): InvoiceView {
  let pallets: StoragePallets | undefined;
  const groups = groupsFrom(source)
    .map((group) => {
      const key = text(group.grupo) || "outros";
      const items = Array.isArray(group.itens) ? group.itens as AnyRecord[] : [];
      const lines: InvoiceLine[] = [];
      for (const item of items) {
        const quantity = num(item.qtde);
        const furniture = recordedFurniturePalletQty(item);
        const linePallets = furniture === undefined ? undefined : { group: key, furniture, total: quantity };
        if (linePallets) pallets = linePallets;
        if (quantity > 0) lines.push({
          item: text(item.item) || "Serviço",
          unidade: text(item.unidade),
          qtde: quantity,
          valorUnit: num(item.valor_unit),
          total: num(item.total),
          adValorem: isAdValoremLine(item, key),
          ...(linePallets && { pallets: linePallets }),
        });
      }
      return {
        key,
        label: groupLabel(key, group.label),
        total: lines.reduce((sum, line) => sum + cents(line.total), 0) / 100,
        lines,
      };
    })
    .filter((group) => group.lines.length > 0)
    // Ad Valorem fecha a fatura, depois dos serviços.
    .sort(
      (left, right) =>
        Number(left.lines.every((line) => line.adValorem)) -
        Number(right.lines.every((line) => line.adValorem)),
    );

  // Algumas competências importadas guardaram o valor fechado sem as linhas.
  const total = typeof source.total_cents === "number" && Number.isSafeInteger(source.total_cents)
    ? source.total_cents / 100
    : typeof source.total === "number" && Number.isFinite(source.total)
      ? source.total
      : groups.reduce((sum, group) => sum + cents(group.total), 0) / 100;
  return { groups, total, ...(pallets && { pallets }) };
}
