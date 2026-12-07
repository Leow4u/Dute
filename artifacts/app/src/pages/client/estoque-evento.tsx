/*
 * O Estoque do portal montando o evento (docs/superpowers/specs/2026-11-26-eventos-design.md,
 * "As telas › Portal"; prancha docs/mockups/EventosPortalEstoque.dc.html): a
 * faixa do evento antes da barra, o painel "Itens do evento" (a coluna ao lado
 * do catálogo na janela larga, a gaveta abaixo dela) e a gravação dos itens
 * pelo saveEventEdition. Toda gravação leva a lista inteira, reduzida aos seis
 * campos de entrada, com o expected_edicao da base de onde ela saiu, e uma
 * por vez. O estoque.tsx liga as três peças ao ?evento= da edição em
 * rascunho; nada aqui importa o estoque.tsx.
 */
import { useEffect, useId, useReducer, useRef, useState, type Ref } from "react";
import { LIMITES, nomeComTamanho, nomeSemTamanho } from "@workspace/dominio";
import { CalendarDays, Check, Package, Search, X } from "lucide-react";

import { AvisoDaReserva } from "@/features/eventos/aviso-da-reserva";
import { DisponibilidadeNoPeriodo, SaldoNoPeriodo } from "@/features/eventos/disponibilidade-no-periodo";
import { consultaDoRascunho, RESERVA_POR_PERIODO } from "@/lib/eventos/reserva";
import { BotaoDeAcao, type EstadoDaAcao } from "@/components/ui/botao-de-acao";
import { Button } from "@/components/ui/button";
import { AvisoDaAcaoDoDialogo, CLASSE_DO_ESMAECIDO, CLASSE_DO_TRAVADO, useDialogoEmAcao } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { toqueRepetido } from "@/lib/campo/toque-unico";
import { useAnuncio } from "@/lib/carregando/anunciador";
import { useEspera } from "@/lib/carregando/use-espera";
import { periodoDaEdicao } from "@/lib/eventos/cronograma";
import { ATRASO_DO_AUTOSAVE_MS } from "@/lib/eventos/formulario";
import {
  faltasDeSaldo,
  fotoDoItem,
  itemDeEntrada,
  produtoDoSku,
  resumoDosItens,
  textoDasFaltas,
  textoDoMostrando,
  type ItemLido,
  type ProdutoDoEstoque,
} from "@/lib/eventos/itens";
import { ITENS_A_VISTA_NO_PAINEL, codigoDaFamilia, itensDoPainel, textoDoDisponivel, textoDoVerTodos } from "@/lib/eventos/itens-do-estoque";
import type { EdicaoView } from "@/lib/eventos/tipos";
import { podeReceberFoco, vigiarFocoDeVolta } from "@/lib/foco-de-volta";
import { cn } from "@/lib/utils";
import type { ErroDaCallable } from "@/lib/wms/erro-da-callable";
import { salvarEdicao } from "@/lib/wms/eventos";

import { QuantityStepper } from "./quantity-stepper";

// ------------------------------------------------------------- a gravação

/** O painel junta as mudanças de um segundo numa gravação, como o salvamento automático do formulário. */
export const GRAVAR_APOS_MS = ATRASO_DO_AUTOSAVE_MS;

/** Quem espera a lista chegar ao servidor: o toque do cartão, o "Voltar ao evento". */
type Espera = { resolver: () => void; rejeitar: (erro: unknown) => void };

/**
 * A lista que espera a vez: a do `gravarDepois`, no relógio, ou a que espera
 * a gravação a caminho (`urgente`). `base` é o `edicao` de onde ela saiu;
 * `null` quando saiu da lista a caminho, e vale o que essa gravação devolver.
 */
type ListaPendente = { itens: ItemLido[]; base: number | null; urgente: boolean; esperas: Espera[] };

type ListaACaminho = { itens: ItemLido[]; esperas: Espera[] };

/**
 * A fila de uma edição, pelo id dela: a lista que espera, a que está a
 * caminho, a resposta, o relógio e quem espera são dela. O ?evento= que troca
 * com o Estoque montado (o voltar do navegador) abre a fila de outra, e uma
 * não leva nada da outra.
 */
