import { AvisoDaEdicao } from "@/features/eventos/aviso-da-reserva";
import { ImpactoDoRetorno } from "@/features/eventos/impacto-do-retorno";
import { useState, type ReactNode } from "react";
import { ArrowLeft, Camera, Check, FileText, Paperclip, Trash2 } from "lucide-react";
import { Link } from "wouter";
import { ROTULO_DO_STATUS, edicaoAberta } from "@workspace/dominio";

import { Button } from "@/components/ui/button";
import { CarregandoNaRegiao } from "@/components/ui/carregando-na-regiao";
import { FaixaAoVivo, FalhaAoVivo } from "@/components/ui/erro-na-leitura";
import { LeituraPendenteNaRegiao } from "@/components/ui/leitura-pendente";
import { PageHeader } from "@/components/ui/page-header";
import { BotaoDeArquivo } from "@/features/eventos/botao-de-arquivo";
import { RetornoDaEdicao, type PropsDoRetorno } from "@/features/eventos/retorno-da-edicao";
import {
  fechadoPor,
  janelaDoRegistro,
  linhasDaFicha,
  podeEditarPrevisto,
  podeFecharPreco,
  precoFormatado,
  rotuloDaFoto,
  subtituloDaFicha,
  textoDasFotos,
  type LinhaDaFicha,
  type LinhaDoHistorico,
} from "@/lib/eventos/ficha";
import type { LeituraPendente } from "@/lib/carregando/leitura-pendente";
import type { DocumentoView, EdicaoView, PrecoView } from "@/lib/eventos/tipos";
import { canSeeCatalogPrice } from "@/lib/permissions";
import type { NovaTentativa } from "@/lib/operacao/leitura";
import { cn } from "@/lib/utils";
import { hrefDoRomaneio } from "@/lib/warehouse-ops/romaneio";
import { hrefDaBancada } from "@/lib/warehouse-ops/separacao";

import { TOM_DO_SELO } from "./eventos-view";

/**
 * Armazenagem › Eventos › a ficha da edição (docs/superpowers/specs/2026-11-26-eventos-design.md,
 * "As telas › Armazenagem"; prancha docs/mockups/EventosWmsFicha.dc.html;
 * eventos, parte 8): a edição momento a momento, com o previsto pelo cliente
 * e o feito pela Dutelog, as fotos, os documentos, a equipe, onde e o
 * histórico. As ações seguem o status, como no servidor: "Anexar" em toda
 * edição aberta (a única em rascunho); em enviado, também os "Editar" do
 * previsto e de onde (a coordenação); de confirmado a retornado, também o
 * registro dos momentos, as fotos e a equipe; no evento, também o retorno ao
 * estoque (parte 9), no bloco abaixo dos momentos, que retornada ou fechada
 * mostra o que voltou; fechada ou cancelada, nenhuma. O suporte só lê. Sem legenda: só rótulos, dados e ações. Os dados e as
 * ações chegam por props (pages/evento.tsx); os diálogos, pelo `dialogo`.
 */

export type AcaoDaFicha =
  | { tipo: "registrar" | "registrar_fim" | "editar_feito" | "editar_previsto"; momento_id: string }
  | { tipo: "registrar_momento" | "registrar_retorno" | "editar_separar_ate" | "editar_onde" | "editar_equipe" | "fechar_preco" | "fechar_edicao" };

export type FotoNaFicha = { id: string; momento: string; url: string | null };

export type EstadoDaFicha =
  | { fase: "carregando" }
  | { fase: "falha" }
  | { fase: "nao_encontrada" }
  | {
      fase: "pronta";
      edicao: EdicaoView;
      cliente: string;
      historico: LinhaDoHistorico[];
      /** O histórico que ainda não leu (lendo, ou a falha): no lugar dele, a espera ou a falha, nunca o vazio. */
      historicoPendente?: LeituraPendente;
      fotos: FotoNaFicha[];
    };

