import { formatarReais, ROTULO_DO_MOMENTO, type StatusDaEdicao, type TipoDeMomento } from "@workspace/dominio";

import { canSeeCatalogPrice } from "../permissions";
import { cronogramaDasLinhas, formatarDia, formatarInstante, linhasDoFormulario, periodoDaEdicao } from "./cronograma";
import { resumoDosItens } from "./itens";
import type { ValorDoPreco } from "./proposta";
import type { EdicaoView, FeitoDoMomentoView, FotoView, MomentoPrevisto, MomentoView, PrecoView, RegistrarMomento } from "./tipos";

/**
 * A ficha da edição na Armazenagem (docs/superpowers/specs/2026-11-26-eventos-design.md,
 * "As telas › Armazenagem"; prancha docs/mockups/EventosWmsFicha.dc.html;
 * eventos, parte 8): a edição momento a momento, com o previsto pelo cliente
 * e o feito pela Dutelog, o que falta para fechar, o histórico e o que cada
 * diálogo manda às callables. Regras puras; as datas na hora de São Paulo.
 * O nome, o caminho e a recusa do arquivo ficam em `./arquivos`.
 */

export type AcaoDaLinha = "registrar" | "registrar_fim" | "registrar_retorno" | "editar" | "editar_separar_ate" | "ver_pedido" | "fechar";

export type LinhaDaFicha = {
  id: string;
  titulo: string;
  previsto: string | null;
  feito: string | null;
  quem: string | null;
  dado: string | null;
  valor: string | null;
  /** As fotos do momento; 0 nas linhas sem momento. */
  fotos: number;
  /** O "Separar até 26/01" do pedido confirmado, na coluna das fotos (como a prancha). */
  prazo: string | null;
  acao: AcaoDaLinha | null;
  momento_id: string | null;
  /** O momento atual: começado, com o fim previsto e ainda sem o fim, na edição de confirmado a retornado. */
  emCurso: boolean;
};

/** O evento de auditoria como a ficha o lê de `events`. */
export type EventoLido = { id: string; type: string; title: string; occurred_at: string; actor: { name: string | null } };

export type LinhaDoHistorico = { id: string; titulo: string; linha: string };

const NUMERO = new Intl.NumberFormat("pt-BR");
const COORDENACAO = ["owner", "admin", "interno"];
/** De confirmado a retornado: a janela do registro, das fotos e da equipe no servidor. */
const JANELA_DO_REGISTRO: readonly StatusDaEdicao[] = ["confirmado", "separado", "no_evento", "retornado"];
/** O separar até se edita em confirmado e separado (o patch da coordenação). */
const JANELA_DO_SEPARAR_ATE: readonly StatusDaEdicao[] = ["confirmado", "separado"];

const ehCoordenacao = (papel: string | null | undefined) => COORDENACAO.includes(String(papel ?? ""));

/** A ficha registra de confirmado a retornado. */
export function janelaDoRegistro(status: StatusDaEdicao): boolean {
  return JANELA_DO_REGISTRO.includes(status);
}

/** O link da agenda e de Pedidos. */
export function hrefDaFicha(id: string): string {
  return `/eventos/edicao?id=${encodeURIComponent(id)}`;
}

/** O nome do momento: o rótulo do outro, ou o do tipo. */
export function tituloDoMomento(momento: Pick<MomentoView, "tipo" | "rotulo">): string {
  return momento.tipo === "outro" ? momento.rotulo?.trim() || ROTULO_DO_MOMENTO.outro : ROTULO_DO_MOMENTO[momento.tipo];
}

/** "previsto 28/01 05:00 · Faria Lima", "previsto 28/01 10:00 às 19:00"; sem a hora, só o dia ("previsto 28/01 até 19:00"). */
export function textoDoPrevisto(momento: Pick<MomentoView, "previsto">): string {
  const { data, hora, ate, local } = momento.previsto;
  let texto = `previsto ${formatarDia(data)}`;
  if (hora) texto += ` ${hora}`;
  if (ate) texto += hora ? ` às ${ate}` : ` até ${ate}`;
  if (local) texto += ` · ${local}`;
  return texto;
}

