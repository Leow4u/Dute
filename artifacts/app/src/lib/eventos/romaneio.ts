import { nomeComTamanho } from "@workspace/dominio";

import { folhaDoRomaneio, type FolhaDoRomaneio } from "../warehouse-ops/romaneio";
import type { VolumeDoPedido } from "../warehouse-ops/volumes-do-pedido";
import type { EdicaoView } from "./tipos";

export type EstadoDoRomaneioDoEvento = "carregando" | "nao_encontrada" | "erro" | "sem_pedido" | "em_separacao" | "pronto";

/** A cópia pública gravada na edição quando a separação termina. */
export function volumesDaEdicao(pedido: EdicaoView["pedido"]): VolumeDoPedido[] {
  return (pedido?.volumes ?? []).map((volume) => {
    const itens = volume.itens.map((item) => ({
      nome: nomeComTamanho({ nome: item.product_name, codigo: item.client_item_code, tamanho: item.size }),
      codigo: item.client_item_code ?? "",
      quantidade: item.quantidade,
      ...(item.size ? { tamanho: item.size } : {}),
    }));
    return {
      id: `vol_${volume.numero}`,
      numero: volume.numero,
      aberto: false,
      caixa: null,
      unidades: itens.length ? itens.reduce((total, item) => total + item.quantidade, 0) : volume.unidades,
      pesoKg: volume.peso_kg,
      fechadoEm: null,
      itens,
    };
  });
}

export function folhaDoRomaneioDaEdicao(edicao: EdicaoView, cliente: string): FolhaDoRomaneio | null {
  const { pedido } = edicao;
  if (!pedido?.volumes.length) return null;
  const entrega = edicao.cronograma.find((momento) => momento.tipo === "entrega_no_local")?.previsto;
  const data = entrega?.data.split("-").reverse().join("/");
  return {
    ...folhaDoRomaneio({
      numero: pedido.order_number ?? pedido.request_number ?? "",
      cliente,
      destino: [edicao.onde.local, edicao.onde.endereco].filter(Boolean).join(" · "),
      lacre: pedido.lacre,
      separadoDe: pedido.separado_em,
      separadoAte: pedido.separado_em,
      volumes: volumesDaEdicao(pedido),
    }),
    // O previsto já é uma data e uma hora locais da edição.
    paraQuando: data ? [data, entrega?.hora].filter(Boolean).join(" ") : "",
  };
}

export function estadoDoRomaneioDaEdicao(edicao: EdicaoView | null | undefined, erro: boolean): EstadoDoRomaneioDoEvento {
  if (edicao === null) return "nao_encontrada";
  if (!edicao) return erro ? "erro" : "carregando";
  if (!edicao.pedido) return "sem_pedido";
  return edicao.pedido.volumes.length ? "pronto" : "em_separacao";
}
