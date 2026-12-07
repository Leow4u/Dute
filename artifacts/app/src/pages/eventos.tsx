import { useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useToast } from "@/hooks/use-toast";
import { useAdocaoNaAgenda } from "@/features/eventos/use-adocao-na-agenda";
import { useActiveCustomer } from "@/lib/active-customer-context";
import { useAppUser } from "@/lib/auth";
import { avisoDoErroDaEscrita, useTentativaDaEscrita } from "@/lib/carregando/tentativa-da-escrita";
import { desfechoDoErro } from "@/lib/carregando/use-acao-na-linha";
import {
  GRUPOS_DO_FILTRO,
  consultaDaAgenda,
  linhaDaAgenda,
  podeConfirmar,
  type FiltroDaAgenda,
  type GrupoDaAgenda,
  type LinhaDaAgenda,
} from "@/lib/eventos/agenda";
import { tipoDoArquivo } from "@/lib/eventos/anexos";
import { edicaoDaLeitura } from "@/lib/eventos/leitura";
import {
  PRECO_VAZIO,
  nomeDaProposta,
  precoDosCampos,
  problemaDaProposta,
  propostaDoArquivo,
  rotuloDoConfirmar,
  subirProposta,
  type ValorDoPreco,
} from "@/lib/eventos/proposta";
import { RESERVA_POR_PERIODO } from "@/lib/eventos/reserva";
import type { EdicaoView, Preco } from "@/lib/eventos/tipos";
import { usePrecosDasEdicoes } from "@/lib/eventos/use-precos";
import { hojeIso } from "@/lib/operacao/fila";
import { novaTentativaDe, useLeitura, type Leitura, type LeituraAoVivo } from "@/lib/operacao/leitura";
import { canSeeCatalogPrice } from "@/lib/permissions";
import { confirmarEdicao } from "@/lib/wms/eventos";

import { EventosView, type ContagemDoFiltro, type EstadoDaAgenda } from "./eventos-view";

/**
 * Armazenagem › Eventos (docs/superpowers/specs/2026-11-26-eventos-design.md,
 * "As telas › Armazenagem"; prancha docs/mockups/EventosWmsLista.dc.html): a
 * agenda de todos os clientes, como Pedidos (a tela não lê o cliente ativo,
 * só o nome de cada um no cadastro). Seis leituras ao vivo, uma por grupo
 * (`consultaDaAgenda`), pelas regras do Firestore. "Confirmar" é da
 * coordenação: o diálogo propõe o "separar até" e manda `confirmEventEdition`
 * com a chave da tentativa (a repetição depois de um resultado incerto leva a
 * mesma); a linha sai de "Para confirmar" pela leitura ao vivo, e o Início
 * relê as edições enviadas (`["eventos"]`). Quem escreve valores (owner e
 * admin, `canSeeCatalogPrice`) fecha o preço no mesmo ato (parte 10): a
 * proposta sobe antes para valores/, no mesmo nome em todas as tentativas do
 * mesmo arquivo, e o preço só vai quando digitado; o interno não vê os campos.
 */

/** Os grupos que cada filtro conta: Próximos conta também as enviadas, como a prancha. */
const CONTADOS_NO_FILTRO: Record<FiltroDaAgenda, readonly GrupoDaAgenda[]> = {
  proximos: ["para_confirmar", "proximos", "rascunhos"],
  em_andamento: ["em_andamento"],
  para_fechar: ["para_fechar"],
  fechados: ["fechados"],
};

type LeituraDaAgenda = Leitura<EdicaoView> & LeituraAoVivo;

function semNadaLido(leitura: LeituraDaAgenda): boolean {
  return leitura.erro && leitura.itens === null;
}

function contagemDe(leituras: readonly LeituraDaAgenda[]): ContagemDoFiltro {
  if (leituras.some(semNadaLido)) return "falhou";
  if (leituras.some((leitura) => leitura.itens === null)) return null;
  return leituras.reduce((soma, leitura) => soma + (leitura.itens?.length ?? 0), 0);
}

/**
 * O pedido da confirmação: o que a pessoa vê no diálogo. O "separar até" vazio vai como null, e o servidor grava o padrão;
 * o preço vai só quando digitado, com a proposta que já subiu.
 */
function pedidoDa(linha: LinhaDaAgenda, separarAte: string, preco: Preco | null, folga?: string) {
  return { id: linha.id, expected_edicao: linha.expectedEdicao, separar_ate: separarAte.trim() || null, ...(preco ? { preco } : {}), ...(folga === undefined ? {} : { return_buffer_days: Number(folga) }) };
}