/** "28/01 10:05" na hora de São Paulo, e "10:05" para comparar o dia. */
function partes(iso: string): { dia: string; hora: string } | null {
  const texto = formatarInstante(iso);
  if (!texto) return null;
  const [dia, hora] = texto.split(" ");
  return { dia: dia ?? "", hora: hora ?? "" };
}

/** "28/01 10:05 às 18:40" (o fim no mesmo dia), "começou 29/01 08:00" (sem fim, quando ele está previsto) ou "28/01 05:10". */
export function textoDoFeito(feito: FeitoDoMomentoView | null | undefined, comFimPrevisto = true): string | null {
  if (!feito) return null;
  const inicio = partes(feito.inicio);
  if (!inicio) return null;
  if (feito.fim) {
    const fim = partes(feito.fim);
    if (fim) return `${inicio.dia} ${inicio.hora} às ${fim.dia === inicio.dia ? fim.hora : `${fim.dia} ${fim.hora}`}`;
  }
  return comFimPrevisto ? `começou ${inicio.dia} ${inicio.hora}` : `${inicio.dia} ${inicio.hora}`;
}

/** null, "1 foto", "6 fotos". */
export function textoDasFotos(quantas: number): string | null {
  if (quantas <= 0) return null;
  return quantas === 1 ? "1 foto" : `${NUMERO.format(quantas)} fotos`;
}

/** O momento tem fim: o previsto com `ate`, ou o outro. */
export function temFim(momento: MomentoView): boolean {
  return Boolean(momento.previsto.ate) || momento.tipo === "outro";
}

/**
 * A ação do momento na ficha, para quem opera e de confirmado a retornado: o
 * retorno se registra no bloco dele, só no evento (parte 9), e não se corrige
 * pela linha; sem feito, registrar; com o início e o fim previsto, registrar o
 * fim; o resto, editar (a correção).
 */
export function acaoDoMomento(momento: MomentoView, status: StatusDaEdicao, opera: boolean): AcaoDaLinha | null {
  if (!opera || !janelaDoRegistro(status)) return null;
  if (momento.tipo === "retorno_ao_estoque") return status === "no_evento" ? "registrar_retorno" : null;
  if (!momento.feito) return "registrar";
  if (!momento.feito.fim && temFim(momento)) return "registrar_fim";
  return "editar";
}

export function fotosPorMomento(fotos: readonly Pick<FotoView, "momento_id">[]): Map<string, number> {
  const contagem = new Map<string, number>();
  for (const foto of fotos) {
    if (!foto.momento_id) continue;
    contagem.set(foto.momento_id, (contagem.get(foto.momento_id) ?? 0) + 1);
  }
  return contagem;
}

/** Os nomes do que falta, na ordem dos tipos, e o artigo do singular. */
const FALTA: Record<Exclude<TipoDeMomento, "outro">, { nome: string; artigo: string }> = {
  coleta_no_cliente: { nome: "coleta", artigo: "a" },
  entrega_no_local: { nome: "entrega no local", artigo: "a" },
  montagem: { nome: "montagem", artigo: "a" },
  evento: { nome: "evento", artigo: "o" },
  desmontagem: { nome: "desmontagem", artigo: "a" },
  retorno_ao_estoque: { nome: "retorno", artigo: "o" },
  entrega_de_volta: { nome: "entrega de volta", artigo: "a" },
};

/**
 * O que falta para fechar a edição: os momentos sem feito ("Faltam
 * desmontagem, retorno e entrega de volta", "Falta a entrega de volta"); null
 * com tudo registrado. Só na edição retornada entram as fotos do retorno e
 * o preço, quando já lido por quem pode vê-lo.
 */
