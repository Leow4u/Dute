import { formatarReais } from "@workspace/dominio";

import { formatarDia, formatarInstante } from "./cronograma";
import { tituloDoMomento } from "./ficha";
import { hrefDoRomaneioDaEdicao } from "./navegacao";
import type { EdicaoView, FotoView, PrecoView } from "./tipos";

export const FOTOS_A_VISTA = 6;
const DATA = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric" });

function dataDoRegistro(iso: string | null): string | null {
  if (!iso) return null;
  const data = new Date(iso);
  return Number.isNaN(data.getTime()) ? null : DATA.format(data);
}

export function precoDoPortal(preco: PrecoView | null) {
  return {
    fechado: preco?.fechado_cents == null ? null : formatarReais(preco.fechado_cents),
    cobre: preco?.fechado_observacao ?? null,
    fechadoEm: dataDoRegistro(preco?.fechado_em ?? null),
    valorDeclarado: preco?.valor_declarado_cents == null ? null : formatarReais(preco.valor_declarado_cents),
    proposta: preco?.documentos.at(-1) ?? null,
  };
}

type GrupoDeFotos = { id: string; nome: string; dia: string | null; fotos: FotoView[] };

/** Mantém a ordem do cronograma e inclui fotos antigas sem momento. */
export function gruposDeFotosDoPortal(edicao: EdicaoView): GrupoDeFotos[] {
  const grupos = new Map<string, GrupoDeFotos>();
  for (const momento of edicao.cronograma) {
    grupos.set(momento.id, {
      id: momento.id, nome: tituloDoMomento(momento),
      dia: momento.feito?.inicio ? dataDoRegistro(momento.feito.inicio)?.slice(0, 5) ?? null : formatarDia(momento.previsto.data),
      fotos: [],
    });
  }
  const semMomento: GrupoDeFotos = { id: "sem-momento", nome: "Outras fotos", dia: null, fotos: [] };
  for (const foto of edicao.fotos) (grupos.get(foto.momento_id ?? "") ?? semMomento).fotos.push(foto);
  return [...grupos.values(), semMomento].filter((grupo) => grupo.fotos.length > 0);
}

export type DocumentoNoPortal = { chave: string; titulo: string; detalhe: string; caminho?: string; href?: string };

export function documentosDaEdicao(edicao: EdicaoView, preco: PrecoView | null): DocumentoNoPortal[] {
  const momentos = new Map(edicao.cronograma.map((momento) => [momento.id, momento]));
  const linhas: DocumentoNoPortal[] = edicao.documentos.map((documento) => {
    const momento = momentos.get(documento.momento_id ?? "");
    return {
      chave: documento.caminho, titulo: documento.nome, caminho: documento.caminho,
      detalhe: [documento.origem === "cliente" ? "pelo cliente" : "pela Dutelog", momento && tituloDoMomento(momento), dataDoRegistro(documento.registrado_em)].filter(Boolean).join(" · "),
    };
  });
  for (const proposta of preco?.documentos ?? []) {
    linhas.push({ chave: proposta.caminho, titulo: `Proposta · ${proposta.nome}`, detalhe: dataDoRegistro(proposta.registrado_em) ?? "", caminho: proposta.caminho });
  }
  const pedido = edicao.pedido;
  if (pedido?.volumes.length) {
    const total = pedido.volumes.length;
    linhas.push({
      chave: "romaneio", titulo: ["Romaneio", pedido.order_number ?? pedido.request_number].filter(Boolean).join(" "),
      detalhe: [`${total} ${total === 1 ? "volume" : "volumes"}`, pedido.lacre && `lacre ${pedido.lacre}`].filter(Boolean).join(" · "),
      href: hrefDoRomaneioDaEdicao(edicao.id),
    });
  }
  const entregaAnexada = edicao.documentos.some((doc) => doc.origem === "dutelog" && momentos.get(doc.momento_id ?? "")?.tipo === "entrega_no_local");
  if (pedido?.comprovante && !entregaAnexada) {
    linhas.push({ chave: "comprovante", titulo: "Comprovante de entrega", detalhe: [pedido.comprovante, pedido.entregue_em && formatarInstante(pedido.entregue_em)].filter(Boolean).join(" · ") });
  }
  return linhas;
}