type FilaDaEdicao = {
  id: string;
  pendente: ListaPendente | null;
  aCaminho: ListaACaminho | null;
  /** A edição que a última gravação devolveu: vale enquanto a escuta não traz uma igual ou mais nova. */
  resposta: EdicaoView | null;
  timer: ReturnType<typeof setTimeout> | null;
};

export type GravacaoDosItens = {
  /** A lista em vigor da edição aberta: a que espera, a que está a caminho ou a do documento mais novo. Toda mudança se monta sobre ela. */
  itens: ItemLido[];
  /** Grava na edição aberta, na vez dela, logo depois da que está a caminho; a promessa relança a recusa. */
  gravarAgora: (itens: readonly ItemLido[]) => Promise<void>;
  /** Grava na edição aberta a última lista, `GRAVAR_APOS_MS` depois da última mudança. */
  gravarDepois: (itens: readonly ItemLido[]) => void;
  /** Uma gravação da edição aberta está a caminho (a espera do `gravarDepois` não conta). */
  pendente: boolean;
  /**
   * Manda na hora a lista da edição aberta que espera o relógio e só resolve
   * com a fila dela vazia: o que se grava durante a espera entra nela. A
   * promessa relança a recusa.
   */
  terminar: () => Promise<void>;
  /**
   * Para o relógio e solta, sem mandar, a lista que espera da edição dada (sem
   * o id, a da aberta): quem a esperava recebe a recusa, o `aoFalhar` não é
   * chamado, e a que está a caminho termina sozinha. Com o modo fechado (o
   * envio por outra aba), a edição já não chega aberta: passe o id dela.
   */
  descartar: (id?: string) => void;
};

/**
 * O documento mais novo entre o vivo e o que a última gravação devolveu, pelo
 * `edicao`: a resposta e a escuta chegam em qualquer ordem, e a escuta pode
 * trazer, depois da resposta, a versão de antes dela.
 */
function maisNova(viva: EdicaoView, resposta: EdicaoView | null): EdicaoView {
  return resposta && resposta.id === viva.id && resposta.edicao > viva.edicao ? resposta : viva;
}

/**
 * A gravação dos itens da edição no Estoque (o cartão, o painel e o diálogo
 * gravam por ela, e nada mais na tela chama `salvarEdicao`). Cada edição tem a
 * sua fila, e a lista em vigor, o `pendente` e as gravações são os da edição
 * aberta: a mudança feita numa nunca vai a outra. A lista em vigor é a que
 * espera ou está a caminho, senão a do documento mais novo; cada lista leva o
 * `edicao` da base de onde saiu (a seguinte à que está a caminho, o que ela
 * devolver), e uma gravação vai por vez, em cada edição. A recusa chama o
 * `aoFalhar` uma vez, com o id da edição recusada (a tela só fala dela quando
 * ela é a aberta), descarta a lista a caminho e a que esperava, e a lista
 * em vigor volta ao documento: a escuta já traz o do servidor, sem reler nem
 * invalidar nada. Saindo da tela, ou abrindo outra edição com ela montada, a
 * que espera o relógio vai na hora, e a que está a caminho termina sozinha. O
 * modo que fecha não é troca: a lista da que fechou fica no relógio dela, e a
 * tela decide (o `descartar` do envio por outra aba).
 */