export function oQueFalta(edicao: Pick<EdicaoView, "status" | "cronograma" | "fotos">, preco?: PrecoView | null): string | null {
  const faltam: { nome: string; artigo: string; plural?: boolean; comArtigoNaLista?: boolean }[] = edicao.cronograma
    .filter((momento) => !momento.feito)
    .map((momento) => (momento.tipo === "outro" ? { nome: tituloDoMomento(momento), artigo: "" } : FALTA[momento.tipo]));
  if (edicao.status === "retornado") {
    if (preco !== undefined && preco?.fechado_cents == null) faltam.push({ nome: "preço fechado", artigo: "o", comArtigoNaLista: true });
    const retorno = edicao.cronograma.find((momento) => momento.tipo === "retorno_ao_estoque" && momento.feito);
    if (retorno && !edicao.fotos.some((foto) => foto.momento_id === retorno.id)) faltam.push({ nome: "fotos do retorno", artigo: "as", plural: true, comArtigoNaLista: true });
  }
  if (!faltam.length) return null;
  const nomes = faltam.map((item) => (faltam.length === 1 || item.comArtigoNaLista) && item.artigo ? `${item.artigo} ${item.nome}` : item.nome);
  if (faltam.length === 1) return `${faltam[0].plural ? "Faltam" : "Falta"} ${nomes[0]}`;
  return `Faltam ${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]}`;
}

/** A equipe numa linha: "Rafael, Marcos e 2 do cliente". */
function equipeNumaLinha(edicao: EdicaoView): string | null {
  const partesDaEquipe = [edicao.equipe.estoquistas?.trim() || null, edicao.equipe.do_cliente?.trim() ? `${edicao.equipe.do_cliente.trim()} do cliente` : null];
  const presentes = partesDaEquipe.filter((parte): parte is string => Boolean(parte));
  return presentes.length ? presentes.join(" e ") : null;
}

/** O dado de cada momento: a coleta com a quantidade, a entrega com o comprovante, a equipe na montagem e no evento. */
function dadoDoMomento(edicao: EdicaoView, momento: MomentoView): string | null {
  switch (momento.tipo) {
    case "coleta_no_cliente":
      return edicao.coleta.quantidade > 0 ? `${NUMERO.format(edicao.coleta.quantidade)} produtos` : null;
    case "entrega_no_local":
      return edicao.pedido?.comprovante ? "Comprovante de entrega" : null;
    case "montagem":
    case "evento":
      return equipeNumaLinha(edicao);
    default:
      return null;
  }
}

/** "PED-0007 · 100 itens · 2.000 peças". */
function dadoDoPedido(edicao: EdicaoView): string | null {
  const numero = edicao.pedido?.order_number ?? edicao.pedido?.request_number ?? null;
  const itens = edicao.itens.length ? resumoDosItens(edicao.itens) : null;
  const partesDoPedido = [numero, itens].filter((parte): parte is string => Boolean(parte));
  return partesDoPedido.length ? partesDoPedido.join(" · ") : null;
}

/** "38 volumes · lacre 88412". */
function dadoDoSeparado(edicao: EdicaoView): string | null {
  const pedido = edicao.pedido;
  if (!pedido?.separado_em) return null;
  const volumes = pedido.volumes_total ?? (pedido.volumes.length || null);
  const partesDoSeparado = [volumes ? `${NUMERO.format(volumes)} ${volumes === 1 ? "volume" : "volumes"}` : null, pedido.lacre ? `lacre ${pedido.lacre}` : null];
  const presentes = partesDoSeparado.filter((parte): parte is string => Boolean(parte));
  return presentes.length ? presentes.join(" · ") : null;
}

/**
 * As linhas da ficha, na ordem da prancha: com pedido, "Pedido enviado" (em
 * enviado: o número da solicitação, sem feito e sem ação) ou "Pedido
 * confirmado" (de confirmado em diante; o "Editar" do separar até só para a
 * coordenação, em confirmado e separado); com o pedido aprovado, "Separado";
 * um por momento do cronograma; e "Fechar a edição", com o que falta.
 */
