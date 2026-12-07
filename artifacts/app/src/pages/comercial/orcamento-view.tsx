import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "wouter";
import {
  CalendarDays,
  Check,
  CircleDot,
  ClipboardList,
  Copy,
  CornerDownRight,
  ExternalLink,
  FileText,
  Pencil,
  Plus,
  Save,
  Search,
  Send,
  Trash2,
  Undo2,
  X,
} from "lucide-react";

import { formatarReais } from "@workspace/dominio";

import { AcoesDepoisDoEnvio } from "@/components/comercial/acoes-depois-do-envio";
import { Button } from "@/components/ui/button";
import { BotaoDeAcao } from "@/components/ui/botao-de-acao";
import { CarregandoNaRegiao } from "@/components/ui/carregando-na-regiao";
import { FaixaAoVivo, FalhaAoVivo } from "@/components/ui/erro-na-leitura";
import { SEM_NOVA_TENTATIVA, type NovaTentativa } from "@/lib/comercial/leitura";
import { useAnunciarAoMudar } from "@/lib/carregando/anunciador";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { itensDoAditivoEmTexto, type ExecucaoDaOperacao } from "@/lib/comercial/aditivos-da-operacao";
import { carregarVistoria, foraDaTabelaDaVistoria, itensDaVistoriaEmTexto, type VistoriaNoComercial } from "@/lib/comercial/vistoria-da-operacao";
import { dataBr, type ContatoResumo, type LocalResumo } from "@/lib/comercial/clientes";
import { CampoData } from "./campo-data";
import {
  fechamentoEmTexto,
  itensParaUsar,
  periodoEmTexto,
  quantidadeDoCaso,
  quantidadesUsadas,
  semelhancaEmTexto,
  trabalhoEmTexto,
  usarQuantidades,
  valorDoCaso,
  type Parecidos,
} from "@/lib/memoria/parecidos";
import type { AcaoDepoisDoEnvio, AcoesDaEtapa } from "@/lib/comercial/depois-do-envio";
import { ANDAMENTO_DO_ENVIO, ROTULO_DO_ENVIO } from "@/lib/comercial/envio";
import {
  CANAIS_DO_PEDIDO,
  DESCRICAO_MAXIMA,
  ITEM_AVULSO_MAXIMO,
  MOTIVO_MAXIMO,
  VARIANTES,
  adicionarAjuste,
  adicionarAvulsa,
  adicionarDaTabela,
  adicionarSugestao,
  buscaNaTabela,
  formatarDecimal,
  opcoesDoPara,
  origemDaLinha,
  previaDosTotais,
  problemasDaLinha,
  removerLinha,
  rotuloDoContato,
  servicosIrmaos,
  teclaNaBusca,
  type AcoesDoOrcamento,
  type CampoDoFoco,
  type FormOrcamento,
  type ItemDaTabela,
  type LinhaForm,
  type LocalForm,
  type ModoExecucao,
} from "@/lib/comercial/montar";
import {
  CANAL_ROTULO,
  ORIGEM_ROTULO,
  TIPO_RV_ROTULO,
  hrefDoOrcamento,
  type EtapaDemanda,
  type StatusOrcamento,
  type TipoRv,
} from "@/lib/comercial/orcamentos";
import { cn } from "@/lib/utils";

import { SeloProspect } from "./clientes-view";
import { MarcaDaOrigem, SeloDaEtapa } from "./orcamentos-view";

/**
 * Montar orçamento (docs/mockups/ComOrcamento.dc.html), só a apresentação:
 * os dados e as gravações chegam por props (pages/comercial/orcamento.tsx).
 * Conteúdo na identidade v3 dentro do layout de hoje. Sem legenda: rótulos,
 * dados e ações; uma ação principal ("Enviar para aprovação" no rascunho,
 * ou "Enviar ao cliente" com a marca "Aprovação dispensada" na RV de execução
 * que o servidor dispensa da aprovação; "Aprovar" para o owner, "Enviar ao
 * cliente" no aprovado; na RV enviada, a ação da etapa: Fechado, Validado...). O documento A4
 * abre ao lado ("Prévia do PDF" até o envio; "PDF" depois). A grade é a do Excel do Guilherme; a busca de item
 * da tabela é pelo teclado (Enter adiciona, o foco vai para a quantidade).
 * Enquanto uma gravação está em andamento, nada se edita: o que voltar do
 * servidor substitui o formulário.
 */

export type DadosDoOrcamento = {
  numero: string;
  rotulo: string;
  tipoRv: TipoRv;
  status: StatusOrcamento;
  edicao: number;
  etapa: EtapaDemanda;
  diasNaEtapa: number | null;
  cliente: string;
  prospect: boolean;
  /** "Contrato Itaú · até 30/06/2027", "Sem contrato". */
  contrato: string;
  contratoHref: string | null;
  autor: string | null;
  tabelaNome: string | null;
  variante: string;
  dataBase: string | null;
  /** Os totais que o servidor calculou. */
  subtotalCents: number | null;
  ajustesCents: number | null;
  totalCents: number | null;
  /** "Com o aprovador · 21/10 09:05", "Aprovado por Leonardo · 21/10 08:50". */
  situacao: string | null;
  devolucao: { nota: string | null; detalhe: string } | null;
  /** O que a Operação executou e revisou, e o aditivo que ela pediu (parte 3.10c). */
  operacao: ExecucaoDaOperacao | null;
  /** A vistoria que a Operação enviou para a demanda (parte 3.11e). */
  vistoria?: VistoriaNoComercial | null;
};

export type MontarViewProps = {
  dados: DadosDoOrcamento;
  /** A URL de cada foto da vistoria pelo caminho no Storage (o comercial lê as da OS de vistoria). */
  fotosDaVistoria?: Readonly<Record<string, string>>;
  form: FormOrcamento;
  onForm: (muda: (form: FormOrcamento) => FormOrcamento) => void;
  /** A pessoa mudou algo desde o último salvamento: os totais são a prévia. */
  sujo: boolean;
  acoes: AcoesDoOrcamento;
  contatos: ContatoResumo[];
  locais: LocalResumo[];
  catalogo: ItemDaTabela[] | "carregando" | "erro";
  /** A nova tentativa da leitura da tabela de preços do orçamento. */
  leituraDoCatalogo?: NovaTentativa;
  /** A leitura ao vivo do orçamento e da demanda: lida e sem conexão, a faixa com a hora (parte 13j). */
  leitura?: NovaTentativa;
  /** Uma gravação em andamento: a tela fica travada até ela voltar. */
  ocupado: boolean;
  /**
   * Qual ação grava ("salvar", "enviar", "aprovar"…): o botão dela diz o
   * gerúndio, e os outros ficam travados sem sumir (parte 13g).
   */
  emAndamento?: string | null;
  aviso: { tipo: "erro" | "info"; texto: string } | null;
  /** "10:12": o último salvamento nesta tela. */
  salvoEm: string | null;
  /** O servidor mudou enquanto a pessoa editava (lib/comercial/montar.ts, desatualizado). */
  desatualizado: boolean;
  /** O documento A4 da RV em curso (lib/comercial/documento.ts, hrefDoDocumento). */
  documentoHref: string;
  /** As ações depois do envio da etapa em que o orçamento está (lib/comercial/depois-do-envio.ts). */
  posEnvio: { acoes: AcoesDaEtapa; onAcao: (acao: AcaoDepoisDoEnvio) => void };
  /** Os orçamentos parecidos do mesmo cliente (parte 5.3c), na montagem; fora da liberação da memória, nada. */
  parecidos?: Parecidos | null;
  /** Rascunho com contrato, criado antes do cadastro da tabela. */
  podeAtualizarTabela?: boolean;
  handlers: {
    salvar: () => void;
    /** "Prévia do PDF" com alteração não salva: salva e só então leva a aba nova ao documento. */
    previaSalva: () => void;
    enviar: () => void;
    duplicar: () => void;
    editar: () => void;
    aprovar: () => void;
    devolver: () => void;
    /** O aprovado ao cliente (send): grava e só então abre o documento. */
    enviarCliente: () => void;
    /** Só o owner, do "para aprovar" (approve_and_send). */
    aprovarEEnviar: () => void;
    /** A RV de execução com a aprovação dispensada: do rascunho direto ao cliente (send). */
    enviarDispensado: () => void;
    /** Descartar a RV seguinte ainda não enviada (abre a confirmação). */
    descartarRv: () => void;
    trocarVariante: (variante: string) => void;
    atualizarTabela: () => void;
    novoContato: () => void;
  };
};

