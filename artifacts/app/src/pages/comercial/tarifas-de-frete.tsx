import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CarregandoNaRegiao } from "@/components/ui/carregando-na-regiao";
import { useToast } from "@/hooks/use-toast";
import { useAppUser } from "@/lib/auth";
import { dataBr } from "@/lib/comercial/clientes";
import { listarTarifasDeFrete, salvarTarifasDeFrete } from "@/lib/wms/frete";
import {
  basesDaTarifa,
  finalidadesDaTarifa,
  moedaDaTarifa,
  unidadesDaTarifa,
  type TabelaDeFrete,
  type TarifaDeFrete,
} from "@/lib/wms/tarifas-de-frete";
import { TarifaDeFreteDialog } from "./tarifa-de-frete-dialog";

type Props = {
  customerCode: string;
  nomeCliente: string;
  hoje: string;
  somenteLeitura: boolean;
};

function Faixas({ tarifa }: { tarifa: TarifaDeFrete }) {
  if (tarifa.basis === "fixed") {
    return (
      <p className="mt-2 font-semibold">
        {moedaDaTarifa(tarifa.bands[0].flat_cents)} por pedido
      </p>
    );
  }
  const unidade = unidadesDaTarifa[tarifa.basis];
  return (
    <details className="mt-2">
      <summary className="min-h-11 cursor-pointer py-2 font-medium">
        {basesDaTarifa[tarifa.basis]} · {tarifa.bands.length}{" "}
        {tarifa.bands.length === 1 ? "faixa" : "faixas"}
      </summary>
      <dl className="divide-y rounded-md border px-3">
        {tarifa.bands.map((faixa, index) => {
          const anterior = index ? tarifa.bands[index - 1].up_to : null;
          const numero = (valor: number) =>
            valor.toLocaleString("pt-BR", { maximumFractionDigits: 12 });
          let intervalo = "Qualquer medida";
          if (anterior !== null)
            intervalo = `Acima de ${numero(anterior)} ${unidade}`;
          if (faixa.up_to !== null)
            intervalo =
              anterior !== null
                ? `${intervalo}, até ${numero(faixa.up_to)} ${unidade}`
                : `Até ${numero(faixa.up_to)} ${unidade}`;
          return (
            <div
              key={index}
              className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2"
            >
              <dt>{intervalo}</dt>
              <dd className="font-medium tabular-nums">
                {moedaDaTarifa(faixa.flat_cents)}
                {faixa.unit_cents > 0 &&
                  ` + ${moedaDaTarifa(faixa.unit_cents)} por ${unidade}`}
              </dd>
            </div>
          );
        })}
      </dl>
    </details>
  );
}

