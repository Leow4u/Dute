import { AvisoDaEdicao } from "@/features/eventos/aviso-da-reserva";
import { useState, type ReactNode } from "react";
import { ArrowLeft, Check, Copy, Printer, Search } from "lucide-react";
import { Link } from "wouter";
import { ROTULO_DO_STATUS } from "@workspace/dominio";

import { Button } from "@/components/ui/button";
import { CarregandoNaRegiao } from "@/components/ui/carregando-na-regiao";
import { Chip } from "@/components/ui/chip";
import { Confirmacao } from "@/components/ui/confirmacao";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FaixaAoVivo, FalhaAoVivo } from "@/components/ui/erro-na-leitura";
import { Input } from "@/components/ui/input";
import { LeituraPendenteNaRegiao } from "@/components/ui/leitura-pendente";
import type { LeituraPendente } from "@/lib/carregando/leitura-pendente";
import { PAGINA_DO_VER_MAIS, textoDoMostrando } from "@/lib/eventos/itens";
import { semAcento } from "@/lib/eventos/lista";
import { hrefDaEdicao, hrefDoRomaneioDaEdicao, ROTA_EVENTOS } from "@/lib/eventos/navegacao";
import { hrefDaNovaEdicao } from "@/lib/eventos/nova-edicao";
import { TOM_DO_SELO } from "@/lib/eventos/rotulos";
import { edicoesDoEvento, linhasDoQueAconteceu, linhasDoQueFoiEVoltou, LINHAS_A_VISTA_DO_QUE_FOI, podeCancelarNoPortal, quantos, resumoDaCapa, textoDosTotais, totaisDoRetorno, type LinhaDoQueFoi } from "@/lib/eventos/registrada";
import type { EdicaoView } from "@/lib/eventos/tipos";
import type { NovaTentativa } from "@/lib/operacao/leitura";
import { cn } from "@/lib/utils";

const CARD = "min-w-0 rounded-xl border border-border bg-card p-4 sm:p-5 print:break-inside-avoid";
const TITULO = "mb-3 text-base font-extrabold text-foreground";
const NUMERO = new Intl.NumberFormat("pt-BR");
const numero = (n: number | null) => n === null ? "—" : NUMERO.format(n);

type Cancelar = { aberto: boolean; ocupado: boolean; erro: string | null; onAbrir: () => void; onConfirmar: () => void; onFechar: () => void };
type Props = {
  estado: "pronta" | "carregando" | "erro" | "nao_encontrada";
  edicao: EdicaoView | null;
  edicoes: ReturnType<typeof edicoesDoEvento>;
  edicoesPendentes?: LeituraPendente;
  leitura?: NovaTentativa;
  cancelar?: Cancelar;
  onImprimir: () => void;
  cartaoDoPreco?: ReactNode;
  blocoDoPreco?: ReactNode;
  fotosEDocumentos?: ReactNode;
};

function Indicador({ rotulo, valor, detalhe }: { rotulo: string; valor: string; detalhe?: string }) {
  return (
    <div className={cn(CARD, "flex flex-col items-start gap-1")}>
      <span className="text-sm font-semibold text-muted-foreground">{rotulo}</span>
      <b className="text-2xl font-extrabold tracking-tight tabular-nums">{valor}</b>
      {detalhe && <span className="text-xs font-semibold text-muted-foreground">{detalhe}</span>}
    </div>
  );
}