const CAMPO_SELECT =
  "flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-sm focus-visible:border-primary focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring/25 disabled:cursor-not-allowed disabled:opacity-50";

/** Valor do opção "Novo contato…" no "Para". */
export const NOVO_CONTATO = "__novo_contato__";

/** Id do campo de quantidade da linha (o foco vai para ele depois de adicionar). */
export function idDaQuantidade(chave: string): string {
  return `qtd-${chave}`;
}

/** Id da descrição da linha avulsa ou de ajuste (o foco vai para ela quando a linha entra). */
export function idDaDescricao(chave: string): string {
  return `desc-${chave}`;
}

function idDoCampo(chave: string, campo: CampoDoFoco): string {
  return campo === "descricao" ? idDaDescricao(chave) : idDaQuantidade(chave);
}

export const ID_DA_BUSCA = "adicionar-item";

/** Os campos não se editam: só leitura, ou uma gravação em andamento. */
function travado({ acoes, ocupado }: Pick<MontarViewProps, "acoes" | "ocupado">): boolean {
  return !acoes.editavel || ocupado;
}

/** "1.008,00" (a grade, como no Excel, sem o R$). */
function valor(centavos: number | null): string {
  if (centavos === null) return "—";
  return formatarReais(centavos).replace(/^(-?)R\$\s/, "$1");
}

function reais(centavos: number | null): string {
  return centavos === null ? "—" : formatarReais(centavos);
}

function Pill({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-muted px-2 text-xs font-bold text-foreground",
        className,
      )}
    >
      {children}
    </span>
  );
}