export function linhasDaFicha(edicao: EdicaoView, papel: string | null | undefined, preco?: PrecoView | null): LinhaDaFicha[] {
  const opera = ["owner", "admin", "interno", "wms"].includes(String(papel ?? ""));
  const precoVisivel = canSeeCatalogPrice(papel) ? preco : undefined;
  const valor = precoFormatado(precoVisivel);
  const linhas: LinhaDaFicha[] = [];
  const vazia = { previsto: null, feito: null, quem: null, dado: null, valor: null, fotos: 0, prazo: null, acao: null, momento_id: null, emCurso: false } as const;
  if (edicao.pedido && edicao.status !== "rascunho") {
    if (edicao.status === "enviado") {
      linhas.push({ ...vazia, id: "pedido", titulo: "Pedido enviado", dado: edicao.pedido.request_number ?? null });
    } else {
      linhas.push({
        ...vazia,
        id: "pedido",
        titulo: valor ? "Pedido confirmado e preço fechado" : "Pedido confirmado",
        valor: valor && precoVisivel?.documentos.length ? `${valor} · proposta anexa` : valor,
        dado: dadoDoPedido(edicao),
        feito: edicao.confirmada_em ? formatarInstante(edicao.confirmada_em) || null : null,
        prazo: edicao.separar_ate ? `Separar até ${formatarDia(edicao.separar_ate)}` : null,
        acao: ehCoordenacao(papel) && JANELA_DO_SEPARAR_ATE.includes(edicao.status) ? "editar_separar_ate" : null,
      });
    }
    if (edicao.pedido.order_id && edicao.status !== "enviado") {
      linhas.push({
        ...vazia,
        id: "separado",
        titulo: "Separado",
        previsto: "no armazém",
        feito: edicao.pedido.separado_em ? formatarInstante(edicao.pedido.separado_em) || null : null,
        dado: dadoDoSeparado(edicao),
        // A edição cancelada não leva ao pedido: ele não está mais em Pedidos.
        acao: edicao.status === "cancelado" ? null : "ver_pedido",
      });
    }
  }
  const fotos = fotosPorMomento(edicao.fotos);
  for (const momento of edicao.cronograma) {
    linhas.push({
      id: momento.id,
      titulo: tituloDoMomento(momento),
      previsto: textoDoPrevisto(momento),
      feito: textoDoFeito(momento.feito, temFim(momento)),
      quem: momento.feito?.registrado_por?.name ?? null,
      dado: dadoDoMomento(edicao, momento),
      valor: null,
      fotos: fotos.get(momento.id) ?? 0,
      prazo: null,
      acao: acaoDoMomento(momento, edicao.status, opera),
      momento_id: momento.id,
      // Na fechada e na cancelada, nada está acontecendo.
      emCurso: janelaDoRegistro(edicao.status) && Boolean(momento.feito && !momento.feito.fim && temFim(momento)),
    });
  }
  linhas.push({ ...vazia, id: "fechar", titulo: "Fechar a edição", previsto: "vira história", dado: oQueFalta(edicao, precoVisivel), acao: edicao.status === "retornado" && ehCoordenacao(papel) ? "fechar" : null });
  return linhas;
}

/** O previsto e onde se editam pela coordenação em enviado e confirmado (o patch dela). */
export function podeEditarPrevisto(papel: string | null | undefined, status: StatusDaEdicao): boolean {
  return ehCoordenacao(papel) && (status === "enviado" || status === "confirmado");
}

/** A foto anexada por engano sai só pela coordenação, de confirmado a retornado (decisão 16 da spec). */
export function podeRetirarFoto(papel: string | null | undefined, status: StatusDaEdicao): boolean {
  return ehCoordenacao(papel) && janelaDoRegistro(status);
}

/**
 * "foto 2 de Montagem": a posição da foto entre as do mesmo momento, na ordem
 * de `fotos`, com o nome do momento. A foto que não está na edição, e a sem
 * momento no cronograma, não têm rótulo (e ficam sem o botão de retirar).
 */
export function rotuloDaFoto(edicao: Pick<EdicaoView, "cronograma" | "fotos">, fotoId: string): string | null {
  const foto = edicao.fotos.find((item) => item.id === fotoId);
  if (!foto?.momento_id) return null;
  const momento = edicao.cronograma.find((item) => item.id === foto.momento_id);
  if (!momento) return null;
  const posicao = edicao.fotos.filter((item) => item.momento_id === foto.momento_id).findIndex((item) => item.id === fotoId) + 1;
  return `foto ${posicao} de ${tituloDoMomento(momento)}`;
}

