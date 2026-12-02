import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useToast } from "@/hooks/use-toast";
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
import { edicaoDaLeitura } from "@/lib/eventos/leitura";
import type { EdicaoView } from "@/lib/eventos/tipos";
import { hojeIso } from "@/lib/operacao/fila";
import { novaTentativaDe, useLeitura, type Leitura, type LeituraAoVivo } from "@/lib/operacao/leitura";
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
 * relê as edições enviadas (`["eventos"]`).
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

/** O pedido da confirmação: o que a pessoa vê no diálogo. O "separar até" vazio vai como null, e o servidor grava o padrão. */
function pedidoDa(linha: LinhaDaAgenda, separarAte: string) {
  return { id: linha.id, expected_edicao: linha.expectedEdicao, separar_ate: separarAte.trim() || null };
}

export default function PaginaEventos() {
  const { user } = useAppUser();
  const confirma = podeConfirmar(user?.publicMetadata.role);
  const { options } = useActiveCustomer();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const tentativa = useTentativaDaEscrita();

  const leituras: Record<GrupoDaAgenda, LeituraDaAgenda> = {
    para_confirmar: useLeitura("eventos:para_confirmar", (db) => consultaDaAgenda(db, "para_confirmar"), edicaoDaLeitura),
    proximos: useLeitura("eventos:proximos", (db) => consultaDaAgenda(db, "proximos"), edicaoDaLeitura),
    rascunhos: useLeitura("eventos:rascunhos", (db) => consultaDaAgenda(db, "rascunhos"), edicaoDaLeitura),
    em_andamento: useLeitura("eventos:em_andamento", (db) => consultaDaAgenda(db, "em_andamento"), edicaoDaLeitura),
    para_fechar: useLeitura("eventos:para_fechar", (db) => consultaDaAgenda(db, "para_fechar"), edicaoDaLeitura),
    fechados: useLeitura("eventos:fechados", (db) => consultaDaAgenda(db, "fechados"), edicaoDaLeitura),
  };

  const [filtro, setFiltro] = useState<FiltroDaAgenda>("proximos");
  const [busca, setBusca] = useState("");
  const [aberta, setAberta] = useState<LinhaDaAgenda | null>(null);
  const [separarAte, setSepararAte] = useState("");
  const [erro, setErro] = useState<string | null>(null);

  const nomes = useMemo(() => new Map(options.map((opcao) => [opcao.code, opcao.name])), [options]);
  const hoje = hojeIso();
  const linhasDe = (leitura: LeituraDaAgenda): LinhaDaAgenda[] =>
    (leitura.itens ?? []).map((view) => linhaDaAgenda(view, nomes.get(view.customer_code) ?? view.customer_code, hoje));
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

  const confirmar = useMutation({
    mutationFn: ({ linha, separar }: { linha: LinhaDaAgenda; separar: string }) => {
      const pedido = pedidoDa(linha, separar);
      return tentativa.enviar(pedido, () => pedido, (corpo) => confirmarEdicao(corpo));
    },
    onMutate: () => setErro(null),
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

  const confirmacao = aberta
    ? {
        linha: aberta,
        separarAte,
        onSepararAte: (valor: string) => {
          setSepararAte(valor);
          setErro(null);
        },
        estado: confirmar.isPending ? ("andamento" as const) : ("repouso" as const),
        erro,
        rotulo: tentativa.repete(pedidoDa(aberta, separarAte)) ? "Tentar de novo" : undefined,
        onConfirmar: () => {
          if (!confirmar.isPending) confirmar.mutate({ linha: aberta, separar: separarAte });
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
      papel={user?.publicMetadata.role ?? null}
      confirmacao={confirmacao}
      onConfirmar={(linha) => {
        setAberta(linha);
        setSepararAte(linha.separarAtePadrao ?? "");
        setErro(null);
      }}
    />
  );
}
