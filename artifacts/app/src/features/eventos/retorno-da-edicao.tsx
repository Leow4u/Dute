import { useEffect, useMemo, useState, type ComponentProps } from "react";
import { Camera, Search } from "lucide-react";

import { BotaoDeAcao, type EstadoDaAcao } from "@/components/ui/botao-de-acao";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Input } from "@/components/ui/input";
import { formatarInstante } from "@/lib/eventos/cronograma";
import { campoDoInstante, instanteDoCampo, textoDoPrevisto } from "@/lib/eventos/ficha";
import { PAGINA_DO_VER_MAIS, textoDoMostrando, textoDoVerMais } from "@/lib/eventos/itens";
import {
  LINHAS_A_VISTA_NO_RETORNO,
  coletaNoFiltro,
  contagens,
  distribuidosDaColeta,
  entradaDoRetorno,
  filtrarLinhas,
  fraseDoRodape,
  linhasIniciais,
  mudarLinha,
  podeConfirmarRetorno,
  podeSemEstoque,
  type DevolucaoParaLigar,
  preencherIguais,
  problemaDaLinha,
  totaisDaTela,
  type FiltroDoRetorno,
  type LinhaDaTela,
} from "@/lib/eventos/retorno";
import type { EdicaoView, ReceberRetorno } from "@/lib/eventos/tipos";
import { cn } from "@/lib/utils";
import { SeletorDaAdocao } from "./seletor-da-adocao";

import { BotaoDeArquivo } from "./botao-de-arquivo";

/**
 * O retorno da edição ao estoque na ficha da Armazenagem
 * (docs/superpowers/specs/2026-11-26-eventos-design.md, "O retorno ao
 * estoque"; prancha docs/mockups/EventosWmsFicha.dc.html; eventos, parte 9).
 * No evento, para quem opera: a chegada, uma linha por item que foi (o que
 * voltou, as avariadas e a observação), os filtros, a coleta, as fotos do
 * retorno e o "Confirmar retorno". Retornada ou fechada, o que voltou, só de
 * leitura. Sem valor algum. Sem legenda: só rótulos, dados e ações.
 */

/** O campo "Chegou em": o "Registrar retorno" da linha do momento leva o foco a ele. */
export const ID_DO_CHEGOU_EM = "retorno-chegou-em";

export type PropsDoRetorno = {
  /** Quem opera o armazém, com a edição no evento. */
  podeRegistrar: boolean;
  devolucoes?: DevolucaoParaLigar[];
  carregandoDevolucoes?: boolean;
  aoMarcarSemEstoque?: (marcado: boolean) => void;
  maisDevolucoes?: () => void;
  tentarDevolucoes?: () => void;
  estado: EstadoDaAcao;
  /** A recusa do servidor, com a frase dele. */
  erro: string | null;
  /** "Tentar de novo" depois de um resultado incerto. */
  rotulo?: string;
  onConfirmar: (entrada: Omit<ReceberRetorno, "idempotency_key">) => void;
  /** As fotos do "Fotos do retorno": a página as põe no momento retorno_ao_estoque. */
  onFotos: (arquivos: File[]) => void;
};

const NUMERO = new Intl.NumberFormat("pt-BR");
const numero = (valor: number) => NUMERO.format(valor);
const SEM_VALOR = "—";
const ROTULO_DO_FILTRO: Record<FiltroDoRetorno, string> = {
  todos: "Todos",
  diferenca: "Com diferença",
  conferir: "Por conferir",
};
const ID_DA_COLETA = "retorno-coleta-voltou";

const idDoVoltou = (sku: string) => `retorno-voltou-${sku}`;

function plural(quantos: number, um: string, muitos: string): string {
  return `${numero(quantos)} ${quantos === 1 ? um : muitos}`;
}

/** O número do campo: só os dígitos; o vazio, null. */
function lido(texto: string): number | null {
  const digitos = texto.replace(/\D/g, "").slice(0, 7);
  return digitos ? Number(digitos) : null;
}

/**
 * O campo de número: fora do foco, com o ponto de milhar ("1.930"); no foco,
 * só os dígitos, para a digitação simples.
 */