export function useGravacaoDosItens(edicao: EdicaoView | null, aoFalhar: (erro: ErroDaCallable, id: string) => void): GravacaoDosItens {
  const [, redesenhar] = useReducer((vez: number) => vez + 1, 0);
  const filas = useRef(new Map<string, FilaDaEdicao>());
  const viva = useRef(edicao);
  viva.current = edicao;
  const falhar = useRef(aoFalhar);
  falhar.current = aoFalhar;

  const [acoes] = useState(() => {
    const porEdicao = filas.current;

    function pararORelogio(fila: FilaDaEdicao) {
      if (fila.timer) clearTimeout(fila.timer);
      fila.timer = null;
    }

    /** A lista que espera deixa o relógio: vai assim que a que está a caminho voltar. */
    function naVez(fila: FilaDaEdicao) {
      if (fila.pendente) fila.pendente.urgente = true;
      pararORelogio(fila);
    }

    /** A lista nova da edição aberta sai da lista em vigor dela: herda a base e quem a esperava. Sem edição aberta, nenhuma. */
    function novaLista(itens: readonly ItemLido[], urgente: boolean): { fila: FilaDaEdicao; lista: ListaPendente } | null {
      const aberta = viva.current;
      if (!aberta) return null;
      let fila = porEdicao.get(aberta.id);
      if (!fila) {
        fila = { id: aberta.id, pendente: null, aCaminho: null, resposta: null, timer: null };
        porEdicao.set(aberta.id, fila);
      }
      if (fila.pendente) {
        fila.pendente = { ...fila.pendente, itens: [...itens] };
      } else if (fila.aCaminho) {
        fila.pendente = { itens: [...itens], base: null, urgente: false, esperas: [] };
      } else {
        fila.pendente = { itens: [...itens], base: maisNova(aberta, fila.resposta).edicao, urgente: false, esperas: [] };
      }
      if (urgente) naVez(fila);
      return { fila, lista: fila.pendente };
    }

    function mandar(fila: FilaDaEdicao) {
      const lista = fila.pendente;
      if (fila.aCaminho || !lista?.urgente || lista.base === null) return;
      pararORelogio(fila);
      fila.pendente = null;
      const aCaminho: ListaACaminho = { itens: lista.itens, esperas: lista.esperas };
      fila.aCaminho = aCaminho;
      redesenhar();
      salvarEdicao({ id: fila.id, expected_edicao: lista.base, patch: { itens: lista.itens.map(itemDeEntrada) } }).then(
        (resposta) => {
          fila.aCaminho = null;
          fila.resposta = resposta.edition;
          // A que esperava saiu desta: leva o edicao que ela devolveu.
          if (fila.pendente && fila.pendente.base === null) fila.pendente.base = resposta.edicao;
          for (const espera of aCaminho.esperas) espera.resolver();
          mandar(fila);
          redesenhar();
        },
        (erro: unknown) => {
          const descartada = fila.pendente;
          fila.aCaminho = null;
          fila.pendente = null;
          pararORelogio(fila);
          falhar.current(erro as ErroDaCallable, fila.id);
          for (const espera of [...aCaminho.esperas, ...(descartada?.esperas ?? [])]) espera.rejeitar(erro);
          redesenhar();
        },
      );
    }

    function gravarAgora(itens: readonly ItemLido[]): Promise<void> {
      return new Promise<void>((resolver, rejeitar) => {
        const nova = novaLista(itens, true);
        if (!nova) {
          rejeitar(new Error("A edição não está aberta."));
          return;
        }
        nova.lista.esperas.push({ resolver, rejeitar });
        mandar(nova.fila);
        redesenhar();
      });
    }

    function gravarDepois(itens: readonly ItemLido[]) {
      const nova = novaLista(itens, false);
      if (!nova) return;
      const { fila, lista } = nova;
      // A que já está na vez (o toque do cartão, o terminar) leva esta junto, sem esperar o relógio.
      if (!lista.urgente) {
        pararORelogio(fila);
        fila.timer = setTimeout(() => {
          fila.timer = null;
          naVez(fila);
          mandar(fila);
        }, GRAVAR_APOS_MS);
      }
      redesenhar();
    }

    /** Espera a fila esvaziar: quando a última lista chega, confere se outra entrou na espera (o toque no "Gravando no evento…"). */
    function esvaziar(fila: FilaDaEdicao): Promise<void> {
      naVez(fila);
      const ultima = fila.pendente ?? fila.aCaminho;
      if (!ultima) return Promise.resolve();
      const espera = new Promise<void>((resolver, rejeitar) => {
        ultima.esperas.push({ resolver, rejeitar });
      });
      mandar(fila);
      return espera.then(() => esvaziar(fila));
    }

    function terminar(): Promise<void> {
      const fila = viva.current ? porEdicao.get(viva.current.id) : undefined;
      return fila ? esvaziar(fila) : Promise.resolve();
    }

    function descartar(id?: string) {
      const alvo = id ?? viva.current?.id;
      const fila = alvo === undefined ? undefined : porEdicao.get(alvo);
      if (!fila) return;
      pararORelogio(fila);
      const solta = fila.pendente;
      if (!solta) return;
      fila.pendente = null;
      const recusa = new Error("A lista não foi gravada.");
      for (const espera of solta.esperas) espera.rejeitar(recusa);
      redesenhar();
    }

    /** A lista da fila que espera o relógio vai agora; a que já está na vez vai sozinha, quando a que está a caminho voltar. */
    function soltar(fila: FilaDaEdicao) {
      if (!fila.pendente || fila.pendente.urgente) return;
      naVez(fila);
      mandar(fila);
    }

    /** Outra edição abriu com a tela montada: a lista das outras que espera o relógio vai agora, como no desmonte. */
    function abrir(id: string) {
      for (const fila of porEdicao.values()) if (fila.id !== id) soltar(fila);
    }

    /** Saindo da tela, a lista que espera o relógio, de cada edição, vai agora. */
    function sair() {
      for (const fila of porEdicao.values()) soltar(fila);
    }

    return { gravarAgora, gravarDepois, terminar, descartar, abrir, sair };
  });

  const idAberto = edicao?.id ?? null;
  // Sem edição (o modo fechado), nada abre: a lista da que fechou segue no relógio dela.
  useEffect(() => {
    if (idAberto) acoes.abrir(idAberto);
  }, [acoes, idAberto]);
  useEffect(() => acoes.sair, [acoes]);

  const fila = idAberto ? filas.current.get(idAberto) : undefined;
  const itens = edicao ? (fila?.pendente?.itens ?? fila?.aCaminho?.itens ?? maisNova(edicao, fila?.resposta ?? null).itens) : [];
  return {
    itens,
    gravarAgora: acoes.gravarAgora,
    gravarDepois: acoes.gravarDepois,
    pendente: Boolean(fila?.aCaminho),
    terminar: acoes.terminar,
    descartar: acoes.descartar,
  };
}