export type PropsDaFicha = {
  estado: EstadoDaFicha;
  /** A nova tentativa e a falta das leituras ao vivo (a edição e o histórico). */
  leitura: NovaTentativa;
  papel: string | null;
  /** Quem opera o armazém (owner, admin, interno e wms); o suporte, não. */
  opera: boolean;
  onAcao: (acao: AcaoDaFicha) => void;
  /** As fotos escolhidas pelo "Adicionar fotos" ou pelo "Adicionar": a página pergunta o momento. */
  onFotos: (arquivos: File[]) => void;
  onAnexar: (arquivo: File) => void;
  onAbrirDocumento: (documento: Pick<DocumentoView, "caminho">) => void;
  preco?: PrecoView | null;
  precoPendente?: LeituraPendente;
  /** A coordenação retira a foto anexada por engano: cada miniatura com rótulo ganha o botão. */
  retiraFoto: boolean;
  onRetirarFoto: (foto_id: string) => void;
  /** O progresso das fotos e do documento que sobem. */
  envio?: ReactNode;
  /** O diálogo aberto, montado pela página. */
  dialogo?: ReactNode;
  /**
   * O bloco do retorno ao estoque (parte 9): null de rascunho a separado e na
   * cancelada; no evento, retornada e fechada, o registro e as fotos dele.
   */
  retorno: PropsDoRetorno | null;
};

const FOTOS_A_VISTA = 6;
const SEM_VALOR = "—";

/** O seletor do "Adicionar" das Fotos: o foco volta a ele quando a foto retirada sai da tela. */
export const ID_DO_ADICIONAR_FOTOS = "ficha-fotos-adicionar";

function Selo({ edicao }: { edicao: EdicaoView }) {
  return (
    <span className={cn("inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-md border px-2 text-xs font-bold", TOM_DO_SELO[edicao.status])}>
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {ROTULO_DO_STATUS[edicao.status]}
    </span>
  );
}

function Cartao({ titulo, contagem, acao, children }: { titulo: string; contagem?: string; acao?: ReactNode; children: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex items-center gap-3 border-b border-border bg-muted/40 px-4 py-3 md:px-5">
        <h2 className="min-w-0 flex-1 text-base font-extrabold text-foreground">
          {titulo}
          {contagem ? <span className="ml-2 text-sm font-semibold text-muted-foreground">{contagem}</span> : null}
        </h2>
        {acao}
      </div>
      {children}
    </section>
  );
}

function Valor({ children }: { children: ReactNode }) {
  return <>{children ?? SEM_VALOR}</>;
}

/** O par rótulo e dado dos blocos da coluna da direita. */
function Pares({ pares }: { pares: Array<[string, ReactNode]> }) {
  return (
    <dl className="flex flex-col gap-2 px-4 py-3 text-sm md:px-5">
      {pares.map(([rotulo, valor]) => (
        <div key={rotulo} className="flex justify-between gap-3">
          <dt className="text-muted-foreground">{rotulo}</dt>
          <dd className="min-w-0 break-words text-right font-bold text-foreground">{(typeof valor === "string" ? valor.trim() : valor) || SEM_VALOR}</dd>
        </div>
      ))}
    </dl>
  );
}

const PEDIDO_NA_BANCADA = ["confirmado", "separado"];