function CampoNumerico({ valor, onValor, ...resto }: { valor: number | null; onValor: (valor: number | null) => void } & Omit<ComponentProps<typeof Input>, "value" | "onChange" | "inputMode">) {
  const [focado, setFocado] = useState(false);
  return (
    <Input
      {...resto}
      inputMode="numeric"
      value={valor === null ? "" : focado ? String(valor) : numero(valor)}
      onFocus={() => setFocado(true)}
      onBlur={() => setFocado(false)}
      onChange={(evento) => onValor(lido(evento.target.value))}
    />
  );
}

/** "previsto 30/01 09:00 · 3 itens · 2.000 peças foram"; sem o momento no cronograma, sem o previsto. */
function subtitulo(edicao: EdicaoView, linhas: readonly LinhaDaTela[]): string {
  const momento = edicao.cronograma.find((item) => item.tipo === "retorno_ao_estoque");
  const pecas = linhas.reduce((soma, linha) => soma + linha.foi, 0);
  return [momento ? textoDoPrevisto(momento) : null, plural(linhas.length, "item", "itens"), pecas === 1 ? "1 peça foi" : `${numero(pecas)} peças foram`]
    .filter(Boolean)
    .join(" · ");
}

const CELULA = "border-t border-border px-3 py-2 align-middle first:pl-4 last:pr-4 md:first:pl-5 md:last:pr-5";
/** No registro, a tabela cabe ao lado da coluna da direita a 1366: as células mais justas. */
const CELULA_DO_REGISTRO = "md:border-t md:border-border md:px-2 md:py-2 md:align-middle md:first:pl-5 md:last:pr-5";
/** Abaixo de md, cada linha é um cartão: o nome, o código e o que foi, e os campos com o rótulo à vista. */
const LINHA_DO_REGISTRO = "grid grid-cols-2 items-end gap-x-3 gap-y-2 border-t border-border px-4 py-3 md:table-row md:border-0 md:p-0";
const ROTULO_DO_CARTAO = "mb-1 block text-left text-xs font-bold text-muted-foreground md:hidden";
const NUMERICA = "text-right tabular-nums";
/** O nome quebra em duas linhas, como na prancha, sem a coluna espremer. */
const ITEM = "font-bold text-foreground md:min-w-36";
/** O Voltou e as Avariadas dos itens e o Voltou da coleta, do mesmo tamanho. */
const CAMPO_NUMERICO = "ml-auto h-9 w-full px-2 text-right font-bold md:w-16";

function Cabecalho({ justo = false }: { justo?: boolean }) {
  const celula = justo ? "px-2 py-2" : "px-3 py-2";
  return (
    <thead className={justo ? "hidden md:table-header-group" : undefined}>
      <tr className="text-left text-xs font-bold text-muted-foreground">
        <th scope="col" className={cn(celula, "first:pl-4 md:first:pl-5")}>
          Item
        </th>
        <th scope="col" className={celula}>
          Código
        </th>
        <th scope="col" className={cn(celula, NUMERICA)}>
          Foi
        </th>
        <th scope="col" className={cn(celula, NUMERICA)}>
          Voltou
        </th>
        <th scope="col" className={cn(celula, NUMERICA)}>
          Avariadas
        </th>
        <th scope="col" className={cn(celula, "pr-4 md:pr-5")}>
          Observação
        </th>
      </tr>
    </thead>
  );
}

/** "Mostrando 8 de 10 itens" e "Ver mais 2 itens", enquanto há linhas fora da vista. */
function VerMais({ vistas, total, onVerMais }: { vistas: number; total: number; onVerMais: () => void }) {
  if (vistas >= total) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-2 text-sm md:px-5">
      <span className="font-semibold text-muted-foreground">{textoDoMostrando(vistas, total)}</span>
      <Button type="button" variant="outline" size="sm" onClick={onVerMais}>
        {textoDoVerMais(Math.min(PAGINA_DO_VER_MAIS, total - vistas))}
      </Button>
    </div>
  );
}