// ------------------------------------------------------------- a faixa

/** "3 itens", "1 peça". */
function contagem(quantos: number, um: string, muitos: string): string {
  return `${quantos.toLocaleString("pt-BR")} ${quantos === 1 ? um : muitos}`;
}

/** O gerúndio da gravação dos itens: o do "Voltar ao evento" que espera e o da linha da gravação na gaveta. */
const GRAVANDO_NO_EVENTO = "Gravando no evento…";

function BotaoVoltar({ estado, grande = false, onVoltar }: { estado: EstadoDaAcao; grande?: boolean; onVoltar: () => void }) {
  return (
    <BotaoDeAcao
      type="button"
      size={grande ? "lg" : "sm"}
      className={cn(grande && "w-full")}
      estado={estado}
      icone={<Check aria-hidden="true" />}
      rotulo="Voltar ao evento"
      andamento={GRAVANDO_NO_EVENTO}
      onClick={onVoltar}
    />
  );
}

/**
 * A gravação do painel a caminho, na gaveta que ela segura: no relógio da espera, aos 300 ms, a caixa e "Gravando no
 * evento…", com o anúncio, e pelo menos 500 ms na tela. A espera que acaba antes da vez do anúncio o tira da fila do
 * Anunciador. O "Voltar ao evento" fica no próprio estado, livre: o toque espera a fila e navega, como na faixa, e
 * daí a espera passa ao botão, sem vão e sem duas juntas. A linha à vista no toque fica até o indicador do botão
 * entrar, aos 300 ms do toque (o mesmo relógio do `BotaoDeAcao`), e sai nesse instante, sem o próprio mínimo; a que
 * ainda não tinha aparecido não entra.
 */
function GravandoNoEvento({ gravando, voltando }: { gravando: boolean; voltando: boolean }) {
  const doBotao = useEspera(voltando, { segurarMinimo: true });
  const [toque, setToque] = useState({ voltando, comALinha: false });
  const espera = useEspera(gravando && (!voltando || toque.comALinha), { segurarMinimo: true });
  // O toque guarda se a linha estava à vista: lido no render em que o "Voltar ao evento" entra em andamento.
  if (toque.voltando !== voltando) setToque({ voltando, comALinha: voltando && espera.visivel });
  const anunciar = useAnuncio();
  useEffect(() => (espera.visivel ? anunciar(GRAVANDO_NO_EVENTO.replace(/…$/, "")) : undefined), [espera.visivel, anunciar]);
  if (!espera.visivel || doBotao.visivel) return null;
  return (
    <p data-gravando-no-evento="" className="flex items-center gap-2 text-sm font-semibold">
      <Spinner calmo={espera.calmo} />
      {GRAVANDO_NO_EVENTO}
    </p>
  );
}