/** "BTG Pactual · edição 2027 · 28 e 29/01 · Hotel Unique · PED-0007 separado · lacre 88412". */
export function subtituloDaFicha(edicao: EdicaoView, nomeDoCliente: string, preco?: PrecoView | null): string {
  const periodo = periodoDaEdicao(edicao.cronograma)?.replace(/\/\d{4}$/, "") ?? null;
  const numero = edicao.pedido?.order_number ?? edicao.pedido?.request_number ?? null;
  const pedido = numero ? (edicao.pedido?.separado_em ? `${numero} separado` : numero) : null;
  return [
    nomeDoCliente.trim() || edicao.customer_code,
    edicao.label ? `edição ${edicao.label}` : null,
    periodo,
    edicao.onde.local,
    pedido,
    edicao.pedido?.separado_em && edicao.pedido.lacre ? `lacre ${edicao.pedido.lacre}` : null,
    precoFormatado(preco),
  ]
    .filter((parte): parte is string => Boolean(parte))
    .join(" · ");
}

/** Os eventos da edição, do mais novo ao mais antigo, um por linha: "Guilherme · 29/01 08:02". */
export function historicoDaEdicao(events: readonly EventoLido[], leValores = false): LinhaDoHistorico[] {
  return events.filter((evento) => leValores || evento.type !== "evento.preco_fechado")
    .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at))
    .map((evento) => {
      const quando = formatarInstante(evento.occurred_at);
      const quem = evento.actor.name?.trim() || null;
      return { id: evento.id, titulo: evento.title, linha: [quem, quando || null].filter(Boolean).join(" · ") };
    });
}

// ------------------------------------------------------------- os diálogos

export function precoFormatado(preco?: PrecoView | null): string | null {
  return preco?.fechado_cents == null ? null : formatarReais(preco.fechado_cents);
}

const DIA_COM_ANO = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric" });

export function fechadoPor(preco: PrecoView): string | null {
  const instante = preco.fechado_em ? new Date(preco.fechado_em) : null;
  const dia = instante && Number.isFinite(instante.getTime()) ? DIA_COM_ANO.format(instante) : null;
  return [preco.fechado_por?.name, dia].filter(Boolean).join(" · ") || null;
}

export function podeFecharPreco(papel: string | null | undefined, status: StatusDaEdicao): boolean {
  return canSeeCatalogPrice(papel) && janelaDoRegistro(status);
}

export function formDoPreco(preco?: PrecoView | null): ValorDoPreco {
  return { preco: precoFormatado(preco) ?? "", cobre: preco?.fechado_observacao ?? "", proposta: null };
}

/** Os instantes da tela: o campo `datetime-local` em São Paulo (sem horário de verão desde 2019). */
const FUSO = "-03:00";

/** "2027-01-28T10:05" → "2027-01-28T10:05:00-03:00"; o vazio, null. */
export function instanteDoCampo(valor: string): string | null {
  const texto = valor.trim();
  return texto ? `${texto}:00${FUSO}` : null;
}

/** O instante gravado no campo `datetime-local`, na hora de São Paulo. */
export function campoDoInstante(iso: string | null | undefined): string {
  if (!iso) return "";
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return "";
  return new Date(data.getTime() - 3 * 60 * 60 * 1000).toISOString().slice(0, 16);
}

export type ModoDoRegistro = "registrar" | "registrar_fim" | "corrigir" | "entrega";

/** A entrega no local com pedido: a hora vem da entrega do pedido. */
export function entregaDoPedido(edicao: EdicaoView, momento: MomentoView): boolean {
  return momento.tipo === "entrega_no_local" && Boolean(edicao.pedido?.order_id);
}

/** O modo do diálogo pela ação: a entrega do pedido ainda não entregue pede quem levou; o Editar é a correção. */
export function modoDaAcao(edicao: EdicaoView, momento: MomentoView, acao: "registrar" | "registrar_fim" | "editar"): ModoDoRegistro {
  if (acao === "editar") return "corrigir";
  if (acao === "registrar_fim") return "registrar_fim";
  return entregaDoPedido(edicao, momento) && !edicao.pedido?.entregue_em ? "entrega" : "registrar";
}