function Alternancia<T extends string>({
  rotulo,
  opcoes,
  valor: atual,
  onEscolher,
  disabled,
}: {
  rotulo: string;
  opcoes: ReadonlyArray<{ valor: T; rotulo: string }>;
  valor: T;
  onEscolher: (valor: T) => void;
  disabled?: boolean;
}) {
  return (
    <div role="group" aria-label={rotulo} className="inline-flex flex-wrap gap-0.5 self-start rounded-lg bg-muted p-1">
      {opcoes.map((opcao) => (
        <button
          key={opcao.valor}
          type="button"
          aria-pressed={opcao.valor === atual}
          disabled={disabled}
          onClick={() => onEscolher(opcao.valor)}
          className={cn(
            "inline-flex h-8 items-center rounded-md border px-3 text-sm font-bold transition-colors disabled:cursor-not-allowed",
            opcao.valor === atual
              ? "border-border bg-card text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          {opcao.rotulo}
        </button>
      ))}
    </div>
  );
}

function Campo({ id, rotulo, children, className }: { id?: string; rotulo: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      {id ? <Label htmlFor={id}>{rotulo}</Label> : <span className="text-sm font-medium">{rotulo}</span>}
      {children}
    </div>
  );
}

function Bloco({ rotulo, children, className }: { rotulo: string; children: ReactNode; className?: string }) {
  return (
    <section
      aria-label={rotulo}
      className={cn("flex min-w-0 flex-col gap-3.5 rounded-lg border border-border bg-card p-5", className)}
    >
      <h3 className="text-base font-extrabold">{rotulo}</h3>
      {children}
    </section>
  );
}

// --- Cabeçalho -------------------------------------------------------------------------------

function Cabecalho(props: MontarViewProps & { totalCents: number | null }) {
  const { dados, acoes, ocupado, handlers, totalCents } = props;
  const emAndamento = props.emAndamento ?? null;
  /** O estado do botão da ação: o gerúndio na que grava; as outras, travadas sem sumir. */
  const daAcao = (acao: string) => ({
    estado: emAndamento === acao ? ("andamento" as const) : ("repouso" as const),
    bloqueado: ocupado && emAndamento !== acao,
  });
  const rotulos: Record<string, { rotulo: string; icone: ReactNode; onClick: () => void; andamento?: string }> = {
    salvar: {
      rotulo: "Salvar",
      icone: <Save aria-hidden="true" />,
      onClick: handlers.salvar,
      andamento: "Salvando…",
    },
    duplicar: {
      rotulo: "Duplicar",
      icone: <Copy aria-hidden="true" />,
      onClick: handlers.duplicar,
      andamento: "Duplicando…",
    },
    editar: {
      rotulo: "Editar",
      icone: <Pencil aria-hidden="true" />,
      onClick: handlers.editar,
      andamento: "Voltando à montagem…",
    },
    devolver: {
      rotulo: "Devolver",
      icone: <Undo2 aria-hidden="true" />,
      onClick: handlers.devolver,
    },
    aprovar_e_enviar: {
      rotulo: "Aprovar e enviar",
      icone: <Send aria-hidden="true" />,
      onClick: handlers.aprovarEEnviar,
      andamento: "Aprovando e enviando…",
    },
    descartar_rv: {
      rotulo: "Descartar RV",
      icone: <Trash2 aria-hidden="true" />,
      onClick: handlers.descartarRv,
    },
  };
  return (
    <section
      aria-label={`Orçamento ${dados.rotulo}`}
      className="flex flex-wrap items-start justify-between gap-x-8 gap-y-5 rounded-lg border border-border bg-card px-6 py-5"
    >
      <div className="flex min-w-0 flex-1 basis-96 flex-col gap-2.5">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-3xl font-extrabold tabular-nums tracking-tight">{dados.rotulo}</h1>
          <SeloDaEtapa etapa={dados.etapa} dias={dados.diasNaEtapa} />
          <Pill>{TIPO_RV_ROTULO[dados.tipoRv]}</Pill>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-muted-foreground">
          <b className="font-extrabold text-foreground">{dados.cliente}</b>
          {dados.prospect ? <SeloProspect /> : null}
          <span aria-hidden="true">·</span>
          {dados.contratoHref ? (
            <Link href={dados.contratoHref} className="font-bold underline-offset-4 hover:underline">
              {dados.contrato}
            </Link>
          ) : (
            <span className="font-bold">{dados.contrato}</span>
          )}
          {dados.autor ? (
            <>
              <span aria-hidden="true">·</span>
              <span>{dados.autor}</span>
            </>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Pill className="h-9 rounded-lg bg-card px-3 text-sm font-extrabold">
            <FileText className="size-4 text-muted-foreground" aria-hidden="true" />
            {dados.tabelaNome ?? "Sem tabela"}
          </Pill>
          {props.acoes.editavel ? (
            <Alternancia
              rotulo="Tabela"
              opcoes={VARIANTES.map((variante) => ({
                valor: variante as string,
                rotulo: variante,
              }))}
              valor={dados.variante}
              disabled={ocupado}
              onEscolher={(variante) => {
                if (variante !== dados.variante) handlers.trocarVariante(variante);
              }}
            />
          ) : (
            <Pill className="h-9 rounded-lg px-3 text-sm">{dados.variante}</Pill>
          )}
          <Pill className="h-9 rounded-lg px-3 text-sm">{`Data-base ${dados.dataBase ? dataBr(dados.dataBase) : "—"}`}</Pill>
          {props.acoes.editavel && props.podeAtualizarTabela ? (
            <BotaoDeAcao
              variant="outline"
              size="sm"
              {...daAcao("atualizar_tabela")}
              rotulo="Atualizar tabela"
              andamento="Atualizando a tabela…"
              onClick={handlers.atualizarTabela}
            />
          ) : null}
        </div>
      </div>
      <div className="flex flex-col items-end gap-3">
        <div className="text-right">
          <span className="text-sm font-medium">Total</span>
          <div className="text-3xl font-extrabold tabular-nums tracking-tight">{reais(totalCents)}</div>
        </div>
        <div
          className={cn(
            "flex flex-wrap items-center justify-end gap-2.5",
            acoes.editavel && props.sujo &&
              "max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-30 max-md:border-t max-md:border-border max-md:bg-card max-md:px-4 max-md:pb-[max(0.75rem,env(safe-area-inset-bottom))] max-md:pt-3",
          )}
        >
          {dados.situacao ? (
            <span className="inline-flex h-10 items-center gap-1.5 text-sm font-bold text-success-soft-foreground">
              <Check className="size-4" aria-hidden="true" />
              {dados.situacao}
            </span>
          ) : null}
          {acoes.aprovacaoDispensada ? (
            <span className="inline-flex h-10 items-center gap-1.5 text-sm font-bold text-success-soft-foreground">
              <Check className="size-4" aria-hidden="true" />
              Aprovação dispensada
            </span>
          ) : null}
          {acoes.editavel && props.sujo ? (
            <span className="inline-flex h-10 items-center gap-1.5 text-sm font-bold text-amber-soft-foreground">
              <CircleDot className="size-4" aria-hidden="true" />
              Alterações não salvas
            </span>
          ) : null}
          {acoes.editavel && !props.sujo && props.salvoEm ? (
            <span className="inline-flex h-10 items-center gap-1.5 text-sm font-semibold text-muted-foreground">
              <Check className="size-4" aria-hidden="true" />
              {`Salvo às ${props.salvoEm}`}
            </span>
          ) : null}
          {acoes.secundarias.map((acao) => {
            const { rotulo, icone, onClick, andamento } = rotulos[acao];
            // A que grava daqui tem o gerúndio; a que abre um diálogo (Devolver, Descartar RV) só abre.
            return andamento ? (
              <BotaoDeAcao key={acao} variant="outline" {...daAcao(acao)} icone={icone} rotulo={rotulo} andamento={andamento} onClick={onClick} />
            ) : (
              <Button key={acao} type="button" variant="outline" onClick={onClick} disabled={ocupado}>
                {icone}
                {rotulo}
              </Button>
            );
          })}
          {/* O documento abre noutra aba: a montagem fica onde está. Com alteração não salva, salva antes: o documento lê o que está gravado. */}
          <Button asChild variant="outline">
            <a
              href={props.documentoHref}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(evento) => {
                if (!acoes.editavel || !props.sujo) return;
                evento.preventDefault();
                if (!ocupado) handlers.previaSalva();
              }}
            >
              <FileText aria-hidden="true" />
              {acoes.documento === "enviado" ? "PDF" : "Prévia do PDF"}
            </a>
          </Button>
          {/* Depois do envio, a ação da etapa é a principal da tela (Descartar RV já está entre as secundárias). */}
          <AcoesDepoisDoEnvio
            acoes={props.posEnvio.acoes}
            onAcao={props.posEnvio.onAcao}
            ocupado={ocupado}
            destaque
            ignorar={["descartar_rv"]}
          />
          {acoes.principal === "enviar" ? (
            <BotaoDeAcao
              {...daAcao("enviar")}
              icone={<Send aria-hidden="true" />}
              rotulo="Enviar para aprovação"
              andamento="Enviando para aprovação…"
              onClick={handlers.enviar}
            />
          ) : null}
          {acoes.principal === "enviar_dispensado" ? (
            <BotaoDeAcao
              {...daAcao("enviar_dispensado")}
              icone={<Send aria-hidden="true" />}
              rotulo={ROTULO_DO_ENVIO.send}
              andamento={ANDAMENTO_DO_ENVIO.send}
              onClick={handlers.enviarDispensado}
            />
          ) : null}
          {acoes.principal === "aprovar" ? (
            <BotaoDeAcao {...daAcao("aprovar")} icone={<Check aria-hidden="true" />} rotulo="Aprovar" andamento="Aprovando…" onClick={handlers.aprovar} />
          ) : null}
          {acoes.principal === "enviar_cliente" ? (
            <BotaoDeAcao
              {...daAcao("enviar_cliente")}
              icone={<Send aria-hidden="true" />}
              rotulo={ROTULO_DO_ENVIO.send}
              andamento={ANDAMENTO_DO_ENVIO.send}
              onClick={handlers.enviarCliente}
            />
          ) : null}
        </div>
      </div>
    </section>
  );
}

// --- Pedido, execução e locais --------------------------------------------------------------

/** As opções do canal: as que a pessoa escolhe e, se o pedido veio do portal ou do WMS, a dele. */
function opcoesDoCanal(atual: string): Array<{ valor: string; rotulo: string }> {
  const opcoes: Array<{ valor: string; rotulo: string }> = CANAIS_DO_PEDIDO.map((canal) => ({ ...canal }));
  if (atual && !opcoes.some((opcao) => opcao.valor === atual)) {
    const rotulo = CANAL_ROTULO[atual] ?? atual;
    opcoes.push({ valor: atual, rotulo: rotulo.charAt(0).toUpperCase() + rotulo.slice(1) });
  }
  return opcoes;
}

function Pedido(props: MontarViewProps) {
  const { form, onForm, acoes, contatos, handlers } = props;
  const desabilitado = travado(props);
  const muda =
    (campo: "refCliente" | "titulo" | "recebidaEm" | "emailAssunto" | "emailLink") => (evento: { target: { value: string } }) =>
      onForm((atual) => ({ ...atual, [campo]: evento.target.value }));
  const link = form.emailLink.trim();
  return (
    <Bloco rotulo="Pedido do cliente" className="flex-[1.5_1_28rem]">
      <div className="flex flex-wrap gap-3">
        <Campo id="pedido-para" rotulo="Para" className="flex-[2_1_14rem]">
          <select
            id="pedido-para"
            value={form.contatoId}
            disabled={desabilitado}
            onChange={(evento) => {
              if (evento.target.value === NOVO_CONTATO) handlers.novoContato();
              else
                onForm((atual) => ({
                  ...atual,
                  contatoId: evento.target.value,
                }));
            }}
            className={CAMPO_SELECT}
          >
            <option value="">—</option>
            {opcoesDoPara(contatos, form.contatoId).map((contato) => (
              <option key={contato.id} value={contato.id}>
                {rotuloDoContato(contato)}
              </option>
            ))}
            {acoes.editavel ? <option value={NOVO_CONTATO}>Novo contato…</option> : null}
          </select>
        </Campo>
        <Campo id="pedido-ref" rotulo="Referência do cliente" className="flex-[1_1_8rem]">
          <Input id="pedido-ref" value={form.refCliente} onChange={muda("refCliente")} maxLength={80} disabled={desabilitado} />
        </Campo>
      </div>
      <div className="flex flex-wrap gap-3">
        <Campo id="pedido-titulo" rotulo="Título" className="flex-[2_1_14rem]">
          <Input id="pedido-titulo" value={form.titulo} onChange={muda("titulo")} maxLength={160} disabled={desabilitado} />
        </Campo>
        <Campo id="pedido-recebido" rotulo="Recebido em" className="flex-[1_1_10rem]">
          <Input
            id="pedido-recebido"
            type="datetime-local"
            value={form.recebidaEm}
            onChange={muda("recebidaEm")}
            disabled={desabilitado}
          />
        </Campo>
      </div>
      <Campo rotulo="Canal">
        <Alternancia
          rotulo="Canal"
          opcoes={opcoesDoCanal(form.canal)}
          valor={form.canal}
          disabled={desabilitado}
          onEscolher={(canal) => onForm((atual) => ({ ...atual, canal }))}
        />
      </Campo>
      {form.canal === "email" || form.emailAssunto.trim() || link ? (
        <>
          <Campo id="pedido-assunto" rotulo="Assunto do e-mail">
            <Input
              id="pedido-assunto"
              value={form.emailAssunto}
              onChange={muda("emailAssunto")}
              maxLength={300}
              disabled={desabilitado}
            />
          </Campo>
          <Campo id="pedido-link" rotulo="Link do e-mail">
            <div className="flex items-center gap-2.5">
              <Input
                id="pedido-link"
                type="url"
                value={form.emailLink}
                onChange={muda("emailLink")}
                maxLength={2000}
                disabled={desabilitado}
                className="min-w-0 flex-1"
              />
              {/^https?:\/\/\S+$/i.test(link) ? (
                <a
                  href={link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 text-sm font-bold text-primary-texto underline-offset-4 hover:underline"
                >
                  Abrir no Outlook
                  <ExternalLink className="size-3.5" aria-hidden="true" />
                </a>
              ) : null}
            </div>
          </Campo>
        </>
      ) : null}
    </Bloco>
  );
}

const MODOS: ReadonlyArray<{ valor: ModoExecucao; rotulo: string }> = [
  { valor: "data", rotulo: "Data" },
  { valor: "intervalo", rotulo: "Intervalo" },
  { valor: "a_definir", rotulo: "A definir" },
];

function Execucao(props: MontarViewProps) {
  const { form, onForm } = props;
  const desabilitado = travado(props);
  const exec = form.execucao;
  const muda = (campo: "data" | "de" | "ate" | "visitaTecnica") => (evento: { target: { value: string } }) =>
    onForm((atual) => ({
      ...atual,
      execucao: { ...atual.execucao, [campo]: evento.target.value },
    }));
  return (
    <Bloco rotulo="Execução" className="flex-[1_1_15rem]">
      <Alternancia
        rotulo="Datas da execução"
        opcoes={MODOS}
        valor={exec.modo}
        disabled={desabilitado}
        onEscolher={(modo) =>
          onForm((atual) => ({
            ...atual,
            execucao: { ...atual.execucao, modo },
          }))
        }
      />
      {exec.modo === "data" ? (
        <Campo id="execucao-data" rotulo="Data">
          <Input id="execucao-data" type="date" value={exec.data} onChange={muda("data")} disabled={desabilitado} />
        </Campo>
      ) : null}
      {exec.modo === "a_definir" ? (
        <Campo rotulo="Data">
          <div className="flex h-10 items-center gap-2 rounded-md border border-dashed border-input px-3 text-sm font-bold text-muted-foreground">
            <CalendarDays className="size-4" aria-hidden="true" />A definir
          </div>
        </Campo>
      ) : null}
      {exec.modo === "intervalo" ? (
        <div className="flex flex-wrap gap-3">
          <Campo id="execucao-de" rotulo="De" className="flex-[1_1_7rem]">
            <Input id="execucao-de" type="date" value={exec.de} onChange={muda("de")} disabled={desabilitado} />
          </Campo>
          <Campo id="execucao-ate" rotulo="Até" className="flex-[1_1_7rem]">
            <Input id="execucao-ate" type="date" value={exec.ate} onChange={muda("ate")} disabled={desabilitado} />
          </Campo>
        </div>
      ) : null}
      <Campo id="execucao-visita" rotulo="Visita técnica">
        <CampoData id="execucao-visita" value={exec.visitaTecnica} onChange={(valor) => muda("visitaTecnica")({ target: { value: valor } })} disabled={desabilitado} />
      </Campo>
    </Bloco>
  );
}

function SeletorDeLocal({
  id,
  rotulo,
  local,
  locais,
  desabilitado,
  onMuda,
}: {
  id: string;
  rotulo: string;
  local: LocalForm;
  locais: LocalResumo[];
  desabilitado: boolean;
  onMuda: (local: LocalForm) => void;
}) {
  const opcoes = locais.filter((item) => item.ativo || item.id === local.localId);
  return (
    <Campo id={id} rotulo={rotulo}>
      <select
        id={id}
        value={local.localId}
        disabled={desabilitado}
        onChange={(evento) => onMuda({ ...local, localId: evento.target.value })}
        className={CAMPO_SELECT}
      >
        <option value="">—</option>
        {opcoes.map((item) => (
          <option key={item.id} value={item.id}>
            {item.nome}
          </option>
        ))}
      </select>
      <Label htmlFor={`${id}-complemento`}>Complemento</Label>
      <Input
        id={`${id}-complemento`}
        value={local.complemento}
        onChange={(evento) => onMuda({ ...local, complemento: evento.target.value })}
        maxLength={200}
        disabled={desabilitado}
      />
    </Campo>
  );
}

function Locais(props: MontarViewProps) {
  const { form, onForm, locais } = props;
  const desabilitado = travado(props);
  return (
    <Bloco rotulo="Locais" className="flex-[1.2_1_18rem]">
      <SeletorDeLocal
        id="local-origem"
        rotulo="Origem"
        local={form.origem}
        locais={locais}
        desabilitado={desabilitado}
        onMuda={(origem) => onForm((atual) => ({ ...atual, origem }))}
      />
      <SeletorDeLocal
        id="local-destino"
        rotulo="Destino"
        local={form.destino}
        locais={locais}
        desabilitado={desabilitado}
        onMuda={(destino) => onForm((atual) => ({ ...atual, destino }))}
      />
    </Bloco>
  );
}

// --- Grade de itens --------------------------------------------------------------------------

/** O código da LPU (DTL-0002-T) cabe numa linha: a coluna tem a largura dele. */
const COLUNAS =
  "flex flex-col gap-3 p-4 md:grid md:grid-cols-[7.5rem_minmax(15rem,1fr)_7.5rem_4.5rem_11rem_5.5rem_8rem_2.75rem] md:gap-0 md:p-0";

function RotuloDoCampo({ children }: { children: ReactNode }) {
  return <span className="text-xs font-bold text-muted-foreground md:hidden">{children}</span>;
}

/** Célula da grade: borda à direita, menos na última coluna. */
function celula(extra?: string, ultima = false): string {
  return cn("flex min-w-0 px-3 py-2", !ultima && "border-r border-muted", extra ?? "items-center");
}

const CAMPO_DA_GRADE = "h-8 min-w-0 px-2 text-sm";

/** A lista da busca de item: os itens achados, "Nenhum item" e quantos ficaram de fora. */
export function ListaDaBusca({
  itens,
  total,
  destacado,
  onEscolher,
  onDestacar,
}: {
  itens: ItemDaTabela[];
  total: number;
  destacado: number;
  onEscolher: (item: ItemDaTabela) => void;
  onDestacar: (indice: number) => void;
}) {
  const fora = total - itens.length;
  return (
    <ul
      id="itens-da-tabela"
      role="listbox"
      aria-label="Itens da tabela"
      className="absolute inset-x-0 top-full z-20 mt-1 max-h-80 overflow-y-auto rounded-md border border-border bg-popover py-1 shadow-md"
    >
      {itens.length === 0 ? (
        <li role="option" aria-selected={false} aria-disabled="true" className="px-3 py-2 text-sm font-bold text-muted-foreground">
          Nenhum item
        </li>
      ) : null}
      {itens.map((item, indice) => (
        <li
          key={item.lpuItemId}
          id={`item-${item.lpuItemId}`}
          role="option"
          aria-selected={indice === destacado}
          onMouseDown={(evento) => {
            evento.preventDefault();
            onEscolher(item);
          }}
          onMouseEnter={() => onDestacar(indice)}
          className={cn(
            "flex cursor-pointer items-center gap-3 px-3 py-2 text-sm",
            indice === destacado ? "bg-surface-hover" : "bg-popover",
          )}
        >
          <span className="w-24 shrink-0 whitespace-nowrap font-bold tabular-nums text-muted-foreground">{item.codigo ?? "—"}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-bold">{item.item}</span>
            <span className="block truncate text-xs font-semibold text-muted-foreground">
              {[item.servico, item.unidade].filter(Boolean).join(" · ")}
            </span>
          </span>
          <span className="shrink-0 font-bold tabular-nums">{formatarDecimal(item.preco, 2)}</span>
        </li>
      ))}
      {fora > 0 ? (
        <li role="option" aria-selected={false} aria-disabled="true" className="px-3 py-2 text-xs font-bold text-muted-foreground">
          {fora === 1 ? "+1 item" : `+${fora} itens`}
        </li>
      ) : null}
    </ul>
  );
}

function BuscaDeItem({
  catalogo,
  desabilitado,
  onAdicionar,
}: {
  catalogo: MontarViewProps["catalogo"];
  desabilitado: boolean;
  onAdicionar: (item: ItemDaTabela) => void;
}) {
  const [termo, setTermo] = useState("");
  const [destacado, setDestacado] = useState(0);
  const [aberta, setAberta] = useState(false);
  const busca = Array.isArray(catalogo) ? buscaNaTabela(catalogo, termo) : { itens: [], total: 0 };
  const lista = busca.itens;
  const adicionar = (item: ItemDaTabela | undefined) => {
    if (!item) return;
    onAdicionar(item);
    setTermo("");
    setDestacado(0);
    setAberta(false);
  };
  const semTabela = !Array.isArray(catalogo) || catalogo.length === 0;
  // Com termo, a lista aparece mesmo vazia ("Nenhum item").
  const mostrar = aberta && termo.trim().length > 0;
  return (
    <div className="relative w-full max-w-md">
      <Search className="pointer-events-none absolute left-3 top-3 size-4 text-muted-foreground" aria-hidden="true" />
      <Input
        id={ID_DA_BUSCA}
        role="combobox"
        aria-label="Adicionar item da tabela"
        aria-expanded={mostrar}
        aria-controls="itens-da-tabela"
        aria-activedescendant={mostrar && lista[destacado] ? `item-${lista[destacado].lpuItemId}` : undefined}
        aria-autocomplete="list"
        placeholder="Adicionar item…"
        autoComplete="off"
        value={termo}
        disabled={desabilitado || semTabela}
        onChange={(evento) => {
          setTermo(evento.target.value);
          setDestacado(0);
          setAberta(true);
        }}
        onFocus={() => setAberta(true)}
        onBlur={() => setAberta(false)}
        onKeyDown={(evento) => {
          const passo = teclaNaBusca(evento.key, {
            destacado,
            total: lista.length,
          });
          if (["ArrowDown", "ArrowUp", "Enter", "Escape"].includes(evento.key)) evento.preventDefault();
          setDestacado(passo.destacado);
          if (passo.acao === "adicionar") adicionar(lista[passo.destacado]);
          if (passo.acao === "fechar") setAberta(false);
          else if (evento.key.startsWith("Arrow")) setAberta(true);
        }}
        className="pl-9 pr-11"
      />
      <kbd
        aria-hidden="true"
        className="pointer-events-none absolute right-2.5 top-2.5 inline-flex h-5 min-w-6 items-center justify-center rounded-sm border border-border bg-muted px-1.5 text-xs font-bold text-muted-foreground"
      >
        ↵
      </kbd>
      {mostrar ? (
        <ListaDaBusca itens={lista} total={busca.total} destacado={destacado} onEscolher={adicionar} onDestacar={setDestacado} />
      ) : null}
    </div>
  );
}

function LinhaDaGrade({
  linha,
  totalCents,
  editavel,
  travada,
  onMuda,
  onRemover,
  onEnterNaQuantidade,
  mostrarErros,
  onBlur,
}: {
  linha: LinhaForm;
  totalCents: number | null;
  /** A linha é de um rascunho: mostra o que falta e o Remover. */
  editavel: boolean;
  /** Só leitura ou gravação em andamento: os campos não se editam. */
  travada: boolean;
  onMuda: (linha: LinhaForm) => void;
  onRemover: () => void;
  onEnterNaQuantidade: () => void;
  /** Linha nova só mostra o erro depois do blur ou de salvar. */
  mostrarErros: boolean;
  onBlur: () => void;
}) {
  const origem = origemDaLinha(linha);
  const problemas = editavel && mostrarErros ? problemasDaLinha(linha) : [];
  const nome = linha.origem === "tabela" ? linha.item : linha.descricao;
  const rotulo = [nome || ORIGEM_ROTULO[origem], linha.servico].filter(Boolean).join(" · ");
  const muda = (campo: keyof LinhaForm) => (evento: { target: { value: string } }) =>
    onMuda({ ...linha, [campo]: evento.target.value });
  const pedeMotivo = origem !== "tabela";
  // Linha que ainda não foi salva (sem id do servidor) fica destacada, como .xr.new no mockup.
  const nova = editavel && !linha.id;
  return (
    <div role="row" className={cn(COLUNAS, "border-t border-muted md:border-t", nova && "bg-info-soft")} onBlur={onBlur}>
      <span role="cell" className={cn(celula(), "whitespace-nowrap font-bold tabular-nums text-muted-foreground")}>
        <RotuloDoCampo>Código</RotuloDoCampo>
        {linha.codigo ?? "—"}
      </span>
      <div role="cell" className={celula("flex-col items-start justify-center gap-1")}>
        <RotuloDoCampo>Item</RotuloDoCampo>
        <div className="flex w-full flex-wrap items-center gap-2 font-bold">
          {origem === "ajuste" ? <MarcaDaOrigem origem="ajuste" rotulo="Ajuste" /> : null}
          {linha.origem === "tabela" ? (
            <span>{linha.item}</span>
          ) : (
            <Input
              id={idDaDescricao(linha.chave)}
              aria-label={origem === "ajuste" ? "Descrição do ajuste" : "Item avulso"}
              value={linha.descricao}
              onChange={muda("descricao")}
              maxLength={origem === "ajuste" ? DESCRICAO_MAXIMA : ITEM_AVULSO_MAXIMO}
              disabled={travada}
              className={cn(CAMPO_DA_GRADE, "flex-1")}
            />
          )}
          {origem === "alterado" ? <MarcaDaOrigem origem="alterado" rotulo="Alterado" /> : null}
          {origem === "avulso" ? <MarcaDaOrigem origem="avulso" rotulo="Avulso" /> : null}
        </div>
        {pedeMotivo ? (
          <Input
            aria-label={`Motivo · ${rotulo}`}
            placeholder="Motivo"
            value={linha.motivo}
            onChange={muda("motivo")}
            maxLength={MOTIVO_MAXIMO}
            disabled={travada}
            className={cn(CAMPO_DA_GRADE, "w-full")}
          />
        ) : null}
        {problemas.length ? (
          <span role="alert" className="text-xs font-bold text-destructive">
            {problemas.join(" ")}
          </span>
        ) : null}
      </div>
      <span role="cell" className={celula("flex-col items-start gap-1 md:flex-row md:items-center")}>
        <RotuloDoCampo>Serviço</RotuloDoCampo>
        {linha.origem === "avulso" ? (
          <Input
            aria-label={`Serviço · ${rotulo}`}
            value={linha.servico}
            onChange={muda("servico")}
            maxLength={120}
            disabled={travada}
            className={CAMPO_DA_GRADE}
          />
        ) : (
          linha.servico || "—"
        )}
      </span>
      <span role="cell" className={celula("flex-col items-start gap-1 md:flex-row md:items-center")}>
        <RotuloDoCampo>Unidade</RotuloDoCampo>
        {linha.origem === "avulso" ? (
          <Input
            aria-label={`Unidade · ${rotulo}`}
            value={linha.unidade}
            onChange={muda("unidade")}
            maxLength={20}
            disabled={travada}
            className={CAMPO_DA_GRADE}
          />
        ) : (
          linha.unidade || "—"
        )}
      </span>
      <div role="cell" className={celula("flex-col items-stretch gap-1 md:flex-row md:items-center md:justify-end")}>
        <RotuloDoCampo>Valor</RotuloDoCampo>
        {origem === "alterado" && linha.precoTabela ? (
          <s className="text-sm font-semibold tabular-nums text-muted-foreground">{formatarDecimal(linha.precoTabela, 2)}</s>
        ) : null}
        {origem === "ajuste" ? <span className="font-bold">−</span> : null}
        <Input
          aria-label={`Valor unitário · ${rotulo}`}
          inputMode="decimal"
          value={linha.preco}
          onChange={muda("preco")}
          disabled={travada}
          className={cn(
            CAMPO_DA_GRADE,
            "w-24 text-right tabular-nums",
            origem === "alterado" && "font-extrabold text-warning-soft-foreground",
          )}
        />
      </div>
      <div role="cell" className={celula("flex-col items-stretch gap-1 md:flex-row md:items-center md:justify-end")}>
        <RotuloDoCampo>Quantidade</RotuloDoCampo>
        {origem === "ajuste" ? (
          <span className="font-bold">1</span>
        ) : (
          <Input
            id={idDaQuantidade(linha.chave)}
            aria-label={`Quantidade · ${rotulo}`}
            inputMode="decimal"
            value={linha.quantidade}
            onChange={muda("quantidade")}
            onKeyDown={(evento) => {
              if (evento.key === "Enter") {
                evento.preventDefault();
                onEnterNaQuantidade();
              }
            }}
            disabled={travada}
            className={cn(CAMPO_DA_GRADE, "w-16 text-right font-bold tabular-nums")}
          />
        )}
      </div>
      <span role="cell" className={cn(celula("items-center justify-between md:justify-end"), "font-extrabold tabular-nums")}>
        <RotuloDoCampo>Total</RotuloDoCampo>
        {valor(totalCents)}
      </span>
      <span role="cell" className={cn(celula("items-center justify-center", true), "px-1")}>
        {editavel ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Remover · ${rotulo}`}
            onClick={onRemover}
            disabled={travada}
            className="size-8"
          >
            <X aria-hidden="true" />
          </Button>
        ) : null}
      </span>
    </div>
  );
}

function Sugestoes({
  itens,
  desabilitado,
  onAdicionar,
}: {
  itens: ItemDaTabela[];
  desabilitado: boolean;
  onAdicionar: (item: ItemDaTabela) => void;
}) {
  return (
    <div
      role="row"
      className="flex flex-wrap items-center gap-2 border-t border-dashed border-border bg-background py-2 pl-20 pr-5 text-muted-foreground"
    >
      <CornerDownRight className="size-4 shrink-0" aria-hidden="true" />
      {itens.map((item) => (
        <button
          key={item.lpuItemId}
          type="button"
          onClick={() => onAdicionar(item)}
          disabled={desabilitado}
          className="inline-flex h-7 items-center gap-1.5 rounded-full border border-dashed border-muted-foreground bg-card px-3 text-xs font-bold text-foreground hover:border-solid hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Plus className="size-3" aria-hidden="true" />
          {`${[item.codigo, item.servico].filter(Boolean).join(" ")} · ${formatarDecimal(item.preco, 2)}${item.unidade ? ` / ${item.unidade}` : ""}`}
        </button>
      ))}
    </div>
  );
}

function Itens(props: MontarViewProps & { forcarErros?: boolean }) {
  const { form, onForm, acoes, catalogo, dados } = props;
  const [tocadas, setTocadas] = useState<ReadonlySet<string>>(new Set());
  const editavel = acoes.editavel;
  const travada = travado(props);
  const contador = useRef(0);
  const [foco, setFoco] = useState<{ chave: string; campo: CampoDoFoco } | null>(null);
  const [sugestaoDe, setSugestaoDe] = useState<string | null>(null);
  const previa = previaDosTotais(form.linhas);
  const lista = Array.isArray(catalogo) ? catalogo : [];
  const porId = new Map(lista.map((item) => [item.lpuItemId, item]));

  useEffect(() => {
    if (!foco) return;
    const campo = document.getElementById(idDoCampo(foco.chave, foco.campo));
    if (campo instanceof HTMLInputElement) {
      campo.focus();
      campo.select();
    }
    setFoco(null);
  }, [foco, form.linhas]);

  const novaChave = () => {
    contador.current += 1;
    return `nova-${Date.now()}-${contador.current}`;
  };
  const adicionar = (resultado: { linhas: LinhaForm[]; foco: string; campo?: CampoDoFoco }) => {
    onForm((atual) => ({ ...atual, linhas: resultado.linhas }));
    setFoco({ chave: resultado.foco, campo: resultado.campo ?? "quantidade" });
  };
  const focarBusca = () => document.getElementById(ID_DA_BUSCA)?.focus();
  const tabelaRotulo = dados.tabelaNome ? `${dados.tabelaNome} · ${dados.variante}` : "Sem tabela";

  return (
    <section aria-label="Itens" className="rounded-lg border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <h3 className="flex items-center gap-2 text-base font-extrabold">
          Itens
          <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-foreground/10 px-1.5 text-xs font-bold">
            {form.linhas.length}
          </span>
        </h3>
        <span className="text-sm font-bold text-muted-foreground">{tabelaRotulo}</span>
      </div>
      <div className="md:overflow-x-auto">
        <div role="table" aria-label="Itens do orçamento" className="md:min-w-[63rem]">
          <div role="row" className={cn(COLUNAS, "hidden border-t border-muted bg-background text-sm font-bold text-muted-foreground md:grid")}>
            <span role="columnheader" className={celula()}>
              Código
            </span>
            <span role="columnheader" className={celula()}>
              Item
            </span>
            <span role="columnheader" className={celula()}>
              Serviço
            </span>
            <span role="columnheader" className={celula()}>
              Unid.
            </span>
            <span role="columnheader" className={celula("items-center justify-end")}>
              Valor unit.
            </span>
            <span role="columnheader" className={celula("items-center justify-end")}>
              Qtd
            </span>
            <span role="columnheader" className={celula("items-center justify-end")}>
              Total
            </span>
            <span role="columnheader" className={celula(undefined, true)} />
          </div>
          {form.linhas.map((linha) => {
            const origemDaSugestao = sugestaoDe === linha.chave && linha.lpuItemId ? porId.get(linha.lpuItemId) : undefined;
            const irmaos = editavel && origemDaSugestao ? servicosIrmaos(origemDaSugestao, lista, form.linhas) : [];
            return (
              <div key={linha.chave} className="contents">
                <LinhaDaGrade
                  linha={linha}
                  totalCents={previa.porLinha[linha.chave] ?? null}
                  editavel={editavel}
                  travada={travada}
                  mostrarErros={Boolean(linha.id) || tocadas.has(linha.chave) || Boolean(props.forcarErros)}
                  onBlur={() => setTocadas((atual) => new Set(atual).add(linha.chave))}
                  onMuda={(nova) =>
                    onForm((atual) => ({
                      ...atual,
                      linhas: atual.linhas.map((item) => (item.chave === nova.chave ? nova : item)),
                    }))
                  }
                  onRemover={() =>
                    onForm((atual) => ({
                      ...atual,
                      linhas: removerLinha(atual.linhas, linha.chave),
                    }))
                  }
                  onEnterNaQuantidade={focarBusca}
                />
                {irmaos.length ? (
                  <Sugestoes
                    itens={irmaos}
                    desabilitado={travada}
                    onAdicionar={(item) => adicionar(adicionarSugestao(form.linhas, linha.chave, item, novaChave()))}
                  />
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
      {editavel ? (
        <div className="flex flex-wrap items-center gap-2.5 border-t border-muted px-5 py-3 sm:pl-20">
          <BuscaDeItem
            catalogo={catalogo}
            desabilitado={travada}
            onAdicionar={(item) => {
              const resultado = adicionarDaTabela(form.linhas, item, novaChave());
              adicionar(resultado);
              setSugestaoDe(resultado.foco);
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={travada}
            onClick={() => adicionar(adicionarAvulsa(form.linhas, novaChave()))}
          >
            <Plus aria-hidden="true" />
            Item avulso
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={travada}
            onClick={() => adicionar(adicionarAjuste(form.linhas, novaChave()))}
          >
            <Plus aria-hidden="true" />
            Ajuste
          </Button>
          {/* A tabela que ainda não veio: a busca espera por ela, e a espera aparece aqui (parte 13g). */}
          {catalogo === "carregando" ? <CarregandoNaRegiao rotulo="Carregando a tabela…" onTentar={props.leituraDoCatalogo?.tentar} /> : null}
          {catalogo === "erro" ? (
            <FalhaAoVivo leitura={props.leituraDoCatalogo ?? SEM_NOVA_TENTATIVA} mensagem="Não foi possível carregar a tabela." />
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

// --- Rodapé ------------------------------------------------------------------------------

function Rodape(
  props: MontarViewProps & {
    totais: {
      subtotal: number | null;
      ajustes: number | null;
      total: number | null;
    };
  },
) {
  const { form, onForm, totais } = props;
  const desabilitado = travado(props);
  return (
    <div className="flex flex-wrap items-stretch gap-5">
      <Bloco rotulo="Condições" className="flex-[1.3_1_22rem]">
        <Textarea
          aria-label="Condições"
          rows={5}
          value={form.condicoes}
          onChange={(evento) => onForm((atual) => ({ ...atual, condicoes: evento.target.value }))}
          maxLength={4000}
          disabled={desabilitado}
        />
      </Bloco>
      <Bloco rotulo="Observações internas" className="flex-[1_1_18rem]">
        <Textarea
          aria-label="Observações internas"
          rows={5}
          value={form.observacoes}
          onChange={(evento) => onForm((atual) => ({ ...atual, observacoes: evento.target.value }))}
          maxLength={4000}
          disabled={desabilitado}
        />
      </Bloco>
      <section aria-label="Totais" className="flex flex-[0_1_20rem] flex-col gap-2.5 rounded-lg border border-border bg-card p-5">
        <div className="flex items-baseline justify-between gap-3 text-sm">
          <span className="font-semibold text-muted-foreground">Subtotal</span>
          <b className="font-bold tabular-nums">{reais(totais.subtotal)}</b>
        </div>
        <div className="flex items-baseline justify-between gap-3 text-sm">
          <span className="font-semibold text-muted-foreground">Ajustes</span>
          <b className="font-bold tabular-nums">{reais(totais.ajustes)}</b>
        </div>
        <div className="flex items-baseline justify-between gap-3 border-t border-border pt-2.5 text-lg">
          <span className="font-extrabold">Total</span>
          <b className="font-extrabold tabular-nums">{reais(totais.total)}</b>
        </div>
      </section>
    </div>
  );
}

/**
 * Os totais que a tela mostra: os do servidor sem mudança; com mudança, a
 * prévia (lib/dominio) das linhas que já têm valor. A linha incompleta fica
 * sem valor na grade e diz o que falta; não zera o resto.
 */
function totaisDaTela(props: MontarViewProps) {
  if (!props.sujo) {
    return {
      subtotal: props.dados.subtotalCents,
      ajustes: props.dados.ajustesCents,
      total: props.dados.totalCents,
    };
  }
  const previa = previaDosTotais(props.form.linhas);
  return {
    subtotal: previa.subtotalCents,
    ajustes: previa.ajustesCents,
    total: previa.totalCents,
  };
}

/** O que a Operação executou e revisou, por linha, e o aditivo que ela pediu (parte 3.10c). Sem valor. */
function ExecucaoNaOperacao({ execucao }: { execucao: ExecucaoDaOperacao }) {
  return (
    <section aria-label="Execução na Operação" className="flex flex-col gap-3 rounded-lg border border-border bg-card p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-extrabold">Execução na Operação</h2>
        <span className="text-sm font-semibold text-muted-foreground">{execucao.titulo}</span>
      </div>
      {execucao.aditivo ? (
        <p className="rounded-md border border-amber-soft-border bg-amber-soft px-4 py-2.5 text-sm font-semibold text-amber-soft-foreground">
          Aditivo pedido pela Operação · {itensDoAditivoEmTexto(execucao.aditivo.itens)}
        </p>
      ) : null}
      {execucao.linhas.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs font-bold uppercase tracking-wide text-muted-foreground">
                <th className="py-2 pr-3">Item</th>
                <th className="px-2 py-2 text-right">Executado</th>
                <th className="px-2 py-2 text-right">A cobrar</th>
                <th className="px-2 py-2 text-right">Absorvido</th>
                <th className="py-2 pl-2 text-right">Aditivo</th>
              </tr>
            </thead>
            <tbody>
              {execucao.linhas.map((linha) => (
                <tr key={linha.item} className="border-b border-border last:border-b-0 font-semibold">
                  <td className="py-2 pr-3">
                    {linha.item}
                    {linha.unidade ? <span className="ml-1.5 text-xs text-muted-foreground">{linha.unidade}</span> : null}
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums">{linha.executado}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{linha.aCobrar}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{linha.absorvido}</td>
                  <td className="py-2 pl-2 text-right tabular-nums">{linha.aditivo}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

function dataHoraDaVistoria(instante: string): string {
  const data = new Date(instante);
  if (Number.isNaN(data.getTime())) return instante;
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .format(data)
    .replace(",", "");
}

/**
 * A vistoria da Operação na montagem (parte 3.11e): os itens levantados, os
 * ambientes com as fotos, as medidas, o acesso e as observações. "Carregar
 * itens no orçamento" põe os itens nas linhas pela tabela; o que a tabela
 * não tem fica dito, para lançar à mão. Sem valor.
 */
function VistoriaNoOrcamento(props: MontarViewProps & { vistoria: VistoriaNoComercial }) {
  const { vistoria, form, onForm, catalogo, fotosDaVistoria = {} } = props;
  const contador = useRef(0);
  const lista = Array.isArray(catalogo) ? catalogo : [];
  const fora = Array.isArray(catalogo) ? foraDaTabelaDaVistoria(vistoria, catalogo) : [];
  const carregada = form.vistoriaOs === vistoria.os;
  const pode = !travado(props) && Array.isArray(catalogo) && !carregada && vistoria.itens.length > fora.length;
  const dados: Array<[string, string]> = [
    ...vistoria.medidas.map((medida): [string, string] => [medida.nome, medida.valor]),
    ...([
      ["Horário de carga", vistoria.acesso.horarioDeCarga],
      ["Vaga de carga", vistoria.acesso.vagaDeCarga],
    ].filter((linha): linha is [string, string] => Boolean(linha[1])) as Array<[string, string]>),
  ];
  return (
    <section aria-label="Vistoria da Operação" className="flex flex-col gap-4 rounded-lg border border-border bg-card p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-extrabold">Vistoria da Operação</h2>
        <span className="text-sm font-semibold text-muted-foreground">
          OS {vistoria.os} · {dataHoraDaVistoria(vistoria.enviadaEm)}
        </span>
      </div>
      {vistoria.itens.length ? <p className="text-sm font-semibold">{itensDaVistoriaEmTexto(vistoria.itens)}</p> : null}
      {fora.length ? (
        <p className="rounded-md border border-amber-soft-border bg-amber-soft px-4 py-2.5 text-sm font-semibold text-amber-soft-foreground">
          Fora da tabela · {itensDaVistoriaEmTexto(fora)}
        </p>
      ) : null}
      {carregada ? (
        <p className="text-sm font-semibold text-success-soft-foreground">Itens carregados no orçamento</p>
      ) : pode ? (
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              onForm((atual) => ({
                ...atual,
                linhas: carregarVistoria(atual.linhas, vistoria, lista, () => {
                  contador.current += 1;
                  return `vistoria-${Date.now()}-${contador.current}`;
                }),
                vistoriaOs: vistoria.os,
              }))
            }
          >
            <ClipboardList aria-hidden="true" />
            Carregar itens no orçamento
          </Button>
        </div>
      ) : null}
      {vistoria.ambientes.length ? (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {vistoria.ambientes.map((ambiente) => (
            <li key={ambiente.nome} className="flex flex-col gap-2 rounded-md border border-border p-3">
              <span className="text-sm font-bold">{ambiente.nome}</span>
              {ambiente.itens.length ? <span className="text-xs font-semibold text-muted-foreground">{itensDaVistoriaEmTexto(ambiente.itens)}</span> : null}
              {ambiente.fotos.length ? (
                <ul className="grid grid-cols-4 gap-1.5">
                  {ambiente.fotos.map((caminho, indice) => (
                    <li key={caminho} className="aspect-square overflow-hidden rounded border border-border bg-muted">
                      {fotosDaVistoria[caminho] ? (
                        <img src={fotosDaVistoria[caminho]} alt={`${ambiente.nome} · foto ${indice + 1}`} className="size-full object-cover" loading="lazy" />
                      ) : (
                        <span className="sr-only">{`${ambiente.nome} · foto ${indice + 1}`}</span>
                      )}
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {dados.length ? (
        <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm sm:grid-cols-[12rem_minmax(0,1fr)]">
          {dados.map(([rotulo, valor]) => (
            <div key={rotulo} className="contents">
              <dt className="font-semibold text-muted-foreground">{rotulo}</dt>
              <dd className="font-semibold">{valor}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {vistoria.observacoes ? <p className="whitespace-pre-line text-sm">{vistoria.observacoes}</p> : null}
    </section>
  );
}

/**
 * Os orçamentos parecidos na montagem (parte 5.3c): as demandas fechadas do
 * mesmo cliente com os mesmos itens, em quantidades parecidas, com o orçado e
 * o realizado de cada uma. "Usar as quantidades" só preenche as linhas; quem
 * salva é a pessoa.
 */
function OrcamentosParecidos(props: MontarViewProps & { parecidos: Parecidos }) {
  const { parecidos, form, onForm, catalogo } = props;
  const contador = useRef(0);
  const lista = Array.isArray(catalogo) ? catalogo : [];
  return (
    <section aria-label="Orçamentos parecidos" className="flex flex-col gap-4 rounded-lg border border-border bg-card p-5">
      <h2 className="text-base font-extrabold">Orçamentos parecidos</h2>
      <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-3">
        {parecidos.casos.map((caso) => {
          const fechamento = fechamentoEmTexto(caso);
          const usadas = quantidadesUsadas(form.linhas, caso, lista);
          const pode = !travado(props) && !usadas && itensParaUsar(caso, lista).length > 0;
          const dados = (
            [
              ["Orçado", valorDoCaso(caso.orcado_cents)],
              ["Realizado", valorDoCaso(caso.realizado_cents)],
              ["Executado", periodoEmTexto(caso)],
              ["Trabalho", trabalhoEmTexto(caso)],
            ] as Array<[string, string | null]>
          ).filter((linha): linha is [string, string] => linha[1] !== null);
          return (
            <li key={caso.demanda} className="flex flex-col gap-3 rounded-md border border-border p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <Link href={hrefDoOrcamento(caso.demanda)} className="text-sm font-extrabold text-foreground underline underline-offset-2">
                  Demanda {caso.demanda}
                </Link>
                <span className="text-sm font-bold">{semelhancaEmTexto(caso)}</span>
              </div>
              {caso.titulo || fechamento ? (
                <div className="flex flex-col gap-0.5">
                  {caso.titulo ? <span className="text-sm font-semibold">{caso.titulo}</span> : null}
                  {fechamento ? <span className="text-xs font-semibold text-muted-foreground">{fechamento}</span> : null}
                </div>
              ) : null}
              <table className="w-full text-sm">
                <caption className="sr-only">Itens da demanda {caso.demanda}</caption>
                <thead>
                  <tr className="text-xs text-muted-foreground">
                    <th scope="col" className="py-1 pr-2 text-left font-semibold">
                      Item
                    </th>
                    <th scope="col" className="py-1 pr-2 text-right font-semibold">
                      Orçado
                    </th>
                    <th scope="col" className="py-1 text-right font-semibold">
                      Realizado
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {caso.itens.map((item) => (
                    <tr key={item.lpu_item_id ?? item.item} className="border-t border-border">
                      <th scope="row" className="py-1 pr-2 text-left font-semibold">
                        {item.item}
                      </th>
                      <td className="whitespace-nowrap py-1 pr-2 text-right tabular-nums">{quantidadeDoCaso(item.orcado, item.unidade)}</td>
                      <td className="whitespace-nowrap py-1 text-right tabular-nums">{quantidadeDoCaso(item.realizado, item.unidade)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                {dados.map(([rotulo, texto]) => (
                  <div key={rotulo} className="contents">
                    <dt className="font-semibold text-muted-foreground">{rotulo}</dt>
                    <dd className="font-semibold tabular-nums">{texto}</dd>
                  </div>
                ))}
              </dl>
              {usadas ? (
                <p className="text-sm font-semibold text-success-soft-foreground">Quantidades da demanda {caso.demanda} no orçamento</p>
              ) : pode ? (
                <div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={`Usar as quantidades da demanda ${caso.demanda}`}
                    onClick={() =>
                      onForm((atual) => ({
                        ...atual,
                        linhas: usarQuantidades(atual.linhas, caso, lista, () => {
                          contador.current += 1;
                          return `parecido-${Date.now()}-${contador.current}`;
                        }),
                      }))
                    }
                  >
                    <Copy aria-hidden="true" />
                    Usar as quantidades
                  </Button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function MontarView(props: MontarViewProps) {
  const totais = totaisDaTela(props);
  const [forcarErros, setForcarErros] = useState(false);
  const marcarEnvio = (acao: () => void) => () => {
    setForcarErros(true);
    acao();
  };
  const handlers = {
    ...props.handlers,
    salvar: marcarEnvio(props.handlers.salvar),
    enviar: marcarEnvio(props.handlers.enviar),
    previaSalva: marcarEnvio(props.handlers.previaSalva),
    enviarCliente: marcarEnvio(props.handlers.enviarCliente),
    enviarDispensado: marcarEnvio(props.handlers.enviarDispensado),
  };
  const { aviso, dados } = props;
  // O aviso do recálculo fica escrito, sem região viva solta: o Anunciador o diz uma vez (o "Orçamento salvo" é do toast).
  useAnunciarAoMudar(aviso?.tipo === "info" ? aviso.texto : null);
  return (
    <div className="v3 flex flex-col gap-5 text-foreground">
      <Cabecalho {...props} handlers={handlers} totalCents={totais.total} />
      {props.leitura ? <FaixaAoVivo leitura={props.leitura} objeto="orçamento" /> : null}
      {props.desatualizado && props.sujo ? (
        <p
          role="alert"
          className="rounded-md border border-amber-soft-border bg-amber-soft px-4 py-3 text-sm font-semibold text-amber-soft-foreground"
        >
          O orçamento mudou enquanto você editava. Ao salvar, o servidor recusa e o orçamento recarrega.
        </p>
      ) : null}
      {aviso ? (
        <p
          role={aviso.tipo === "erro" ? "alert" : undefined}
          className={cn(
            "rounded-md border px-4 py-3 text-sm font-semibold",
            aviso.tipo === "erro"
              ? "border-destructive-soft-border bg-destructive-soft text-destructive-soft-foreground"
              : "border-info-soft-border bg-info-soft text-info-soft-foreground",
          )}
        >
          {aviso.texto}
        </p>
      ) : null}
      {dados.status === "rascunho" && dados.devolucao ? (
        <section
          aria-label="Devolução"
          className="flex flex-col gap-1 rounded-lg border border-warning-soft-border bg-warning-soft px-5 py-4 text-warning-soft-foreground"
        >
          <b className="text-sm font-extrabold">{dados.devolucao.detalhe}</b>
          {dados.devolucao.nota ? <p className="text-sm font-semibold">{dados.devolucao.nota}</p> : null}
        </section>
      ) : null}
      {dados.operacao ? <ExecucaoNaOperacao execucao={dados.operacao} /> : null}
      {dados.vistoria ? <VistoriaNoOrcamento {...props} vistoria={dados.vistoria} /> : null}
      <div className="flex flex-wrap items-stretch gap-5">
        <Pedido {...props} />
        <Execucao {...props} />
        <Locais {...props} />
      </div>
      <Itens {...props} forcarErros={forcarErros} />
      {props.acoes.editavel && props.parecidos?.casos.length ? <OrcamentosParecidos {...props} parecidos={props.parecidos} /> : null}
      <Rodape {...props} totais={totais} />
    </div>
  );
}

/**
 * Carregando, não encontrado ou erro, no lugar da tela (carregamento v2,
 * parte 13g): lendo, a caixa e "Carregando o orçamento…" aos 300 ms, que
 * continua a espera da tela; na falha, o aviso com "Tentar de novo".
 */
export function EstadoDoOrcamento({
  estado,
  leitura = SEM_NOVA_TENTATIVA,
}: {
  estado: "carregando" | "nao_encontrado" | "erro";
  /** A nova tentativa das leituras do orçamento. */
  leitura?: NovaTentativa;
}) {
  const caixa = "rounded-lg border border-border bg-card px-5 py-7";
  return (
    <div className="v3 flex flex-col gap-5 text-foreground">
      <h1 className="text-3xl font-extrabold tracking-tight">Orçamento</h1>
      {estado === "carregando" ? (
        <CarregandoNaRegiao rotulo="Carregando o orçamento…" continuaARota onTentar={leitura.tentar} className={caixa} />
      ) : estado === "erro" ? (
        <FalhaAoVivo leitura={leitura} mensagem="Não foi possível carregar o orçamento." className={caixa} />
      ) : (
        <p className={cn(caixa, "text-center text-sm font-bold text-muted-foreground")}>Orçamento não encontrado</p>
      )}
    </div>
  );
}