/**
 * A faixa do modo, antes da barra do catálogo: o evento, o período e o total
 * da lista em vigor ("Montando o evento B2B Conference Necton · 28 e 29/01/2027
 * · 100 itens · 2.000 peças no evento"), "Ver os N itens" e "Voltar ao evento"
 * (que espera a gravação pendente, com "Gravando no evento…").
 */
export function FaixaDoEvento({
  edicao,
  itens,
  estadoDoVoltar = "repouso",
  onVerTodos,
  onVoltar,
}: {
  edicao: EdicaoView;
  /** A lista em vigor (a da gravação), não a do documento. */
  itens: readonly ItemLido[];
  estadoDoVoltar?: EstadoDaAcao;
  onVerTodos: () => void;
  onVoltar: () => void;
}) {
  const periodo = periodoDaEdicao(edicao.cronograma);
  return (
    <div
      data-testid="faixa-do-evento"
      className="flex flex-wrap items-center gap-x-3 gap-y-2.5 rounded-lg border border-info-soft-border bg-info-soft px-4 py-3 text-sm text-info-soft-foreground"
    >
      <CalendarDays aria-hidden="true" className="size-4 shrink-0" />
      <p className="min-w-0 flex-1">
        Montando o evento <b className="font-bold text-foreground">{edicao.event_name}</b>
        {periodo ? ` · ${periodo} · ` : " · "}
        <b className="font-bold text-foreground">{resumoDosItens(itens)}</b> no evento
      </p>
      <span className="flex flex-wrap gap-2">
        {itens.length ? (
          <Button type="button" variant="outline" size="sm" onClick={onVerTodos}>
            {textoDoVerTodos(itens.length)}
          </Button>
        ) : null}
        <BotaoVoltar estado={estadoDoVoltar} onVoltar={onVoltar} />
      </span>
    </div>
  );
}

// ------------------------------------------------------------- o painel

/** Do X travado, só o ícone esmaece, como no BotaoFecharDoPainel: o anel do foco fica o cheio, com o recuo. */
const ICONE_ESMAECIDO = "[&_svg]:opacity-45 hover:[&_svg]:opacity-45";

/**
 * O fechar da gaveta (o X, e o "Recolher" que volta à coluna) e o do detalhe
 * do produto no modo: com a gravação segurando o painel, fica aria-disabled e
 * o toque não fecha (o diálogo em ação, parte 13a); aos 300 ms, esmaece. O X
 * (`soOIcone`) esmaece só o ícone; o "Recolher", que é texto, como o
 * Cancelar, esmaece inteiro. Fora de um diálogo, ou com ele livre, fecha como
 * sempre.
 */
export function useFecharTravado(onClose: () => void, { soOIcone = false }: { soOIcone?: boolean } = {}) {
  const dialogo = useDialogoEmAcao();
  const travado = Boolean(dialogo?.ocupado);
  return {
    "aria-disabled": travado || undefined,
    className: cn(travado && CLASSE_DO_TRAVADO, dialogo?.esmaecido && (soOIcone ? ICONE_ESMAECIDO : CLASSE_DO_ESMAECIDO)),
    onClick: (evento: { preventDefault: () => void }) => {
      if (travado || dialogo?.segura()) {
        evento.preventDefault();
        return;
      }
      onClose();
    },
  };
}

function FecharOPainel({ onClose }: { onClose: () => void }) {
  const { className, ...fechar } = useFecharTravado(onClose, { soOIcone: true });
  return (
    <Button type="button" variant="ghost" size="icon" aria-label="Fechar itens do evento" className={cn("h-9 w-9 text-muted-foreground max-md:h-11 max-md:w-11", className)} {...fechar}>
      <X aria-hidden="true" />
    </Button>
  );
}

/** O "Recolher" da gaveta que a "Tela cheia" da coluna abriu: volta à coluna, fechando a gaveta como o X. */
function RecolherParaAColuna({ onClose }: { onClose: () => void }) {
  const fechar = useFecharTravado(onClose);
  return (
    <Button type="button" variant="ghost" size="sm" {...fechar}>
      Recolher
    </Button>
  );
}