/** As ações da linha: o registro, a correção, o "Editar" do previsto e, no separado, o romaneio e o pedido. */
function AcoesDaLinha({ linha, edicao, editaPrevisto, onAcao }: { linha: LinhaDaFicha; edicao: EdicaoView; editaPrevisto: boolean; onAcao: (acao: AcaoDaFicha) => void }) {
  const itens: ReactNode[] = [];
  const momento = linha.momento_id;
  const orderId = edicao.pedido?.order_id ?? null;
  if (linha.acao === "fechar") {
    itens.push(
      <Button key="fechar" type="button" size="sm" variant="outline" onClick={() => onAcao({ tipo: "fechar_edicao" })}>
        Fechar edição
      </Button>,
    );
  }
  if (linha.acao === "ver_pedido" && orderId) {
    if (edicao.pedido?.separado_em) {
      itens.push(
        <Button key="romaneio" asChild variant="outline" size="sm">
          <Link href={hrefDoRomaneio(orderId)}>Romaneio</Link>
        </Button>,
      );
    }
    // Depois da entrega o pedido sai da bancada: o "Ver pedido" vai só até separado.
    if (PEDIDO_NA_BANCADA.includes(edicao.status)) {
      itens.push(
        <Button key="ver" asChild variant="outline" size="sm">
          <Link href={hrefDaBancada(orderId)}>Ver pedido</Link>
        </Button>,
      );
    }
  }
  if (linha.acao === "editar_separar_ate") {
    itens.push(
      <Button key="separar" type="button" variant="outline" size="sm" aria-label="Editar o Separar até" onClick={() => onAcao({ tipo: "editar_separar_ate" })}>
        Editar
      </Button>,
    );
  }
  if (momento && editaPrevisto) {
    itens.push(
      <Button key="previsto" type="button" variant="outline" size="sm" aria-label={`Editar o previsto de ${linha.titulo}`} onClick={() => onAcao({ tipo: "editar_previsto", momento_id: momento })}>
        Editar
      </Button>,
    );
  }
  if (momento && linha.acao === "registrar") {
    itens.push(
      <Button key="registrar" type="button" size="sm" variant="outline" aria-label={`Registrar ${linha.titulo}`} onClick={() => onAcao({ tipo: "registrar", momento_id: momento })}>
        Registrar
      </Button>,
    );
  }
  if (momento && linha.acao === "registrar_retorno") {
    itens.push(
      <Button key="retorno" type="button" size="sm" variant="outline" onClick={() => onAcao({ tipo: "registrar_retorno" })}>
        Registrar retorno
      </Button>,
    );
  }
  if (momento && linha.acao === "registrar_fim") {
    itens.push(
      <Button key="fim" type="button" size="sm" variant="outline" aria-label={`Registrar fim de ${linha.titulo}`} onClick={() => onAcao({ tipo: "registrar_fim", momento_id: momento })}>
        Registrar fim
      </Button>,
    );
  }
  if (momento && linha.acao === "editar") {
    itens.push(
      <Button key="feito" type="button" size="sm" variant="outline" aria-label={`Editar ${linha.titulo}`} onClick={() => onAcao({ tipo: "editar_feito", momento_id: momento })}>
        Editar
      </Button>,
    );
  }
  // Sem ação, a coluna fica só no computador (a grade dele); no celular, a linha não ganha um vão.
  return <div className={cn("col-start-2 flex-wrap gap-2 lg:col-start-auto lg:flex lg:justify-end", itens.length ? "flex" : "hidden")}>{itens}</div>;
}

/** A coluna da linha abaixo do título: no celular, debaixo dele; a vazia (o "—") só no computador. */
function Coluna({ vazia, className, children }: { vazia: boolean; className: string; children: ReactNode }) {
  return <div className={cn("col-start-2 min-w-0 lg:col-start-auto lg:block", vazia && "hidden", className)}>{children}</div>;
}

/** A linha da edição, nas colunas da prancha: o passo, o título e o previsto, o feito e quem, o dado, as fotos e as ações. */
function LinhaDaFichaView({ linha, indice, edicao, editaPrevisto, onAcao }: { linha: LinhaDaFicha; indice: number; edicao: EdicaoView; editaPrevisto: boolean; onAcao: (acao: AcaoDaFicha) => void }) {
  // O começado com fim previsto ainda não terminou: é o momento atual, com o número em vermelho, e não o check.
  const feita = Boolean(linha.feito) && !linha.emCurso;
  const dado = linha.id === "pedido" ? linha.valor : linha.dado;
  const terceira = linha.prazo ?? textoDasFotos(linha.fotos);
  return (
    <li className="grid grid-cols-[1.75rem_minmax(0,1fr)] items-start gap-x-3 gap-y-1 border-t border-border px-4 py-3 first:border-t-0 md:px-5 lg:grid-cols-[1.75rem_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.8fr)_auto] lg:items-center">
      <span
        aria-hidden="true"
        className={cn(
          "inline-flex size-6 items-center justify-center rounded-full border text-xs font-extrabold",
          feita
            ? "border-success-soft-border bg-success-soft text-success-soft-foreground"
            : linha.emCurso
              ? "border-primary-fundo bg-primary text-primary-foreground ring-4 ring-primary/15"
              : "border-border bg-muted text-muted-foreground",
        )}
      >
        {feita ? <Check className="size-3.5" /> : indice + 1}
      </span>
      <div className="min-w-0">
        <h3 className="text-sm font-extrabold text-foreground">{linha.titulo}</h3>
        {linha.previsto ? <p className="text-xs font-semibold text-muted-foreground">{linha.previsto}</p> : null}
        {!linha.previsto && linha.dado && linha.id === "pedido" ? <p className="text-xs font-semibold text-muted-foreground">{linha.dado}</p> : null}
      </div>
      <Coluna vazia={!linha.feito && !linha.quem} className="text-sm font-bold tabular-nums text-foreground">
        <Valor>{linha.feito}</Valor>
        {linha.quem ? <p className="text-xs font-semibold text-muted-foreground">{linha.quem}</p> : null}
      </Coluna>
      <Coluna vazia={!dado} className="text-sm font-semibold text-foreground">
        <Valor>{dado}</Valor>
      </Coluna>
      <Coluna vazia={!terceira} className="text-sm font-semibold text-foreground">
        <Valor>{terceira}</Valor>
      </Coluna>
      <AcoesDaLinha linha={linha} edicao={edicao} editaPrevisto={editaPrevisto} onAcao={onAcao} />
    </li>
  );
}