/** A recusa da tela, antes do servidor: fica no diálogo, como a dele, e a chave não se guarda. */
function recusaDaTela(mensagem: string): Error {
  return Object.assign(new Error(mensagem), { code: "invalid-argument" });
}

export default function PaginaEventos() {
  const { user } = useAppUser();
  const confirma = podeConfirmar(user?.publicMetadata.role);
  const escreveValores = canSeeCatalogPrice(user?.publicMetadata.role);
  const { options } = useActiveCustomer();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const tentativa = useTentativaDaEscrita();
  const adocao = useAdocaoNaAgenda();

  const leituras: Record<GrupoDaAgenda, LeituraDaAgenda> = {
    para_confirmar: useLeitura("eventos:para_confirmar", (db) => consultaDaAgenda(db, "para_confirmar"), edicaoDaLeitura),
    proximos: useLeitura("eventos:proximos", (db) => consultaDaAgenda(db, "proximos"), edicaoDaLeitura),
    rascunhos: useLeitura("eventos:rascunhos", (db) => consultaDaAgenda(db, "rascunhos"), edicaoDaLeitura),
    em_andamento: useLeitura("eventos:em_andamento", (db) => consultaDaAgenda(db, "em_andamento"), edicaoDaLeitura),
    para_fechar: useLeitura("eventos:para_fechar", (db) => consultaDaAgenda(db, "para_fechar"), edicaoDaLeitura),
    fechados: useLeitura("eventos:fechados", (db) => consultaDaAgenda(db, "fechados"), edicaoDaLeitura),
  };

  const [filtro, setFiltro] = useState<FiltroDaAgenda>("proximos");
  const edicoesComPreco = filtro === "proximos" || filtro === "para_fechar" ? leituras[filtro].itens ?? [] : [];
  const precos = usePrecosDasEdicoes(edicoesComPreco.map((edicao) => edicao.id), escreveValores);
  const [busca, setBusca] = useState("");
  const [aberta, setAberta] = useState<LinhaDaAgenda | null>(null);
  const [folga, setFolga] = useState("1");
  const [separarAte, setSepararAte] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [preco, setPreco] = useState<ValorDoPreco>(PRECO_VAZIO);
  const [progresso, setProgresso] = useState<number | null>(null);
  /** O cliente da edição aberta, para o caminho da proposta (eventos/<cliente>/<edição>/valores/). */
  const [clienteDaAberta, setClienteDaAberta] = useState<string | null>(null);
  /** O nome da proposta no Storage, um por arquivo: a nova tentativa sobe no mesmo nome, e a regra não regrava. */
  const nomesDasPropostas = useRef(new Map<File, string>());

  const nomes = useMemo(() => new Map(options.map((opcao) => [opcao.code, opcao.name])), [options]);
  const hoje = hojeIso();
  const linhasDe = (leitura: LeituraDaAgenda): LinhaDaAgenda[] =>
    (leitura.itens ?? []).map((view) => linhaDaAgenda(view, nomes.get(view.customer_code) ?? view.customer_code, hoje, precos ? precos[view.id] ?? null : undefined));
  const grupos = Object.fromEntries(Object.entries(leituras).map(([grupo, leitura]) => [grupo, { linhas: linhasDe(leitura) }])) as Record<
    GrupoDaAgenda,
    { linhas: LinhaDaAgenda[] }
  >;

  // À vista: "Para confirmar" e os grupos do filtro. A tela espera só por eles; a falha deles é a da tela.
  const aVista = [leituras.para_confirmar, ...GRUPOS_DO_FILTRO[filtro].map((grupo) => leituras[grupo])];
  const estado: EstadoDaAgenda = aVista.some(semNadaLido) ? "erro" : aVista.every((leitura) => leitura.itens !== null) ? "pronto" : "carregando";
  const contagens = Object.fromEntries(
    Object.entries(CONTADOS_NO_FILTRO).map(([opcao, contados]) => [opcao, contagemDe(contados.map((grupo) => leituras[grupo]))]),
  ) as Record<FiltroDaAgenda, ContagemDoFiltro>;

  const nomeDaPropostaDe = (arquivo: File): string => {
    const guardado = nomesDasPropostas.current.get(arquivo);
    if (guardado) return guardado;
    const nome = nomeDaProposta(tipoDoArquivo(arquivo));
    if (!nome) throw recusaDaTela("A proposta precisa ser PDF ou imagem.");
    nomesDasPropostas.current.set(arquivo, nome);
    return nome;
  };

  /** O preço do pedido como a tela o tem, com a proposta pelo nome guardado: o pedido da tentativa ("Tentar de novo"). */
  const precoDoPedido = (valor: ValorDoPreco): Preco | null => {
    const { preco: semProposta } = precoDosCampos(valor);
    if (!semProposta) return null;
    const nome = valor.proposta ? nomesDasPropostas.current.get(valor.proposta) : undefined;
    return valor.proposta && nome ? { ...semProposta, proposta: propostaDoArquivo(valor.proposta, nome) } : semProposta;
  };

  const confirmar = useMutation({
    mutationFn: async ({ linha, separar, valor, cliente, dias }: { linha: LinhaDaAgenda; separar: string; valor: ValorDoPreco | null; cliente: string | null; dias?: string }) => {
      let doPreco: Preco | null = null;
      if (valor) {
        const campos = precoDosCampos(valor);
        if (campos.erro) throw recusaDaTela(campos.erro);
        doPreco = campos.preco;
        if (doPreco && valor.proposta) {
          const problema = problemaDaProposta(valor.proposta);
          if (problema) throw recusaDaTela(problema);
          if (!cliente) throw recusaDaTela("Edição não encontrada.");
          setProgresso(0);
          const proposta = await subirProposta(valor.proposta, { customer_code: cliente, edition_id: linha.id }, nomeDaPropostaDe(valor.proposta), setProgresso);
          doPreco = { ...doPreco, proposta };
        }
      }
      const pedido = pedidoDa(linha, separar, doPreco, dias);
      return tentativa.enviar(pedido, () => pedido, (corpo) => confirmarEdicao(corpo));
    },
    onMutate: () => setErro(null),
    onSettled: () => setProgresso(null),
    onSuccess: (_resultado, { linha }) => {
      setAberta(null);
      toast({ title: "Edição confirmada.", description: `${linha.evento} · ${linha.cliente}` });
      // A linha sai de "Para confirmar" pela leitura ao vivo; o Início relê as enviadas (a edição sem pedido não muda solicitação).
      void queryClient.invalidateQueries({ queryKey: ["eventos"] });
    },
    onError: (falha: Error) => {
      // A recusa fica no diálogo, com a frase do servidor; o resultado incerto avisa que não houve confirmação.
      if (desfechoDoErro(falha) === "recusado") {
        setErro(falha.message);
        return;
      }
      toast({ ...avisoDoErroDaEscrita(falha, "Edição não confirmada"), description: falha.message });
    },
  });

  const folgaDaEdicao = RESERVA_POR_PERIODO && aberta?.pedidoId ? folga : undefined;
  const confirmacao = aberta
    ? {
        linha: aberta,
        separarAte,
        folga: folgaDaEdicao,
        onFolga: (valor: string) => { setFolga(valor); setErro(null); },
        onSepararAte: (valor: string) => {
          setSepararAte(valor);
          setErro(null);
        },
        estado: confirmar.isPending ? ("andamento" as const) : ("repouso" as const),
        erro,
        rotulo: tentativa.repete(pedidoDa(aberta, separarAte, escreveValores ? precoDoPedido(preco) : null, folgaDaEdicao)) ? "Tentar de novo" : rotuloDoConfirmar(escreveValores),
        // Quem não escreve valores não vê os campos do preço (null): o diálogo da parte 7.
        preco: escreveValores ? preco : null,
        onPreco: (valor: ValorDoPreco) => {
          setPreco(valor);
          setErro(null);
        },
        progresso,
        onConfirmar: () => {
          if (!confirmar.isPending) confirmar.mutate({ linha: aberta, separar: separarAte, valor: escreveValores ? preco : null, cliente: clienteDaAberta, dias: folgaDaEdicao });
        },
        onFechar: () => {
          setAberta(null);
          setErro(null);
        },
      }
    : null;

  return (
    <EventosView
      estado={estado}
      leitura={novaTentativaDe(aVista)}
      filtro={filtro}
      onFiltro={setFiltro}
      contagens={contagens}
      busca={busca}
      onBusca={setBusca}
      grupos={grupos}
      podeConfirmar={confirma}
      escreveValores={escreveValores}
      papel={user?.publicMetadata.role ?? null}
      confirmacao={confirmacao}
      adocao={adocao.dialogo}
      onAdotar={adocao.abrir}
      onConfirmar={(linha) => {
        setAberta(linha);
        setSepararAte(linha.separarAtePadrao ?? "");
        setFolga("1");
        setPreco(PRECO_VAZIO);
        setErro(null);
        setClienteDaAberta(Object.values(leituras).flatMap((leitura) => leitura.itens ?? []).find((view) => view.id === linha.id)?.customer_code ?? null);
      }}
    />
  );
}