/**
 * O lugar do foco quando a linha do X sai do painel: o nome da linha que fica
 * no lugar dela (a de baixo, que sobe) ou, quando a tirada era a última à
 * vista, o da linha de cima. O nome recebe o foco com o tabindex -1, como o
 * título da coluna, e não muda nada: no −, o segundo Enter tirava uma peça da
 * outra linha; no campo da quantidade, as setas (o leitor de tela que segue
 * lendo, quem rola a página pelo teclado) mudavam o número dela, gravado um
 * segundo depois. Lido quando a linha sai; sem linha vizinha, nenhum, e fica o
 * vizinho do X ou o título da página.
 */
function nomeDaLinhaQueFica(x: HTMLElement): () => HTMLElement | null {
  const linha = x.closest("li");
  const vizinhas = [linha?.nextElementSibling, linha?.previousElementSibling];
  return () => {
    for (const vizinha of vizinhas) {
      if (!(vizinha instanceof HTMLElement) || !vizinha.isConnected) continue;
      const nome = vizinha.querySelector<HTMLElement>("[data-nome-da-linha]");
      if (podeReceberFoco(nome)) return nome;
    }
    return null;
  };
}

/**
 * Uma linha do painel: a foto, o nome com o tamanho, o código da família e o
 * disponível de hoje (só o código quando o SKU não está no Estoque), o
 * contador de 1 a `LIMITES.quantidade` e o X. O campo vazio ou o 0 não tira a
 * linha nem grava: tirar é só pelo X.
 */
function LinhaDoPainel({
  item,
  produtos,
  onQuantidade,
  onTirar,
}: {
  item: ItemLido;
  produtos: readonly ProdutoDoEstoque[];
  onQuantidade: (item: ItemLido, quantidade: number) => void;
  /** O X tocado: o painel confere o toque duplo e cuida do foco antes de tirar. */
  onTirar: (item: ItemLido, x: HTMLElement) => void;
}) {
  const nome = nomeComTamanho({ nome: item.product_name, codigo: item.client_item_code, tamanho: item.size });
  // O tamanho fica sempre à vista: o nome corta antes dele. Na coluna estreita, o nome inteiro cortado deixava iguais as
  // linhas dos tamanhos da mesma família ("Polo Masculino …").
  const semTamanho = nomeSemTamanho({ nome: item.product_name, codigo: item.client_item_code, tamanho: item.size });
  const tamanho = semTamanho && nome.startsWith(`${semTamanho} · `) ? nome.slice(semTamanho.length) : null;
  const produto = produtoDoSku(item.sku_code, produtos);
  const foto = fotoDoItem(item, produtos);
  const codigo = codigoDaFamilia(item);
  return (
    <li className="flex items-center gap-2.5 border-b border-border/40 px-4 py-2">
      <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted text-muted-foreground">
        {foto ? <img src={foto} alt="" loading="lazy" className="size-full object-cover" /> : <Package aria-hidden="true" className="size-4" />}
      </span>
      <span className="min-w-0 flex-1">
        {/* O nome recebe o foco quando a linha do X sai (nomeDaLinhaQueFica), com o anel do foco do sistema. */}
        <span data-nome-da-linha="" className="flex min-w-0 rounded-sm text-sm font-semibold focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-foco">
          {tamanho ? (
            <>
              <span className="truncate">{semTamanho}</span>
              <span className="shrink-0 whitespace-pre">{tamanho}</span>
            </>
          ) : (
            <span className="truncate">{nome}</span>
          )}
        </span>
        <span className="block truncate text-xs text-muted-foreground">
          {produto ? `${codigo} · ${textoDoDisponivel(Math.max(0, produto.available))}${RESERVA_POR_PERIODO ? " hoje" : ""}` : codigo}
        </span>
        <SaldoNoPeriodo sku={item.sku_code} />
      </span>
      <QuantityStepper
        compact
        min={1}
        max={LIMITES.quantidade}
        value={item.quantity}
        label={nome}
        onChange={(valor) => {
          const quantidade = Math.min(LIMITES.quantidade, Math.floor(valor));
          if (quantidade >= 1 && quantidade !== item.quantity) onQuantidade(item, quantidade);
        }}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-8 w-8 shrink-0 text-muted-foreground max-md:h-11 max-md:w-11"
        aria-label={`Tirar ${nome} do evento`}
        onClick={(evento) => onTirar(item, evento.currentTarget)}
      >
        <X aria-hidden="true" />
      </Button>
    </li>
  );
}