function Cadastro({ customerCode, nomeCliente, hoje, somenteLeitura }: Props) {
  const { user } = useAppUser();
  const acionador = useRef<HTMLButtonElement | null>(null);
  const cache = useQueryClient();
  const { toast } = useToast();
  const queryKey = ["tarifas-de-frete", user?.uid, customerCode];
  const consulta = useQuery({
    queryKey,
    queryFn: () => listarTarifasDeFrete(customerCode),
    enabled: Boolean(user?.uid),
    staleTime: 0,
    retry: false,
  });
  // Congele o livro e sua revisão ao abrir. Uma atualização em outra sessão não
  // pode fazer um formulário antigo sobrescrever tarifas que o usuário não viu.
  const [edicao, setEdicao] = useState<{
    livro: TabelaDeFrete;
    tarifa?: TarifaDeFrete;
  } | null>(null);
  const gravar = useMutation({
    mutationFn: ({
      livro,
      tarifa,
    }: {
      livro: TabelaDeFrete;
      tarifa: TarifaDeFrete;
    }) => {
      const rates = livro.rates.some((r) => r.id === tarifa.id)
        ? livro.rates.map((r) => (r.id === tarifa.id ? tarifa : r))
        : [...livro.rates, tarifa];
      return salvarTarifasDeFrete(customerCode, livro.version, rates);
    },
    onSuccess: async (novoLivro) => {
      await cache.cancelQueries({ queryKey, exact: true });
      cache.setQueryData(queryKey, novoLivro);
      setEdicao(null);
      toast({ title: "Tarifa de frete salva" });
    },
  });
  const livro = consulta.data;
  const desatualizado =
    (gravar.error as { code?: string } | null)?.code === "aborted";
  const editar = (botao: HTMLButtonElement, tarifa?: TarifaDeFrete) => {
    if (!livro || somenteLeitura) return;
    acionador.current = botao;
    gravar.reset();
    setEdicao({ livro, tarifa });
  };

  if (consulta.isError)
    return (
      <div className="space-y-2">
        <p role="alert" className="text-sm text-destructive-soft-foreground">
          {consulta.error.message}
        </p>
        <Button variant="outline" onClick={() => void consulta.refetch()}>
          Tentar novamente
        </Button>
      </div>
    );
  if (!livro)
    return (
      <CarregandoNaRegiao
        rotulo="Carregando a tabela…"
        onTentar={() => void consulta.refetch()}
      />
    );
  return (
    <div className="space-y-3">
      {!somenteLeitura && (
        <Button
          variant="outline"
          disabled={livro.rates.length >= 120}
          onClick={(e) => editar(e.currentTarget)}
        >
          <Plus />
          Nova tarifa
        </Button>
      )}
      {!livro.rates.length && (
        <p className="text-sm text-muted-foreground">
          Nenhuma tarifa cadastrada para este cliente.
        </p>
      )}
      <ul className="divide-y">
        {livro.rates.map((tarifa) => {
          const estoque = livro.stocks.find(
            (item) => item.stock_id === tarifa.stock_id,
          );
          return (
            <li
              key={tarifa.id}
              className="min-w-0 space-y-1 py-3 text-sm [overflow-wrap:anywhere]"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h3 className="font-semibold">{tarifa.name}</h3>
                {!somenteLeitura && (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Editar ${tarifa.name}`}
                    onClick={(e) => editar(e.currentTarget, tarifa)}
                  >
                    <Pencil />
                    Editar
                  </Button>
                )}
              </div>
              <p>
                {estoque?.name || tarifa.stock_id || "Todos os estoques"} ·{" "}
                {finalidadesDaTarifa[tarifa.purpose]}
              </p>
              <p className="text-muted-foreground">
                {tarifa.destination_state || "Todos os estados"}
                {tarifa.postal_from &&
                  ` · CEP ${tarifa.postal_from} a ${tarifa.postal_to}`}
              </p>
              <p className="text-muted-foreground">
                Vigência de {dataBr(tarifa.valid_from)}
                {tarifa.valid_until
                  ? ` a ${dataBr(tarifa.valid_until)}`
                  : ", sem data final"}
              </p>
              <Faixas tarifa={tarifa} />
            </li>
          );
        })}
      </ul>
      {edicao && (
        <TarifaDeFreteDialog
          restaurarFoco={() => acionador.current?.focus()}
          tarifa={edicao.tarifa}
          stocks={edicao.livro.stocks}
          hoje={hoje}
          cliente={nomeCliente}
          ocupado={gravar.isPending}
          erro={gravar.error?.message ?? null}
          desatualizado={desatualizado}
          fechar={() => {
            if (!gravar.isPending) setEdicao(null);
          }}
          salvar={(tarifa) => gravar.mutate({ livro: edicao.livro, tarifa })}
          reler={() => {
            setEdicao(null);
            void consulta.refetch();
          }}
        />
      )}
    </div>
  );
}

export function TarifasDeFreteDoCliente(props: Props) {
  const [aberto, setAberto] = useState(false);
  return (
    <details
      className="min-w-0 rounded-lg border border-border bg-card text-sm"
      open={aberto}
      onToggle={(e) => setAberto(e.currentTarget.open)}
    >
      <summary className="min-h-11 cursor-pointer px-4 py-3 font-semibold">
        <Truck aria-hidden="true" className="mx-2 inline size-4" />
        Tarifas de frete do cliente
      </summary>
      {aberto && (
        <div className="space-y-3 border-t px-4 py-3">
          <p className="font-medium">{props.nomeCliente}</p>
          <Cadastro {...props} />
        </div>
      )}
    </details>
  );
}