/** Retornada ou fechada: o que voltou, como dado. */
function RetornoGravado({ edicao }: { edicao: EdicaoView }) {
  const [vistas, setVistas] = useState(LINHAS_A_VISTA_NO_RETORNO);
  const linhas = linhasIniciais(edicao);
  const retorno = edicao.retorno!;
  const chegada = [retorno.chegou_em ? `Chegou em ${formatarInstante(retorno.chegou_em)}` : null, retorno.registrado_por?.name ?? null].filter(Boolean).join(" · ");
  const coleta = edicao.coleta;
  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card" aria-labelledby="retorno-gravado">
      <div className="flex flex-wrap items-center gap-3 border-b border-border bg-muted/40 px-4 py-3 md:px-5">
        <div className="min-w-0 flex-1">
          <h2 id="retorno-gravado" className="text-base font-extrabold text-foreground">
            O que voltou ao estoque
          </h2>
          {chegada ? <p className="text-sm font-semibold text-muted-foreground">{chegada}</p> : null}
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <Cabecalho />
          <tbody>
            {linhas.slice(0, vistas).map((linha) => (
              <tr key={linha.sku_code}>
                <td className={cn(CELULA, ITEM)}>{linha.nome}</td>
                <td className={cn(CELULA, "text-muted-foreground")}>{linha.client_item_code ?? SEM_VALOR}</td>
                <td className={cn(CELULA, NUMERICA)}>{numero(linha.foi)}</td>
                <td className={cn(CELULA, NUMERICA, "font-bold")}>{linha.voltou === null ? SEM_VALOR : numero(linha.voltou)}</td>
                <td className={cn(CELULA, NUMERICA)}>{linha.avariadas ? numero(linha.avariadas) : SEM_VALOR}</td>
                <td className={CELULA}>{linha.observacao || SEM_VALOR}</td>
              </tr>
            ))}
            {coleta.quantidade > 0 ? (
              <tr>
                <td className={cn(CELULA, ITEM)}>Produtos coletados no cliente</td>
                <td className={cn(CELULA, "text-muted-foreground")}>{SEM_VALOR}</td>
                <td className={cn(CELULA, NUMERICA)}>{numero(coleta.quantidade)}</td>
                <td className={cn(CELULA, NUMERICA, "font-bold")}>{coleta.voltou === null ? SEM_VALOR : numero(coleta.voltou)}</td>
                <td className={cn(CELULA, NUMERICA)}>{SEM_VALOR}</td>
                <td className={CELULA}>{coleta.distribuidos === null ? SEM_VALOR : `${numero(coleta.distribuidos)} distribuídos`}</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <VerMais vistas={Math.min(vistas, linhas.length)} total={linhas.length} onVerMais={() => setVistas((atual) => atual + PAGINA_DO_VER_MAIS)} />
      <div className="border-t border-border bg-muted/40 px-4 py-3 text-sm font-bold text-foreground md:px-5">{fraseDoRodape(totaisDaTela(linhas), edicao.retorno?.sem_estoque === true)}</div>
    </section>
  );
}

/** No evento, para quem opera: o registro do retorno. */
function RegistrarRetorno({ edicao, estado, erro, rotulo, onConfirmar, onFotos, devolucoes = [], carregandoDevolucoes, aoMarcarSemEstoque, maisDevolucoes, tentarDevolucoes }: { edicao: EdicaoView } & PropsDoRetorno) {
  // As linhas nascem uma vez por edição (a ficha monta o bloco com a chave do id): a leitura ao vivo não apaga o que a pessoa digitou.
  const [linhas, setLinhas] = useState(() => linhasIniciais(edicao));
  const [chegou, setChegou] = useState(() => campoDoInstante(new Date().toISOString()));
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState<FiltroDoRetorno>("todos");
  const [vistas, setVistas] = useState(LINHAS_A_VISTA_NO_RETORNO);
  const [semEstoque, setSemEstoque] = useState(false);
  const [escolhida, setEscolhida] = useState("");
  const devolucao = devolucoes.find((d) => d.id === escolhida);
  const returnId = devolucao?.id ?? null;
  const [chegadaHistorica, setChegadaHistorica] = useState("");
  const chegadaDaFonte = devolucao?.recebidaEm ?? null;
  const chegadaExibida = semEstoque ? campoDoInstante(chegadaDaFonte) || chegadaHistorica : chegou;
  const [coletaVoltou, setColetaVoltou] = useState<number | null>(null);
  const [problema, setProblema] = useState<string | null>(null);
  const [focar, setFocar] = useState<string | null>(null);
  // A recusa do servidor vale até a pessoa mudar o bloco; a próxima recusa (outro erro) aparece de novo.
  const [erroCalado, setErroCalado] = useState(false);
  const coleta = edicao.coleta;
  const temMomento = edicao.cronograma.some((item) => item.tipo === "retorno_ao_estoque");

  const conta = contagens(linhas);
  const filtradas = useMemo(() => filtrarLinhas(linhas, filtro, busca), [linhas, filtro, busca]);
  const vistasAgora = filtradas.slice(0, vistas);
  const distribuidos = distribuidosDaColeta(coleta.quantidade, coletaVoltou);
  const recusa = problema ?? (erroCalado ? null : erro);

  useEffect(() => {
    setErroCalado(false);
  }, [erro]);

  /** A pessoa mudou o bloco: as recusas de antes saem. */
  const mexeu = () => {
    setProblema(null);
    setErroCalado(true);
  };

  useEffect(() => {
    if (!focar) return;
    document.getElementById(focar)?.focus();
    setFocar(null);
  }, [focar]);

  const mudar = (sku: string, mudanca: Parameters<typeof mudarLinha>[2]) => {
    setLinhas((atuais) => mudarLinha(atuais, sku, mudanca));
    mexeu();
  };

  /** Mostra a linha (sem filtro nem busca, com a página dela à vista) e leva o foco ao Voltou dela. */
  const irParaLinha = (sku: string) => {
    const indice = linhas.findIndex((linha) => linha.sku_code === sku);
    setFiltro("todos");
    setBusca("");
    setVistas((atual) => Math.max(atual, indice + 1));
    setFocar(idDoVoltou(sku));
  };

  const confirmar = () => {
    if (estado === "andamento") return;
    const frase = podeConfirmarRetorno(linhas, {
      quantidade: coleta.quantidade,
      voltou: coletaVoltou,
    }, { marcado: semEstoque, return_id: returnId });
    if (frase) {
      setProblema(frase);
      const linha = linhas.find((item) => !item.tocada || item.voltou === null) ?? linhas.find((item) => problemaDaLinha(item));
      if (linha) irParaLinha(linha.sku_code);
      else if (frase === "Escolha a devolução registrada em Devoluções") setFocar("retorno-devolucao");
      else {
        // A linha da coleta sai no filtro "Com diferença": volta a Todos para o foco chegar a ela.
        setFiltro("todos");
        setFocar(ID_DA_COLETA);
      }
      return;
    }
    const instante = (semEstoque && chegadaDaFonte) || instanteDoCampo(chegadaExibida);
    if (!instante) {
      setProblema("Informe a hora da chegada");
      setFocar(ID_DO_CHEGOU_EM);
      return;
    }
    onConfirmar(
      entradaDoRetorno({
        editionId: edicao.id,
        ...(semEstoque && returnId ? { semEstoque: { return_id: returnId } } : {}),
        chegouEm: new Date(instante),
        linhas,
        coletaVoltou: coleta.quantidade > 0 ? coletaVoltou : null,
        observacao: "",
      }),
    );
  };

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card" aria-labelledby="retorno-registrar">
      <div className="flex flex-wrap items-center gap-3 border-b border-border bg-muted/40 px-4 py-3 md:px-5">
        <div className="min-w-0 flex-1">
          <h2 id="retorno-registrar" className="text-base font-extrabold text-foreground">
            Registrar o retorno ao estoque
          </h2>
          <p className="text-sm font-semibold text-muted-foreground">{subtitulo(edicao, linhas)}</p>
        </div>
        <div className="flex items-center gap-2 text-sm font-bold text-foreground">
          <label htmlFor={ID_DO_CHEGOU_EM}>Chegou em</label>
          <Input
            id={ID_DO_CHEGOU_EM}
            type="datetime-local"
            className="h-9 w-auto"
            value={chegadaExibida}
            readOnly={semEstoque && Boolean(chegadaDaFonte)}
            onChange={(evento) => {
              (semEstoque ? setChegadaHistorica : setChegou)(evento.target.value);
              mexeu();
            }}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2 md:px-5">
        <label className="relative block w-full min-w-0 sm:w-64">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            aria-label="Buscar item ou código"
            placeholder="Item ou código"
            className="h-9 pl-9"
            value={busca}
            onChange={(evento) => setBusca(evento.target.value)}
          />
        </label>
        {(["todos", "diferenca", "conferir"] as const).map((opcao) => (
          <Chip
            key={opcao}
            selected={filtro === opcao}
            count={opcao === "todos" ? conta.todos : opcao === "diferenca" ? conta.comDiferenca : conta.porConferir}
            onClick={() => setFiltro(opcao)}
          >
            {ROTULO_DO_FILTRO[opcao]}
          </Chip>
        ))}
        {conta.porConferir > 0 ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="sm:ml-auto"
            onClick={() => {
              setLinhas((atuais) => preencherIguais(atuais));
              mexeu();
            }}
          >
            {conta.porConferir === 1 ? "O outro voltou igual" : `Os outros ${numero(conta.porConferir)} voltaram iguais`}
          </Button>
        ) : null}
      </div>

      <div>
        <table className="block md:table w-full text-sm">
          <Cabecalho justo />
          <tbody className="block md:table-row-group">
            {vistasAgora.map((linha) => {
              const passa = problemaDaLinha(linha);
              return (
                <tr key={linha.sku_code} className={LINHA_DO_REGISTRO}>
                  <td className={cn(CELULA_DO_REGISTRO, ITEM, "col-span-2")}>{linha.nome}</td>
                  <td className={cn(CELULA_DO_REGISTRO, "text-muted-foreground")}>{linha.client_item_code ?? SEM_VALOR}</td>
                  <td className={cn(CELULA_DO_REGISTRO, NUMERICA)}>
                    <span className="mr-1 font-semibold text-muted-foreground md:hidden">Foi</span>
                    {numero(linha.foi)}
                  </td>
                  <td className={cn(CELULA_DO_REGISTRO, NUMERICA)}>
                    <span aria-hidden="true" className={ROTULO_DO_CARTAO}>
                      Voltou
                    </span>
                    <CampoNumerico
                      id={idDoVoltou(linha.sku_code)}
                      aria-label={`Voltou: ${linha.nome}`}
                      aria-invalid={passa ? true : undefined}
                      className={CAMPO_NUMERICO}
                      valor={linha.voltou}
                      onValor={(voltou) => mudar(linha.sku_code, { voltou })}
                    />
                  </td>
                  <td className={cn(CELULA_DO_REGISTRO, NUMERICA)}>
                    <span aria-hidden="true" className={ROTULO_DO_CARTAO}>
                      Avariadas
                    </span>
                    <CampoNumerico
                      aria-label={`Avariadas: ${linha.nome}`}
                      aria-invalid={passa ? true : undefined}
                      className={CAMPO_NUMERICO}
                      valor={linha.avariadas}
                      onValor={(avariadas) => mudar(linha.sku_code, { avariadas })}
                    />
                  </td>
                  <td className={cn(CELULA_DO_REGISTRO, "col-span-2")}>
                    <span aria-hidden="true" className={ROTULO_DO_CARTAO}>
                      Observação
                    </span>
                    <Input
                      aria-label={`Observação: ${linha.nome}`}
                      maxLength={120}
                      className="h-9 w-full"
                      value={linha.observacao}
                      onChange={(evento) =>
                        mudar(linha.sku_code, {
                          observacao: evento.target.value,
                        })
                      }
                    />
                  </td>
                </tr>
              );
            })}
            {!vistasAgora.length ? (
              <tr className={LINHA_DO_REGISTRO}>
                <td colSpan={6} className={cn(CELULA_DO_REGISTRO, "col-span-2 text-muted-foreground")}>
                  {SEM_VALOR}
                </td>
              </tr>
            ) : null}
            {coleta.quantidade > 0 && coletaNoFiltro(filtro, { quantidade: coleta.quantidade, voltou: coletaVoltou }) ? (
              <tr className={LINHA_DO_REGISTRO}>
                <td className={cn(CELULA_DO_REGISTRO, ITEM, "col-span-2")}>Produtos coletados no cliente</td>
                <td className={cn(CELULA_DO_REGISTRO, "text-muted-foreground")}>{SEM_VALOR}</td>
                <td className={cn(CELULA_DO_REGISTRO, NUMERICA)}>
                  <span className="mr-1 font-semibold text-muted-foreground md:hidden">Foi</span>
                  {numero(coleta.quantidade)}
                </td>
                <td className={cn(CELULA_DO_REGISTRO, NUMERICA)}>
                  <span aria-hidden="true" className={ROTULO_DO_CARTAO}>
                    Voltou
                  </span>
                  <CampoNumerico
                    id={ID_DA_COLETA}
                    aria-label="Voltou: produtos coletados no cliente"
                    className={CAMPO_NUMERICO}
                    valor={coletaVoltou}
                    onValor={(voltou) => {
                      setColetaVoltou(voltou);
                      mexeu();
                    }}
                  />
                </td>
                <td className={cn(CELULA_DO_REGISTRO, NUMERICA, "hidden md:table-cell")}>{SEM_VALOR}</td>
                <td className={cn(CELULA_DO_REGISTRO, "self-center text-right md:text-left")}>{distribuidos === null ? SEM_VALOR : `${numero(distribuidos)} distribuídos`}</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <VerMais vistas={vistasAgora.length} total={filtradas.length} onVerMais={() => setVistas((atual) => atual + PAGINA_DO_VER_MAIS)} />

      {podeSemEstoque(edicao) && (
        <div className="flex flex-col items-start gap-2 border-t border-border px-4 py-3 md:px-5">
          <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
            <input type="checkbox" checked={semEstoque} onChange={(e) => {
              const marcado = e.target.checked;
              setSemEstoque(marcado);
              setEscolhida("");
              setChegadaHistorica("");
              aoMarcarSemEstoque?.(marcado);
              mexeu();
            }} />
            Sem mexer no estoque: o retorno já foi recebido em Devoluções
          </label>
          {semEstoque && <>
            <label htmlFor="retorno-devolucao" className="text-sm font-bold">Devolução registrada em Devoluções</label>
            <SeletorDaAdocao id="retorno-devolucao" valor={returnId ?? ""} opcoes={devolucoes.map((d) => ({ valor: d.id, texto: d.texto }))}
              inicial={carregandoDevolucoes ? "Carregando devoluções…" : !devolucoes.length && !tentarDevolucoes ? "Nenhuma devolução encontrada" : "Escolha a devolução"}
              onEscolher={(valor) => { setEscolhida(valor); setChegadaHistorica(""); mexeu(); }} />
            {maisDevolucoes && <Button type="button" variant="outline" onClick={maisDevolucoes}>Carregar devoluções anteriores</Button>}
            {tentarDevolucoes && <div role="alert">Não foi possível carregar as devoluções. <Button type="button" variant="outline" onClick={tentarDevolucoes}>Tentar de novo</Button></div>}
          </>}
        </div>
      )}
      <div className="flex flex-col gap-2 border-t border-border bg-muted/40 px-4 py-3 md:px-5">
        <div className="flex flex-wrap items-center gap-3">
          <span className="min-w-0 flex-1 text-sm font-bold text-foreground">{fraseDoRodape(totaisDaTela(linhas), semEstoque)}</span>
          <div className="flex flex-wrap gap-2">
            {temMomento ? (
              <BotaoDeArquivo
                rotulo="Fotos do retorno"
                icone={<Camera className="size-4" aria-hidden="true" />}
                accept="image/*"
                capture="environment"
                multiple
                onArquivos={onFotos}
              />
            ) : null}
            <BotaoDeAcao estado={estado} rotulo={rotulo ?? "Confirmar retorno"} andamento="Registrando…" onClick={confirmar} />
          </div>
        </div>
        {recusa ? (
          <p role="alert" className="text-sm font-bold text-destructive">
            {recusa}
          </p>
        ) : null}
      </div>
    </section>
  );
}

/**
 * O bloco do retorno: no evento, o registro, para quem opera; retornada ou
 * fechada, o que voltou, só com o retorno gravado. Fora disso, nada.
 */
export function RetornoDaEdicao({ edicao, ...retorno }: { edicao: EdicaoView } & PropsDoRetorno) {
  if (edicao.status === "retornado" || edicao.status === "fechado") return edicao.retorno ? <RetornoGravado edicao={edicao} /> : null;
  if (edicao.status !== "no_evento" || !retorno.podeRegistrar) return null;
  return <RegistrarRetorno edicao={edicao} {...retorno} />;
}