/**
 * O painel "Itens do evento": o evento e o total da lista em vigor, a falta
 * de saldo (a linha do formulário, `textoDasFaltas`), a busca quando a lista
 * passa do que o painel mostra, as linhas da mais recente para a mais antiga
 * (até `ITENS_A_VISTA_NO_PAINEL`; na tela cheia, todas), "Mostrando…", "Ver
 * os N itens" e o rodapé com o total e "Voltar ao evento". Na gaveta
 * (`onClose`), o X e, com a gravação a caminho (`gravando`), a espera dela no
 * rodapé; na coluna, sem eles.
 */
export function PainelDoEvento({
  edicao,
  itens,
  produtos,
  expanded,
  onToggleExpanded,
  onClose,
  recolherFecha = false,
  onQuantidade,
  onTirar,
  onVerTodos,
  onVoltar,
  estadoDoVoltar = "repouso",
  gravando = false,
  refDaBusca,
  className,
}: {
  edicao: EdicaoView;
  /** A lista em vigor (a da gravação), não a do documento. */
  itens: readonly ItemLido[];
  /** Os produtos do Estoque: a foto, o disponível de cada SKU e a falta de saldo. */
  produtos: readonly ProdutoDoEstoque[];
  expanded: boolean;
  onToggleExpanded: () => void;
  /** Na gaveta, o X que a fecha. */
  onClose?: () => void;
  /** Na gaveta que a "Tela cheia" da coluna abriu, "Recolher" volta à coluna: fecha a gaveta (`onClose`), com a trava do X. */
  recolherFecha?: boolean;
  onQuantidade: (item: ItemLido, quantidade: number) => void;
  onTirar: (item: ItemLido) => void;
  onVerTodos: () => void;
  onVoltar: () => void;
  /** O do toque no "Voltar ao evento" (o mesmo da faixa): a gravação do painel não o trava. */
  estadoDoVoltar?: EstadoDaAcao;
  /**
   * Na gaveta que a gravação segura, a gravação a caminho: a linha "Gravando no evento…" no rodapé. Com o "Voltar ao
   * evento" tocado, a espera passa ao botão quando o indicador dele entra. Na coluna, nada trava, e ela não entra.
   */
  gravando?: boolean;
  /** O campo da busca, para o "Itens do evento" do cabeçalho levar o foco a ele. */
  refDaBusca?: Ref<HTMLInputElement>;
  className?: string;
}) {
  const titulo = useId();
  // A busca só existe quando a lista passa do que o painel mostra; quando ela sai, o que estava escrito sai junto.
  const comBusca = itens.length > ITENS_A_VISTA_NO_PAINEL;
  const [busca, setBusca] = useState("");
  if (!comBusca && busca) setBusca("");
  const encontrados = itensDoPainel(itens, comBusca ? busca : "");
  const vistos = expanded ? encontrados : encontrados.slice(0, ITENS_A_VISTA_NO_PAINEL);
  const falta = RESERVA_POR_PERIODO ? null : textoDasFaltas(faltasDeSaldo(itens, produtos));
  const consulta = consultaDoRascunho(edicao.cronograma.map((m) => ({ tipo: m.tipo, ...m.previsto })), itens, edicao.customer_code);
  const pecas = itens.reduce((soma, item) => soma + item.quantity, 0);
  const buscaDoEvento = `Buscar entre os ${itens.length.toLocaleString("pt-BR")} itens do evento`;
  // Na coluna, o painel é a região complementar do catálogo, com o nome do título; na gaveta, o diálogo já tem o nome.
  const Raiz = onClose ? "div" : "aside";

  // O X tira a linha na hora, e a de baixo sobe para o lugar dela, com o X no mesmo ponto: o segundo clique do duplo
  // clique tirava outra linha, gravada sem aviso. Depois de uma retirada, todo X do painel espera a janela do toque
  // duplo do BotaoDeAcao.
  const ultimaRetirada = useRef<number | undefined>(undefined);
  function tirarDaLinha(item: ItemLido, x: HTMLElement) {
    const agora = Date.now();
    if (toqueRepetido(ultimaRetirada.current, agora)) return;
    ultimaRetirada.current = agora;
    // A linha sai na hora e leva o X com o foco: na coluna, ele vai ao nome da linha que fica no lugar dela, nunca
    // ao body (WCAG 2.4.3). Na gaveta, quem segura o foco é ela, como no painel do pedido.
    if (document.activeElement === x && !x.closest('[role="dialog"]')) vigiarFocoDeVolta(x, nomeDaLinhaQueFica(x));
    onTirar(item);
  }

  return (
    <Raiz
      data-testid="painel-do-evento"
      aria-labelledby={onClose ? undefined : titulo}
      className={cn("flex h-full min-h-0 flex-col overflow-hidden rounded-lg bg-card text-foreground", className)}
    >
      <div className="flex shrink-0 items-start justify-between gap-2.5 border-b border-border/60 px-4 py-3">
        <div className="min-w-0">
          <h2 id={titulo} className="text-base font-bold tracking-tight">
            Itens do evento
          </h2>
          <p className="text-xs text-muted-foreground">{`${edicao.event_name} · ${resumoDosItens(itens)}`}</p>
          <AvisoDaReserva consulta={consulta} />
          {falta ? <p className="mt-1 text-xs font-semibold text-warning-soft-foreground">{falta}</p> : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {expanded && recolherFecha && onClose ? (
            <RecolherParaAColuna onClose={onClose} />
          ) : (
            <Button type="button" variant="ghost" size="sm" onClick={onToggleExpanded}>
              {expanded ? "Recolher" : "Tela cheia"}
            </Button>
          )}
          {onClose ? <FecharOPainel onClose={onClose} /> : null}
        </div>
      </div>

      {itens.length ? (
        <>
          {comBusca ? (
            <div className="shrink-0 px-4 pt-2.5">
              <label className="relative block">
                <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  ref={refDaBusca}
                  type="search"
                  value={busca}
                  onChange={(evento) => setBusca(evento.target.value)}
                  placeholder={buscaDoEvento}
                  aria-label={buscaDoEvento}
                  className="h-9 pl-9 text-sm"
                />
              </label>
            </div>
          ) : null}
          <ul className="mt-1 min-h-0 flex-1 overflow-y-auto">
            <DisponibilidadeNoPeriodo consulta={consulta}>
            {vistos.map((item) => (
              <LinhaDoPainel key={item.sku_code} item={item} produtos={produtos} onQuantidade={onQuantidade} onTirar={tirarDaLinha} />
            ))}
            </DisponibilidadeNoPeriodo>
            {encontrados.length ? null : <li className="px-4 py-6 text-center text-sm text-muted-foreground">Nenhum item do evento com esse nome.</li>}
          </ul>
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
            {!expanded && encontrados.length ? <span className="text-muted-foreground">{textoDoMostrando(vistos.length, encontrados.length)}</span> : null}
            <Button type="button" variant="link" className="ml-auto font-bold" onClick={onVerTodos}>
              {textoDoVerTodos(itens.length)}
            </Button>
          </div>
        </>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <CalendarDays aria-hidden="true" className="size-6 text-muted-foreground" />
          <p className="font-medium">Nenhum item no evento</p>
        </div>
      )}

      <div className="flex shrink-0 flex-col gap-2.5 border-t border-border/60 px-4 py-3">
        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="text-muted-foreground">{contagem(itens.length, "item", "itens")}</span>
          <strong>{contagem(pecas, "peça", "peças")}</strong>
        </div>
        {/* Na gaveta que a gravação segura, a espera dela, em cima do "Voltar ao evento": o gerúndio aos 300 ms e os
            avisos dos 10 s e dos 70 s. Na coluna, nunca. Uma espera, um lugar: com o "Voltar ao evento" tocado, que
            espera a mesma fila, o gerúndio passa ao botão, como na faixa, e a linha que já estava à vista sai quando
            o indicador dele entra. */}
        <GravandoNoEvento gravando={gravando} voltando={estadoDoVoltar === "andamento"} />
        <AvisoDaAcaoDoDialogo className="w-full" />
        <BotaoVoltar estado={estadoDoVoltar} grande onVoltar={onVoltar} />
      </div>
    </Raiz>
  );
}