export type FormDoRegistro = {
  modo: ModoDoRegistro;
  momento_id: string;
  /** A hora veio do pedido ou do retorno: só a observação se corrige. */
  soObservacao: boolean;
  inicio: string;
  fim: string;
  observacao: string;
  quem_levou: string;
  placa: string;
  quem_recebeu: string;
};

/** O formulário do diálogo: a correção abre com o feito; o resto, vazio. */
export function formDoRegistro(edicao: EdicaoView, momento: MomentoView, modo: ModoDoRegistro): FormDoRegistro {
  const feito = modo === "corrigir" ? momento.feito : null;
  return {
    modo,
    momento_id: momento.id,
    soObservacao: Boolean(feito && feito.origem !== "registro"),
    inicio: feito && feito.origem === "registro" ? campoDoInstante(feito.inicio) : "",
    fim: feito && feito.origem === "registro" ? campoDoInstante(feito.fim) : "",
    observacao: feito?.observacao ?? "",
    quem_levou: "",
    placa: "",
    quem_recebeu: "",
  };
}

/**
 * O que o diálogo manda a registerEventMoment, sem campo vazio: registrar
 * leva o início (o fim e a observação só preenchidos); registrar o fim, o fim;
 * a correção leva a versão, o que está no formulário (a observação vazia
 * apaga) e, na hora que veio do pedido, só a observação; a entrega do pedido,
 * quem levou e a placa, sem início.
 */
export function pedidoDoRegistro(edicao: EdicaoView, form: FormDoRegistro, chave: string): RegistrarMomento {
  const base = { edition_id: edicao.id, momento_id: form.momento_id };
  const observacao = form.observacao.trim();
  const inicio = instanteDoCampo(form.inicio);
  const fim = instanteDoCampo(form.fim);
  switch (form.modo) {
    case "registrar":
      return { ...base, ...(inicio ? { inicio } : {}), ...(fim ? { fim } : {}), ...(observacao ? { observacao } : {}), idempotency_key: chave };
    case "registrar_fim":
      return { ...base, ...(fim ? { fim } : {}), ...(observacao ? { observacao } : {}), idempotency_key: chave };
    case "entrega": {
      const quemRecebeu = form.quem_recebeu.trim();
      return {
        ...base,
        entrega: { quem_levou: form.quem_levou.trim(), placa: form.placa.trim(), ...(quemRecebeu ? { quem_recebeu: quemRecebeu } : {}) },
        ...(observacao ? { observacao } : {}),
        idempotency_key: chave,
      };
    }
    case "corrigir":
      return {
        ...base,
        ...(!form.soObservacao && inicio ? { inicio } : {}),
        ...(!form.soObservacao && fim ? { fim } : {}),
        observacao,
        corrigir: true,
        expected_edicao: edicao.edicao,
        idempotency_key: chave,
      };
  }
}

export type PrevistoDoFormulario = { data: string; hora: string; ate: string; local: string; observacao: string };

/** O previsto do momento no formulário do "Editar". */
export function previstoDoFormulario(momento: MomentoView): PrevistoDoFormulario {
  return {
    data: momento.previsto.data ?? "",
    hora: momento.previsto.hora ?? "",
    ate: momento.previsto.ate ?? "",
    local: momento.previsto.local ?? "",
    observacao: momento.previsto.observacao ?? "",
  };
}

/**
 * O cronograma do "Editar" do previsto: o inteiro, como foi lido, com o id de
 * cada momento e só a linha dele mudada (o servidor funde por id e mantém o
 * feito). A hora vazia vai null, em qualquer momento; a da entrega no local o
 * servidor recusa.
 */
export function cronogramaComPrevisto(edicao: EdicaoView, momentoId: string, previsto: PrevistoDoFormulario): MomentoPrevisto[] {
  const linhas = linhasDoFormulario(edicao.cronograma).map((linha) => (linha.id === momentoId ? { ...linha, ...previsto } : linha));
  return cronogramaDasLinhas(linhas);
}