function Cabecalho({ titulo, selo, descricao, acoes }: { titulo: ReactNode; selo?: ReactNode; descricao?: string; acoes?: ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <Button asChild variant="outline" size="icon" className="shrink-0">
        <Link href="/eventos">
          <ArrowLeft className="size-4" aria-hidden="true" />
          <span className="sr-only">Voltar a Eventos</span>
        </Link>
      </Button>
      <PageHeader
        className="min-w-0 flex-1"
        title={
          <span className="flex flex-wrap items-center gap-2">
            {titulo}
            {selo}
          </span>
        }
        description={descricao}
        actions={acoes}
      />
    </div>
  );
}

function Pronta({ props, estado }: { props: PropsDaFicha; estado: Extract<EstadoDaFicha, { fase: "pronta" }> }) {
  const { edicao, cliente, historico, historicoPendente, fotos } = estado;
  const { papel, opera, onAcao, onFotos, onAnexar, onAbrirDocumento, envio, leitura, retiraFoto, onRetirarFoto, retorno } = props;
  const [todasAsFotos, setTodasAsFotos] = useState(false);
  const aberta = edicaoAberta(edicao.status);
  const registra = opera && janelaDoRegistro(edicao.status);
  const anexa = opera && aberta;
  const editaPrevisto = podeEditarPrevisto(papel, edicao.status);
  const leValores = canSeeCatalogPrice(papel);
  const preco = leValores ? props.preco : undefined;
  const valor = precoFormatado(preco);
  const linhas = linhasDaFicha(edicao, opera ? papel : null, preco);
  const orderId = edicao.pedido?.order_id ?? null;
  const romaneio = orderId && edicao.pedido?.separado_em && edicao.status !== "cancelado" ? hrefDoRomaneio(orderId) : null;
  const fotosVistas = todasAsFotos ? fotos : fotos.slice(0, FOTOS_A_VISTA);
  const propostas = preco?.documentos.length ? (
    <ul className="flex flex-col items-end gap-1">
      {preco.documentos.map((arquivo) => (
        <li className="max-w-full" key={arquivo.id}>
          <button type="button" className="max-w-full break-all text-right font-bold text-primary-texto underline" onClick={() => onAbrirDocumento(arquivo)}>
            {arquivo.nome}
          </button>
        </li>
      ))}
    </ul>
  ) : null;

  return (
    <>
      <Cabecalho
        titulo={edicao.event_name}
        selo={<Selo edicao={edicao} />}
        descricao={subtituloDaFicha(edicao, cliente, preco)}
        acoes={
          romaneio || registra ? (
            <>
              {romaneio ? (
                <Button asChild variant="outline">
                  <Link href={romaneio}>Romaneio</Link>
                </Button>
              ) : null}
              {registra ? (
                <>
                  <BotaoDeArquivo rotulo="Adicionar fotos" icone={<Camera className="size-4" aria-hidden="true" />} accept="image/*" capture="environment" multiple onArquivos={onFotos} />
                  <Button type="button" onClick={() => onAcao({ tipo: "registrar_momento" })}>
                    Registrar momento
                  </Button>
                </>
              ) : null}
            </>
          ) : undefined
        }
      />
      <AvisoDaEdicao edicao={edicao} />
      {opera ? <ImpactoDoRetorno edicao={edicao} /> : null}
      <FaixaAoVivo leitura={leitura} />
      {envio}

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <section className="overflow-hidden rounded-xl border border-border bg-card">
            <div className="border-b border-border bg-muted/40 px-4 py-3 md:px-5">
              <h2 className="text-base font-extrabold text-foreground">
                A edição, momento a momento
                <span className="ml-2 text-sm font-semibold text-muted-foreground">o previsto pelo cliente e o feito pela Dutelog</span>
              </h2>
            </div>
            <ol>
              {linhas.map((linha, indice) => (
                <LinhaDaFichaView key={linha.id} linha={linha} indice={indice} edicao={edicao} editaPrevisto={editaPrevisto} onAcao={onAcao} />
              ))}
            </ol>
          </section>
          {/* As linhas do retorno nascem uma vez por edição: a chave refaz o bloco só noutra edição. */}
          {retorno ? <RetornoDaEdicao key={edicao.id} edicao={edicao} {...retorno} /> : null}
        </div>

        <div className="flex flex-col gap-4">
          {leValores && (preco !== undefined || props.precoPendente) ? (
            <Cartao
              titulo="Preço fechado"
              acao={
                preco !== undefined && podeFecharPreco(papel, edicao.status) ? (
                  <Button type="button" size="sm" variant="outline" onClick={() => onAcao({ tipo: "fechar_preco" })}>
                    {valor ? "Alterar" : "Fechar preço"}
                  </Button>
                ) : undefined
              }
            >
              {props.precoPendente ? (
                <LeituraPendenteNaRegiao leitura={props.precoPendente} carregando="Carregando o preço…" falha="Não foi possível carregar o preço." semCartao className="px-4 py-3 md:px-5" />
              ) : (
                <>
                  <p className={cn("px-4 pt-3 md:px-5", valor ? "text-2xl font-extrabold tabular-nums tracking-tight" : "pb-3 text-sm text-muted-foreground")}>
                    {valor ?? "Sem preço fechado"}
                  </p>
                  {valor && preco ? (
                    <Pares pares={[["Cobre", preco.fechado_observacao], ["Proposta", propostas], ["Fechado por", fechadoPor(preco)]]} />
                  ) : null}
                </>
              )}
            </Cartao>
          ) : null}
          <Cartao
            titulo="Fotos"
            contagem={fotos.length ? `${fotos.length} até agora` : undefined}
            acao={registra ? <BotaoDeArquivo id={ID_DO_ADICIONAR_FOTOS} rotulo="Adicionar" icone={<Camera className="size-3.5" aria-hidden="true" />} accept="image/*" capture="environment" multiple pequeno onArquivos={onFotos} /> : undefined}
          >
            {fotos.length ? (
              <div className="flex flex-col gap-3 px-4 py-3 md:px-5">
                <ul className="grid grid-cols-3 gap-2">
                  {fotosVistas.map((foto) => {
                    const rotulo = retiraFoto ? rotuloDaFoto(edicao, foto.id) : null;
                    return (
                      <li key={foto.id} className="relative aspect-video overflow-hidden rounded-lg border border-border bg-muted">
                        {foto.url ? <img src={foto.url} alt={`Foto de ${foto.momento}`} className="size-full object-cover" /> : null}
                        {/* A faixa do rótulo deixa livre a coluna da lixeira: o rótulo que quebra sobe sem passar por baixo dela. */}
                        <div className={cn("absolute inset-x-1 bottom-1 flex", rotulo && "pr-8")}>
                          <span className="line-clamp-2 rounded-sm border border-border bg-card px-1 text-xs font-extrabold text-foreground">{foto.momento}</span>
                        </div>
                        {rotulo ? (
                          <button
                            type="button"
                            className="absolute right-1 top-1 flex size-7 items-center justify-center rounded-full bg-card text-foreground shadow-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-foco"
                            aria-label={`Retirar ${rotulo}`}
                            onClick={() => onRetirarFoto(foto.id)}
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                          </button>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
                {fotos.length > FOTOS_A_VISTA && !todasAsFotos ? (
                  <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => setTodasAsFotos(true)}>
                    {`Ver as ${fotos.length} fotos`}
                  </Button>
                ) : null}
              </div>
            ) : (
              <p className="px-4 py-3 text-sm text-muted-foreground md:px-5">{SEM_VALOR}</p>
            )}
          </Cartao>

          <Cartao
            titulo="Documentos"
            acao={
              anexa ? (
                <BotaoDeArquivo
                  rotulo="Anexar"
                  icone={<Paperclip className="size-3.5" aria-hidden="true" />}
                  accept="application/pdf,image/jpeg,image/png,image/webp,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  pequeno
                  onArquivos={(arquivos) => onAnexar(arquivos[0])}
                />
              ) : undefined
            }
          >
            {edicao.documentos.length ? (
              <ul className="flex flex-col px-4 py-1 md:px-5">
                {edicao.documentos.map((documento) => (
                  <li key={documento.id} className="flex items-center gap-2 border-t border-border py-2 text-sm font-semibold first:border-t-0">
                    <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">
                      {documento.nome}
                      {documento.origem === "cliente" ? <span className="ml-1 text-muted-foreground">· cliente</span> : null}
                    </span>
                    <Button type="button" variant="outline" size="sm" aria-label={`Abrir ${documento.nome}`} onClick={() => onAbrirDocumento(documento)}>
                      Abrir
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-3 text-sm text-muted-foreground md:px-5">{SEM_VALOR}</p>
            )}
          </Cartao>

          <Cartao
            titulo="Equipe e veículo"
            acao={
              registra ? (
                <Button type="button" variant="outline" size="sm" aria-label="Editar a equipe" onClick={() => onAcao({ tipo: "editar_equipe" })}>
                  Editar
                </Button>
              ) : undefined
            }
          >
            <Pares
              pares={[
                ["Estoquistas", edicao.equipe.estoquistas],
                ["Do cliente", edicao.equipe.do_cliente],
                ["Veículo", edicao.equipe.veiculo],
                ["Contato no local", edicao.equipe.contato_no_local],
                ...(edicao.observacoes_dutelog ? ([["Observações da Dutelog", edicao.observacoes_dutelog]] as Array<[string, string | null]>) : []),
              ]}
            />
          </Cartao>

          <Cartao
            titulo="Onde"
            acao={
              editaPrevisto ? (
                <Button type="button" variant="outline" size="sm" aria-label="Editar onde" onClick={() => onAcao({ tipo: "editar_onde" })}>
                  Editar
                </Button>
              ) : undefined
            }
          >
            <Pares
              pares={[
                ["Local", edicao.onde.local],
                ["Endereço", edicao.onde.endereco],
                ["Contato", edicao.onde.contato.nome],
                ["Telefone", edicao.onde.contato.telefone],
              ]}
            />
          </Cartao>

          <Cartao titulo="Histórico">
            {historicoPendente ? (
              <LeituraPendenteNaRegiao leitura={historicoPendente} carregando="Carregando o histórico…" falha="Não foi possível carregar o histórico." semCartao className="px-4 py-3 md:px-5" />
            ) : historico.length ? (
              <ol className="flex flex-col px-4 py-1 md:px-5">
                {historico.map((item) => (
                  <li key={item.id} className="flex flex-col gap-0.5 border-t border-border py-2 text-sm first:border-t-0">
                    <span className="font-bold text-foreground">{item.titulo}</span>
                    <span className="text-xs font-semibold text-muted-foreground">{item.linha}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="px-4 py-3 text-sm text-muted-foreground md:px-5">{SEM_VALOR}</p>
            )}
          </Cartao>
        </div>
      </div>
    </>
  );
}

export function EventoView(props: PropsDaFicha) {
  const { estado, leitura, dialogo } = props;
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-6 pb-24">
      {estado.fase === "pronta" ? (
        <Pronta props={props} estado={estado} />
      ) : (
        <>
          <Cabecalho titulo="Evento" />
          {estado.fase === "carregando" ? (
            <CarregandoNaRegiao rotulo="Carregando a edição…" continuaARota onTentar={leitura.tentar} />
          ) : estado.fase === "falha" ? (
            <FalhaAoVivo leitura={leitura} mensagem="Não foi possível carregar a edição." />
          ) : (
            <p className="text-sm font-semibold text-foreground">Edição não encontrada.</p>
          )}
        </>
      )}
      {dialogo}
    </div>
  );
}