function Acontecimentos({ edicao }: { edicao: EdicaoView }) {
  return (
    <section className={CARD}>
      <h2 className={TITULO}>O que aconteceu</h2>
      <ol className="divide-y divide-border">
        {linhasDoQueAconteceu(edicao).map((linha, indice) => (
          <li key={linha.id} className="grid grid-cols-[1.5rem_minmax(0,1fr)] items-start gap-x-3 gap-y-1 py-2.5 first:pt-0 last:pb-0 sm:grid-cols-[1.5rem_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)]">
            <span aria-hidden="true" className={cn("row-span-3 flex size-6 items-center justify-center rounded-full border text-xs font-bold sm:row-span-1", linha.feito ? "border-success-soft-border bg-success-soft text-success-soft-foreground" : "border-border bg-muted text-muted-foreground")}>
              {linha.feito ? <Check className="size-3.5" /> : indice + 1}
            </span>
            <div><h3 className="text-sm font-bold">{linha.titulo}</h3>{(linha.previsto || linha.por) && <p className="text-xs text-muted-foreground">{linha.previsto ?? linha.por}</p>}</div>
            <div className="col-start-2 text-sm font-semibold tabular-nums sm:col-start-auto">{linha.feito}</div>
            <div className="col-start-2 text-sm sm:col-start-auto">
              {linha.dados.map((dado) => <p key={dado}>{dado}</p>)}
              {linha.romaneio && <Link className="font-bold text-primary-texto underline" href={hrefDoRomaneioDaEdicao(edicao.id)}>Romaneio</Link>}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

function TabelaDeItens({ linhas }: { linhas: LinhaDoQueFoi[] }) {
  return (
    <table className="w-full border-collapse text-left text-sm max-md:block">
      <thead className="max-md:sr-only"><tr>{["Item", "Código", "Foi", "Voltou", "Diferença"].map((rotulo) => <th key={rotulo} scope="col" className="border-b border-border px-2 py-2 text-xs font-bold text-muted-foreground">{rotulo}</th>)}</tr></thead>
      <tbody className="max-md:block">
        {linhas.map((linha) => (
          <tr key={linha.chave} className="border-b border-border max-md:grid max-md:grid-cols-2 max-md:gap-x-2 max-md:py-2">
            <th scope="row" className="px-2 py-2 font-bold max-md:col-span-2 max-md:pb-0">{linha.nome}</th>
            <td className="break-all px-2 py-2 text-muted-foreground max-md:col-span-2 max-md:pt-0">{linha.codigo}</td>
            <td className="px-2 py-1 font-semibold tabular-nums"><span className="mr-1 text-muted-foreground md:hidden">Foi</span>{numero(linha.foi)}</td>
            <td className="px-2 py-1 font-semibold tabular-nums"><span className="mr-1 text-muted-foreground md:hidden">Voltou</span>{numero(linha.voltou)}</td>
            <td className={cn("px-2 py-1 text-xs font-semibold max-md:col-span-2", linha.diferenca ? "text-amber-soft-foreground" : "text-muted-foreground max-md:hidden")}>{linha.diferenca ?? "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ItensRegistrados({ edicao }: { edicao: EdicaoView }) {
  const [busca, setBusca] = useState("");
  const [diferenca, setDiferenca] = useState(false);
  const [aberto, setAberto] = useState(false);
  const [limite, setLimite] = useState(PAGINA_DO_VER_MAIS);
  const todas = linhasDoQueFoiEVoltou(edicao);
  const termo = semAcento(busca.trim());
  const comDiferenca = todas.filter((linha) => linha.diferenca);
  const filtradas = (diferenca ? comDiferenca : todas).filter((linha) => [linha.nome, linha.codigo, linha.chave].some((valor) => semAcento(valor).includes(termo)));
  const totais = totaisDoRetorno(edicao);
  const coleta = totais.coleta;
  const filtros = (
    <div className="no-print mb-3 flex flex-wrap items-center gap-2">
      {([[false, "Todos", todas.length], [true, "Com diferença", comDiferenca.length]] as const).map(([ativo, nome, contagem]) => (
        <Chip key={nome} selected={diferenca === ativo} onClick={() => { setDiferenca(ativo); setLimite(PAGINA_DO_VER_MAIS); }}>
          {`${nome} · ${contagem}`}
        </Chip>
      ))}
      <label className="relative w-full min-w-0 sm:w-auto sm:max-w-72 sm:flex-1">
        <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input aria-label="Buscar item" placeholder="Buscar item" type="search" className="pl-9" value={busca} onChange={(e) => { setBusca(e.target.value); setLimite(PAGINA_DO_VER_MAIS); }} />
      </label>
    </div>
  );
  const totaisDaTabela = (
    <div className="mt-3 grid gap-2 text-sm">
      {totais.itens > 0 && <p><b>Do estoque Dutelog</b>{" · "}{quantos(totais.itens, "item", "itens")}{" · Foi "}{numero(totais.foi)}{" · Voltou "}{numero(totais.voltou)}</p>}
      {coleta && <p><b>Produtos coletados no cliente</b>{" · Foi "}{numero(coleta.quantidade)}{" · Voltou "}{numero(coleta.voltou)}{coleta.distribuidos !== null && ` · ${quantos(coleta.distribuidos, "distribuído", "distribuídos")} no evento`}</p>}
    </div>
  );
  return (
    <section className={CARD}>
      <h2 className={TITULO}>O que foi e o que voltou</h2>
      {todas.length > 0 && <>
        {filtros}
        <div className="no-print">
          {filtradas.length ? <TabelaDeItens linhas={filtradas.slice(0, LINHAS_A_VISTA_DO_QUE_FOI)} /> : <p className="text-sm text-muted-foreground">Nenhum item encontrado.</p>}
        </div>
        <div className="hidden print:block"><TabelaDeItens linhas={todas} /></div>
      </>}
      {totaisDaTabela}
      {filtradas.length > LINHAS_A_VISTA_DO_QUE_FOI && <div className="no-print mt-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm text-muted-foreground">{textoDoMostrando(LINHAS_A_VISTA_DO_QUE_FOI, filtradas.length)}</span>
        <Button type="button" variant="outline" size="sm" onClick={() => { setLimite(PAGINA_DO_VER_MAIS); setAberto(true); }}>Ver os {numero(filtradas.length)} itens</Button>
      </div>}
      <Dialog open={aberto} onOpenChange={setAberto}>
        <DialogContent aria-describedby={undefined} className="flex max-h-[85dvh] flex-col sm:max-w-3xl">
          <DialogHeader><DialogTitle>O que foi e o que voltou</DialogTitle></DialogHeader>
          {filtros}
          <div className="min-h-0 overflow-y-auto">
            {filtradas.length ? <TabelaDeItens linhas={filtradas.slice(0, limite)} /> : <p>Nenhum item encontrado.</p>}
            {filtradas.length > limite && <Button type="button" variant="outline" className="mt-3" onClick={() => setLimite(limite + PAGINA_DO_VER_MAIS)}>Ver mais {PAGINA_DO_VER_MAIS}</Button>}
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function Dados({ titulo, pares }: { titulo: string; pares: Array<[string, string | null]> }) {
  return (
    <section className={CARD}>
      <h2 className={TITULO}>{titulo}</h2>
      <dl className="grid gap-2 text-sm">{pares.map(([chave, valor]) => <div key={chave}><dt className="text-xs font-semibold text-muted-foreground">{chave}</dt><dd className="font-semibold">{valor ?? "—"}</dd></div>)}</dl>
    </section>
  );
}

export function EventoRegistradoView(props: Props) {
  const { estado, edicao, leitura, cancelar } = props;
  const pronta = estado === "pronta" && edicao;
  const totais = pronta ? textoDosTotais(totaisDoRetorno(edicao)) : null;
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 px-4 py-5 text-foreground sm:px-6 lg:px-8">
      <div className="no-print flex flex-wrap items-center gap-2">
        <Button asChild variant="ghost" size="sm"><Link href={ROTA_EVENTOS}><ArrowLeft aria-hidden="true" />Eventos</Link></Button>
        {pronta && <div className="ml-auto flex flex-wrap gap-2">
          {cancelar && podeCancelarNoPortal(edicao.status) && <Button type="button" variant="outline" onClick={cancelar.onAbrir}>Cancelar</Button>}
          <Button type="button" variant="outline" onClick={props.onImprimir}><Printer aria-hidden="true" />PDF da edição</Button>
          <Button asChild><Link href={hrefDaNovaEdicao(edicao.id)}><Copy aria-hidden="true" />Nova edição a partir desta</Link></Button>
        </div>}
      </div>
      {estado === "carregando" && <CarregandoNaRegiao rotulo="Carregando a edição…" continuaARota onTentar={leitura?.tentar} />}
      {estado === "erro" && (leitura ? <FalhaAoVivo leitura={leitura} mensagem="Não foi possível carregar a edição." /> : <p role="alert">Não foi possível carregar a edição.</p>)}
      {estado === "nao_encontrada" && <p>Edição não encontrada</p>}
      {pronta && totais && <>
        {leitura && <FaixaAoVivo leitura={leitura} objeto="edição" className="no-print" />}
        <article className="print-area grid min-w-0 gap-4">
          <header>
            <div className="flex flex-wrap items-center gap-3"><h1 className="text-2xl font-extrabold tracking-tight">{edicao.event_name}</h1>
              <span className={cn("rounded-md border px-2 py-1 text-xs font-bold", TOM_DO_SELO[edicao.status])}>{ROTULO_DO_STATUS[edicao.status]}</span>
            </div>
            <p className="mt-1 text-sm font-semibold text-muted-foreground">{resumoDaCapa(edicao)}</p>
          </header>
          <AvisoDaEdicao edicao={edicao} />
          <div className="grid grid-cols-2 gap-3 md:grid-flow-col md:auto-cols-fr md:grid-cols-none">
            <Indicador rotulo="Foi" valor={totais.foi} detalhe={totais.detalheDoEnvio} />
            <Indicador rotulo="Voltou" valor={totais.voltou} detalhe={totais.detalheDoRetorno} />
            {props.cartaoDoPreco}
            <Indicador rotulo="Fotos" valor={numero(edicao.fotos.length)} />
          </div>
          <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="grid min-w-0 gap-4">
              <Acontecimentos edicao={edicao} />
              <ItensRegistrados key={edicao.id} edicao={edicao} />
              {props.fotosEDocumentos}
            </div>
            <aside className="grid min-w-0 gap-4">
              <section className={CARD}><h2 className={TITULO}>Edições</h2>
                {props.edicoesPendentes ? <LeituraPendenteNaRegiao leitura={props.edicoesPendentes} carregando="Carregando as edições…" falha="Não foi possível carregar as edições." semCartao /> :
                  <ul className="divide-y divide-border text-sm">{props.edicoes.map((item) => <li key={item.id} className="py-2 first:pt-0 last:pb-0">{item.esta ? <b>{item.texto}</b> : <Link href={hrefDaEdicao(item.id)} className="font-semibold text-primary-texto underline">{item.texto}</Link>}</li>)}</ul>}
              </section>
              {props.blocoDoPreco}
              <Dados titulo="Onde" pares={[["Local", edicao.onde.local], ["Endereço", edicao.onde.endereco], ["Contato no local", edicao.equipe.contato_no_local ?? edicao.onde.contato.nome], ["Coleta e entrega de volta", edicao.coleta.onde]]} />
              <Dados titulo="Equipe" pares={[["Dutelog", edicao.equipe.estoquistas], ["Cliente", edicao.equipe.do_cliente], ["Veículo", edicao.equipe.veiculo]]} />
            </aside>
          </div>
        </article>
        {cancelar && <Confirmacao aberta={cancelar.aberto} ocupada={cancelar.ocupado} titulo={`Cancelar a edição${edicao.label ? ` ${edicao.label}` : ""}?`}
          descricao={cancelar.erro && <span role="alert">{cancelar.erro}</span>} voltar="Voltar" confirmar="Cancelar edição" confirmando="Cancelando…" perigo onConfirmar={cancelar.onConfirmar} onFechar={cancelar.onFechar} />}
      </>}
    </div>
  );
}
