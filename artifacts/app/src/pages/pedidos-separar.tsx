import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { collection, doc, query, where } from "firebase/firestore";
import { useSearch } from "wouter";

import type { CaixaDaLinha } from "@workspace/dominio";

import { ConcluirSeparacaoDialog } from "@/features/warehouse-ops/concluir-separacao";
import { DividirEmVolumesDialog } from "@/features/warehouse-ops/dividir-em-volumes";
import { OutraCaixaDialog, type OutraCaixaDaLinha } from "@/features/warehouse-ops/outra-caixa";
import { SepararMenosDialog, type DiferencaDaLinha } from "@/features/warehouse-ops/separar-menos";
import { useToast } from "@/hooks/use-toast";
import { recordStockId, stockDisplayName } from "@/lib/wms/stock-scope";
import { useActiveCustomer } from "@/lib/active-customer-context";
import { useAppUser } from "@/lib/auth";
import type { EstadoDaAcao } from "@/components/ui/botao-de-acao";
import { relerDoZero } from "@/lib/carregando/reler-do-zero";
import { CARREGANDO } from "@/lib/carregando/tempo";
import { AvisoDaReserva } from "@/features/eventos/aviso-da-reserva";
import { RESERVA_POR_PERIODO } from "@/lib/eventos/reserva";
import { prazoEsgotado } from "@/lib/conexao";
import { juntarTentativas, novaTentativaDe, useDocumento, useLeitura } from "@/lib/operacao/leitura";
import { faltaDaConsulta, useLeituraComFalha } from "@/lib/carregando/use-leitura-com-falha";
import { textoDoParaQuando } from "@/lib/order-queue";
import { canDecideRequests, canOperateWarehouse } from "@/lib/permissions";
import { useItemPhotos } from "@/lib/use-item-photos";
import { warehouseBoxFromRecord } from "@/lib/warehouse-boxes";
import { labelsUrl } from "@/lib/warehouse-labels";
import {
  caixasComOItem,
  caixasDoPedido,
  caixasGravadas,
  caixasParaEnviar,
  caixasVaziasDoPedido,
  entradaDasCaixas,
  etiquetasParaTrocar,
  linhaDeEntrada,
  sugestaoDaLinha,
  type CaixaDaPrateleira,
} from "@/lib/warehouse-ops/caixas-da-separacao";
import {
  divisaoDaLinha,
  pedidoDaDivisao,
  separadasParaDividir,
  textoDosVolumesFechados,
  type DivisaoEmVolumes,
  type ModoDaDivisao,
  type ParteDaDivisao,
} from "@/lib/warehouse-ops/divisao-em-volumes";
import { hrefDaListaDeSeparacao, pedidoDaBusca, resumoDoGrupo, type LinhaDaLista } from "@/lib/warehouse-ops/lista-de-separacao";
import { fetchJson, type WarehouseOpsResponse, type WarehouseTaskItem } from "@/lib/warehouse-ops/model";
import { oQueNaoChegou, useAnunciarARecusa } from "@/lib/warehouse-ops/o-que-nao-chegou";
import { groupWarehouseOrders } from "@/lib/warehouse-ops/orders";
import { hrefDoRomaneio } from "@/lib/warehouse-ops/romaneio";
import { estadoDaLinha, idDaTarefaDeSeparacao, itemDaLinhaDeSeparacao, progressoDoPedido, separacaoComecou } from "@/lib/warehouse-ops/separacao";
import { comTamanhoDoCatalogo } from "@/lib/warehouse-ops/tamanho-do-catalogo";
import { useLeituraDaLista } from "@/lib/warehouse-ops/use-lista-de-separacao";
import { useTamanhosDoCatalogo } from "@/lib/warehouse-ops/use-tamanhos-do-catalogo";
import { useVolumesDoPedido } from "@/lib/warehouse-ops/use-volumes-do-pedido";
import {
  avisoDosVolumes,
  nomeDoVolume,
  textoDeVolumes,
  volumesAoConcluir,
  volumesDaSeparacao,
  volumesDaTarefa,
  type VolumeDoPedido,
} from "@/lib/warehouse-ops/volumes-do-pedido";
import { concluirSeparacao, desfazerLinha, dividirLinha, fecharVolume, separarLinha, separarMenos } from "@/lib/wms/separacao";

import { PedidoSeparadoView } from "./pedido-separado-view";
import { PedidosSepararView, type EstadoDaBancada } from "./pedidos-separar-view";

const SEM_ITENS: WarehouseTaskItem[] = [];

type Acao =
  | { tipo: "separar" | "desfazer"; linha: LinhaDaLista }
  | { tipo: "menos"; linha: LinhaDaLista; diferenca: DiferencaDaLinha }
  | { tipo: "outra" | "levar"; linha: LinhaDaLista; caixas: Array<{ box_code: string; qty: number }> }
  | { tipo: "dividir"; linha: LinhaDaLista; divisao: DivisaoEmVolumes };

/** O diálogo de "Dividir em volumes" guarda só as linhas dele; o resto vem ao vivo (parte 7b). */
type DivisaoAberta = { id: string; modo: ModoDaDivisao; partes: ParteDaDivisao[] };

/**
 * Pedidos › Separar (separação com caixas, partes 2, 3b e 5): a bancada do
 * pedido da URL (?pedido=). As linhas vêm ao vivo do servidor: o que outra
 * pessoa separa aparece sem recarregar, e quem volta no dia seguinte continua
 * de onde parou. Cada "Separar", "Desfazer" e "Separar menos" grava na hora
 * pela callable; "Concluir separação" fecha a separação e a embalagem, com o
 * lacre, numa chamada.
 *
 * As caixas (parte 3b) também vêm ao vivo: a linha por separar mostra de qual
 * caixa o sistema vai tirar, e a separada, de onde saiu. "Separar" deixa o
 * servidor baixar a caixa mais antiga; "Outra caixa" manda as que a pessoa
 * informou.
 *
 * Os volumes (parte 4) moram na tarefa, ao vivo: a linha separada entra no
 * volume aberto, "Fechar volume" fecha com o peso, e "Levar a caixa" manda
 * as caixas que a bancada mostrou, para a que sai inteira virar o volume.
 *
 * O pedido já separado (parte 4d) abre aqui com os volumes, as etiquetas com
 * o total e o romaneio: é onde "Confirmar separação" deixa a pessoa, e para
 * onde "Ver volumes" de Para entregar leva.
 *
 * "Dividir em volumes" (parte 7b) parte dos volumes da tarefa lida ao vivo,
 * com as unidades gravadas. O diálogo guarda só as linhas dele: o volume
 * aberto, o que as outras linhas têm nele e os números são refeitos a cada
 * leitura, e depois de "Os volumes mudaram" ele mostra o novo estado com as
 * mesmas quantidades.
 */
export default function PaginaPedidosSeparar() {
  const chave = pedidoDaBusca(useSearch());
  const { user } = useAppUser();
  const papel = user?.publicMetadata.role;
  const operador = canOperateWarehouse(papel);
  const coordenacao = canDecideRequests(papel);
  const { options: clientes } = useActiveCustomer();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // A mesma chave da fila de Pedidos: quem veio dela já tem o pedido lido.
  const ops = useQuery({
    queryKey: ["warehouse-ops"],
    queryFn: () => fetchJson<WarehouseOpsResponse>("/api/warehouse/ops"),
    refetchOnWindowFocus: false,
  });
  // A fila que falhou sem nada lido fica na falha enquanto tenta de novo: o aviso não sai e volta no mesmo quadro, e o
  // foco fica no "Tentar de novo" (revisão da parte 13l).
  const opsNaTela = useLeituraComFalha(ops);
  const pedido = useMemo(() => (chave ? groupWarehouseOrders(ops.data).find((order) => order.key === chave) : undefined), [chave, ops.data]);
  const tarefa = pedido?.pick;
  const pickTaskId = idDaTarefaDeSeparacao(tarefa);
  const codigoDoCliente = tarefa?.customer_code ?? null;
  const stockId = recordStockId(tarefa);
  const fotoDoItem = useItemPhotos(Boolean(tarefa), codigoDoCliente, stockId);

  // As linhas e a tarefa ao vivo; enquanto não chegam, vale o que a fila leu.
  const linhasAoVivo = useLeitura(
    pickTaskId ? `pick_lines:${pickTaskId}` : null,
    (db) => query(collection(db, "pick_lines"), where("pick_task_id", "==", pickTaskId)),
    itemDaLinhaDeSeparacao,
  );
  const tarefaAoVivo = useDocumento(
    pickTaskId ? `pick_tasks/${pickTaskId}` : null,
    (db) => doc(db, "pick_tasks", pickTaskId ?? "-"),
    (_id, data) => ({
      status: String(data.status ?? ""),
      stock_reservation_status: String(data.stock_reservation_status ?? ""),
      separation_started_at: data.separation_started_at ? String(data.separation_started_at) : null,
      volumes: volumesDaTarefa(data.volumes),
    }),
  );
  const linhasDaTarefa = linhasAoVivo.itens ?? tarefa?.items ?? SEM_ITENS;
  // O tamanho que mora só no campo Tamanho do SKU ("475ML", a capacidade do copo): a linha não o grava, e o
  // cadastro é o mesmo que as fotos dos itens já leram. A linha e o volume saem com ele.
  const tamanhos = useTamanhosDoCatalogo(Boolean(pickTaskId));
  const itens = useMemo(() => comTamanhoDoCatalogo(linhasDaTarefa, tamanhos), [linhasDaTarefa, tamanhos]);
  const situacao = tarefaAoVivo.item ?? tarefa;
  const aguardaSeparacao = RESERVA_POR_PERIODO && situacao?.status === "planned" && situacao.stock_reservation_status === "scheduled";
  const lista = useLeituraDaLista(itens, codigoDoCliente, stockId);
  const progresso = useMemo(() => progressoDoPedido(itens), [itens]);
  // Os volumes só com a tarefa lida ao vivo: é nela que eles moram.
  const volumesDaTarefaAoVivo = tarefaAoVivo.item?.volumes;
  const volumes = useMemo(() => (volumesDaTarefaAoVivo ? volumesDaSeparacao(volumesDaTarefaAoVivo, itens) : undefined), [volumesDaTarefaAoVivo, itens]);

  // As caixas guardadas do cliente e o conteúdo de entrada das da abertura, ao vivo.
  const caixasAoVivo = useLeitura(
    codigoDoCliente ? `warehouse_boxes:${codigoDoCliente}:guardadas` : null,
    (db) => query(collection(db, "warehouse_boxes"), where("customer_code", "==", codigoDoCliente), where("status", "==", "stored")),
    (id, data) => warehouseBoxFromRecord({ id, ...data }),
  );
  const entradaAoVivo = useLeitura(
    codigoDoCliente ? `opening_inventory_lines:${codigoDoCliente}` : null,
    (db) => query(collection(db, "opening_inventory_lines"), where("customer_code", "==", codigoDoCliente)),
    linhaDeEntrada,
  );
  const caixasDoEstoque = useMemo(() => caixasAoVivo.itens?.filter((caixa) => recordStockId(caixa) === stockId), [caixasAoVivo.itens, stockId]);
  // De qual caixa cada linha sai: a sugestão, na linha por separar; o gravado, na separada.
  const { caixasDaLinha, candidatasDaLinha } = useMemo(() => {
    const daLinha = new Map<string, CaixaDaLinha[]>();
    const candidatas = new Map<string, CaixaDaPrateleira[]>();
    const guardadas = caixasDoEstoque;
    const linhas = entradaAoVivo.itens?.filter((linha) => recordStockId(linha) === stockId);
    const entrada = guardadas && linhas ? entradaDasCaixas(guardadas, linhas) : null;
    for (const linha of lista.grupos.flatMap((grupo) => grupo.linhas)) {
      if (estadoDaLinha(linha.item) !== "pendente") {
        daLinha.set(linha.id, caixasGravadas(linha.item));
      } else if (guardadas && entrada) {
        const daPrateleira = caixasComOItem(linha.item, guardadas, entrada, codigoDoCliente);
        candidatas.set(linha.id, daPrateleira);
        daLinha.set(linha.id, sugestaoDaLinha(linha.item, daPrateleira).caixas);
      }
    }
    return { caixasDaLinha: daLinha, candidatasDaLinha: candidatas };
  }, [lista.grupos, caixasDoEstoque, entradaAoVivo.itens, codigoDoCliente, stockId]);
  // As caixas que o pedido abriu e que estão com a etiqueta velha, e as caixas do pedido para o diálogo de concluir.
  const etiquetas = useMemo(() => (caixasDoEstoque ? etiquetasParaTrocar(itens, caixasDoEstoque) : []), [itens, caixasDoEstoque]);
  const caixasDoDialogo = useMemo(() => (caixasDoEstoque ? caixasDoPedido(itens, caixasDoEstoque) : null), [itens, caixasDoEstoque]);
  // "Levar a caixa" só na linha por separar de que alguma caixa sai inteira.
  const caixasInteiras = useMemo(() => {
    const inteiras = new Map<string, number>();
    for (const id of candidatasDaLinha.keys()) {
      const quantas = (caixasDaLinha.get(id) ?? []).filter((caixa) => caixa.inteira).length;
      if (quantas) inteiras.set(id, quantas);
    }
    return inteiras;
  }, [caixasDaLinha, candidatasDaLinha]);
  // "Outra caixa" só faz sentido com mais de uma caixa na prateleira para escolher.
  const comOutraCaixa = useMemo(
    () => new Set([...candidatasDaLinha].filter(([, daPrateleira]) => daPrateleira.length > 1).map(([id]) => id)),
    [candidatasDaLinha],
  );

  const solicitacaoId = pedido?.requestId ?? null;
  const solicitacao = useDocumento(
    solicitacaoId ? `customer_requests/${solicitacaoId}:bancada` : null,
    (db) => doc(db, "customer_requests", solicitacaoId ?? "-"),
    (_id, data) => ({ paraQuando: data.due_at as unknown, edicaoId: String(data.event_edition_id ?? "") }),
  );
  const paraQuando = solicitacao.item ? textoDoParaQuando(solicitacao.item.paraQuando) : "";
  const resumo = [
    clientes.find((cliente) => cliente.code === codigoDoCliente)?.name || codigoDoCliente,
    tarefa && stockDisplayName(tarefa),
    aguardaSeparacao ? null : resumoDoGrupo({ itens: progresso.itens, unidades: progresso.unidades }),
    paraQuando ? `Para quando ${paraQuando}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  // As linhas com uma gravação em curso e a ação de cada uma: o botão tocado mostra a espera (carregamento v2, parte 13c).
  const [ocupadas, setOcupadas] = useState<ReadonlyMap<string, Acao["tipo"]>>(new Map());
  const [diferenca, setDiferenca] = useState<DiferencaDaLinha | null>(null);
  const [outraCaixa, setOutraCaixa] = useState<OutraCaixaDaLinha | null>(null);
  const [divisao, setDivisao] = useState<DivisaoAberta | null>(null);
  const [lacre, setLacre] = useState<string | null>(null);
  // A chave da conclusão vale enquanto o diálogo está aberto: repetir continua de onde parou.
  const chaveDaConclusao = useRef<string | null>(null);
  // Concluído agora: a tela do pedido separado entra sem esperar a fila ler de novo.
  const [concluiuAgora, setConcluiuAgora] = useState(false);
  // O fim da conclusão no botão do diálogo: o erro por 2 s, ou o "Conferir" do prazo sem resposta.
  const [fimDaConclusao, setFimDaConclusao] = useState<"erro" | "sem-resposta" | null>(null);
  const [conferindo, setConferindo] = useState(false);
  const separado = Boolean(pedido && pickTaskId && (pedido.stage !== "separar" || concluiuAgora));
  const pedidoId = pedido?.orderId ?? pedido?.key ?? null;
  const doPedidoSeparado = useVolumesDoPedido(separado ? pedidoId : null);
  const caixasVazias = useMemo(() => (separado && caixasDoEstoque ? caixasVaziasDoPedido(itens, caixasDoEstoque) : []), [separado, itens, caixasDoEstoque]);

  // "Dividir em volumes" (parte 7b): a linha separada ganha o botão enquanto tem 2 un. ou mais no volume aberto.
  const linhasDaLista = useMemo(() => lista.grupos.flatMap((grupo) => grupo.linhas), [lista.grupos]);
  const paraDividir = useMemo(
    () => (volumesDaTarefaAoVivo ? separadasParaDividir(linhasDaLista, volumesDaTarefaAoVivo) : undefined),
    [linhasDaLista, volumesDaTarefaAoVivo],
  );
  // O diálogo com a linha, o volume aberto, o que as outras linhas têm nele e os números de agora; as linhas, as dele.
  const divisaoNaTela = useMemo(() => {
    if (!divisao || !volumesDaTarefaAoVivo) return null;
    const linha = linhasDaLista.find((candidata) => candidata.id === divisao.id);
    return linha ? divisaoDaLinha({ linha, modo: divisao.modo, volumes: volumesDaTarefaAoVivo, caixas: caixasDaLinha.get(linha.id), partes: divisao.partes }) : null;
  }, [divisao, volumesDaTarefaAoVivo, linhasDaLista, caixasDaLinha]);
  // A linha que outra pessoa separou, desfez ou dividiu enquanto o diálogo estava aberto: ele fecha, e não volta sozinho.
  useEffect(() => {
    if (divisao && !divisaoNaTela) setDivisao(null);
  }, [divisao, divisaoNaTela]);
  const abrirDivisao = (linha: LinhaDaLista) => {
    if (!volumesDaTarefaAoVivo) return;
    const modo: ModoDaDivisao = estadoDaLinha(linha.item) === "pendente" ? "separar" : "dividir";
    // Começa com um volume por caixa de onde a linha sai (decisão 27).
    const inicial = divisaoDaLinha({ linha, modo, volumes: volumesDaTarefaAoVivo, caixas: caixasDaLinha.get(linha.id) });
    if (inicial) setDivisao({ id: linha.id, modo, partes: inicial.partes });
  };

  const erro = (titulo: string) => (falha: Error) => toast({ title: titulo, description: falha.message, variant: "destructive" });

  const iniciar = useMutation({
    mutationFn: (tarefaUid: string) => fetchJson(`/api/warehouse/tasks/${encodeURIComponent(tarefaUid)}/advance`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ expected_status: "planned", idempotency_key: `${tarefaUid}:planned` }),
    }),
    // As linhas chegam pela escuta de pick_lines; a fila também precisa do novo estado e dos endereços.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["warehouse-ops"] }),
  });

  const gravar = useMutation({
    mutationFn: async (acao: Acao) => {
      if (!pickTaskId) throw new Error("Pedido sem separação criada.");
      const entrada = { pick_task_id: pickTaskId, pick_line_id: acao.linha.id, idempotency_key: crypto.randomUUID() };
      if (acao.tipo === "desfazer") return desfazerLinha(entrada);
      if (acao.tipo === "menos") {
        return separarMenos({ ...entrada, separated_qty: acao.diferenca.separado, shortage_reason: acao.diferenca.motivo, shortage_detail: acao.diferenca.detalhe });
      }
      // "Outra caixa" manda as caixas informadas; "Separar" deixa o servidor baixar a mais antiga.
      if (acao.tipo === "outra") return separarLinha({ ...entrada, boxes: acao.caixas });
      // "Levar a caixa" manda as caixas que a bancada mostrou: a que sai inteira vira o volume.
      if (acao.tipo === "levar") return separarLinha({ ...entrada, boxes: acao.caixas, take_boxes: true });
      // "Dividir em volumes" manda as linhas do diálogo, o volume aberto e a linha como a tela os mostrou.
      if (acao.tipo === "dividir") return dividirLinha({ ...entrada, ...pedidoDaDivisao(acao.divisao) });
      return separarLinha(entrada);
    },
    onMutate: (acao) => setOcupadas((atuais) => new Map(atuais).set(acao.linha.id, acao.tipo)),
    onSettled: (_resultado, _falha, acao) =>
      setOcupadas((atuais) => {
        const proximas = new Map(atuais);
        proximas.delete(acao.linha.id);
        return proximas;
      }),
    onSuccess: (resultado, acao) => {
      if (acao.tipo === "menos") setDiferenca(null);
      if (acao.tipo === "outra") setOutraCaixa(null);
      // O volume fechado que saiu, mudou de número ou de conteúdo: a etiqueta dele precisa sair de novo.
      const aviso = avisoDosVolumes(resultado);
      if (acao.tipo === "dividir") {
        // Fecha o diálogo desta linha; o de outra, aberto enquanto esta ia ao servidor, fica.
        setDivisao((atual) => (atual?.id === acao.linha.id ? null : atual));
        // "Volume 16 fechado": a etiqueta dele fica no botão do volume fechado (decisão 23).
        const fechados = textoDosVolumesFechados(resultado.closed_volumes ?? []);
        if (fechados) {
          toast({ title: fechados, description: aviso ?? undefined });
          return;
        }
      }
      if (aviso) toast({ title: aviso });
    },
    // A recusa ("Os volumes mudaram...") deixa o diálogo aberto: a leitura ao vivo mostra o novo estado.
    onError: (falha, acao) => erro(acao.tipo === "dividir" ? "Não foi possível dividir a linha" : "Não foi possível gravar a linha")(falha),
  });

  const fechar = useMutation({
    mutationFn: async ({ volume, pesoKg }: { volume: VolumeDoPedido; pesoKg?: number }) => {
      if (!pickTaskId) throw new Error("Pedido sem separação criada.");
      return fecharVolume({ pick_task_id: pickTaskId, volume_id: volume.id, weight_kg: pesoKg, idempotency_key: crypto.randomUUID() });
    },
    onSuccess: (resultado) => toast({ title: `${nomeDoVolume(resultado.volume_number)} fechado` }),
    onError: erro("Não foi possível fechar o volume"),
  });

  /**
   * O fim da separação. A fila do armazém é lida uma vez (a leitura leve no
   * celular, carregamento v2, parte 10): pela conclusão, que relê; pelo
   * "Conferir", que já leu (`jaLida`) e não lê de novo.
   */
  const concluido = async ({ jaLida = false }: { jaLida?: boolean } = {}) => {
    toast({ title: "Separado. O pedido está pronto para entrega." });
    setLacre(null);
    setFimDaConclusao(null);
    chaveDaConclusao.current = null;
    // A pessoa fica no pedido separado: é dali que saem as etiquetas com o total e o romaneio.
    setConcluiuAgora(true);
    if (!jaLida) await queryClient.invalidateQueries({ queryKey: ["warehouse-ops"] });
  };

  const concluir = useMutation({
    mutationFn: async () => {
      if (!pickTaskId) throw new Error("Pedido sem separação criada.");
      chaveDaConclusao.current ??= crypto.randomUUID();
      setFimDaConclusao(null);
      return concluirSeparacao({ pick_task_id: pickTaskId, seal_code: (lacre ?? "").trim(), idempotency_key: chaveDaConclusao.current });
    },
    onSuccess: () => concluido(),
    onError: (falha: Error) => {
      // Sem resposta no prazo, a conclusão pode ter valido: "Conferir" relê, e a chave fica a mesma.
      if (prazoEsgotado(falha)) {
        setFimDaConclusao("sem-resposta");
        return;
      }
      setFimDaConclusao("erro");
      erro("Não foi possível concluir a separação")(falha);
      // Outra pessoa pode ter concluído por baixo: a fila lê de novo e a bancada mostra onde o pedido está.
      void queryClient.invalidateQueries({ queryKey: ["warehouse-ops"] });
    },
  });
  // "Não concluído" fica 2 s no botão e volta a "Confirmar separação"; o motivo fica no toast.
  useEffect(() => {
    if (fimDaConclusao !== "erro") return undefined;
    const volta = setTimeout(() => setFimDaConclusao((atual) => (atual === "erro" ? null : atual)), CARREGANDO.erroVisivelMs);
    return () => clearTimeout(volta);
  }, [fimDaConclusao]);
  // Conferindo, o estado continua sem resposta: o diálogo mostra "Conferindo…", não a conclusão de novo.
  const estadoDaConclusao: EstadoDaAcao = concluir.isPending ? "andamento" : (fimDaConclusao ?? "repouso");
  /** O "Conferir" do prazo sem resposta: relê a fila e nunca reenvia. Concluído por lá, segue o sucesso. */
  const conferirConclusao = async () => {
    if (conferindo) return;
    setConferindo(true);
    try {
      const lida = await queryClient.fetchQuery({ queryKey: ["warehouse-ops"], queryFn: () => fetchJson<WarehouseOpsResponse>("/api/warehouse/ops"), staleTime: 0 });
      const agora = chave ? groupWarehouseOrders(lida).find((order) => order.key === chave) : undefined;
      if (agora && agora.stage !== "separar") await concluido({ jaLida: true });
      else setFimDaConclusao(null);
    } catch (falha) {
      erro("Não foi possível conferir a separação")(falha as Error);
    } finally {
      setConferindo(false);
    }
  };

  const estado: EstadoDaBancada = !chave
    ? "nao_encontrado"
    : opsNaTela.isLoading
      ? "carregando"
      : opsNaTela.isError && !opsNaTela.data
        ? "erro"
        : !pedido || !pickTaskId
          ? "nao_encontrado"
          : separado
            ? "concluida"
            : "pronto";

  // A leitura de apoio que não chegou (parte 13m e a revisão dela): a frase diz o que falta, em qualquer falta, numa frase
  // só ("Não foi possível carregar as caixas e o prazo do pedido."), na coluna do lado, depois dos volumes e das
  // etiquetas: nada entra acima da lista, e o "Separar" não sai do lugar. O "Tentar de novo" dela assina de novo o que
  // falhou; o Anunciador diz só a recusa do servidor que entra (a falta de conexão ele já diz). Na bancada, os volumes
  // (a tarefa), as caixas (e o conteúdo de entrada delas) e o prazo; no pedido separado, as caixas (as etiquetas para
  // trocar e as vazias) e o prazo. As linhas que não chegaram seguem as da fila.
  const apoio = oQueNaoChegou(
    separado
      ? [
          { oQue: "as caixas", leituras: [caixasAoVivo] },
          { oQue: "o prazo do pedido", leituras: [solicitacao] },
        ]
      : [
          { oQue: "os volumes", leituras: [tarefaAoVivo] },
          { oQue: "as caixas", leituras: [caixasAoVivo, entradaAoVivo] },
          { oQue: "o prazo do pedido", leituras: [solicitacao] },
        ],
  );
  useAnunciarARecusa(apoio);
  const apoioNaTela = apoio.frase ? { mensagem: apoio.frase, tentando: apoio.tentando, tentar: apoio.tentar } : null;

  if (estado === "concluida" && pedido && pedidoId) {
    const volumesDoPedido = doPedidoSeparado.volumes;
    const lidos = doPedidoSeparado.estado === "pronto";
    const unidades = lidos ? volumesDoPedido.reduce((soma, volume) => soma + volume.unidades, 0) : progresso.unidadesSeparadas;
    return (
      <PedidoSeparadoView
        numero={pedido.orderNumber}
        selo={pedido.stage === "entregue" ? "entregue" : "separado"}
        resumo={[
          clientes.find((cliente) => cliente.code === codigoDoCliente)?.name || codigoDoCliente,
          tarefa && stockDisplayName(tarefa),
          resumoDoGrupo({ itens: progresso.itens, unidades }),
          lidos && volumesDoPedido.length ? textoDeVolumes(volumesDoPedido.length) : null,
          doPedidoSeparado.pedido?.lacre ? `lacre ${doPedidoSeparado.pedido.lacre}` : null,
          paraQuando ? `Para quando ${paraQuando}` : null,
        ]
          .filter(Boolean)
          .join(" · ")}
        // O pedido que a fila ainda não leu como separado: a remessa chega em seguida.
        estado={
          doPedidoSeparado.estado === "erro" || doPedidoSeparado.estado === "nao_encontrado" ? "erro" : lidos && doPedidoSeparado.pedido?.concluido ? "pronto" : "carregando"
        }
        volumes={volumesDoPedido}
        etiquetasDosVolumesHref={labelsUrl({ order: pedidoId, volumes: "all" })}
        romaneioHref={hrefDoRomaneio(pedidoId)}
        etiquetaDoVolumeHref={(volume) => labelsUrl({ order: pedidoId, volumes: [volume.numero] })}
        etiquetas={etiquetas}
        etiquetasHref={etiquetas.length ? labelsUrl({ boxes: etiquetas.map((etiqueta) => etiqueta.code), order: pedidoId }) : null}
        vazias={caixasVazias}
        onTentar={doPedidoSeparado.tentar}
        leitura={doPedidoSeparado.aoVivo}
        apoio={apoioNaTela}
      />
    );
  }

  // O que falta às leituras da bancada (parte 13l): a fila (a consulta) e as escutas (as linhas, a tarefa, as caixas, a
  // entrada e o prazo). O "Tentar de novo" lê do zero a fila que falhou e assina de novo as escutas sem resposta.
  const leituraDaBancada = juntarTentativas(novaTentativaDe([linhasAoVivo, tarefaAoVivo, caixasAoVivo, entradaAoVivo, solicitacao]), {
    tentando: false,
    tentar: () => {
      if (opsNaTela.isError) void relerDoZero(queryClient, [["warehouse-ops"]]);
    },
    ...faltaDaConsulta(opsNaTela),
  });

  // Enquanto a divisão da linha do diálogo vai ao servidor, ele mostra o que foi mandado: a leitura ao vivo pode chegar antes da resposta.
  // O que outra linha grava (o diálogo dela fechado no meio, "Separar" em outra) não entra neste.
  const pendente = gravar.isPending ? gravar.variables : undefined;
  const divisaoEnviada = pendente?.tipo === "dividir" && pendente.linha.id === divisao?.id ? pendente.divisao : null;

  return (
    <>
      <PedidosSepararView
        estado={estado}
        // A primeira leitura é a da fila: "Tentar de novo" a lê do zero (o react-query não recomeça a leitura presa).
        onTentar={() => relerDoZero(queryClient, [["warehouse-ops"]])}
        leitura={leituraDaBancada}
        apoio={apoioNaTela}
        numero={pedido?.orderNumber ?? ""}
        resumo={resumo}
        inicioAgendado={aguardaSeparacao && tarefa ? {
          aviso: solicitacao.item?.edicaoId && codigoDoCliente ? <AvisoDaReserva consulta={{ edition_id: solicitacao.item.edicaoId, customer_code: codigoDoCliente }} /> : null,
          pendente: iniciar.isPending && iniciar.variables === tarefa.id,
          erro: iniciar.variables === tarefa.id ? iniciar.error?.message : undefined,
          iniciar: () => iniciar.mutate(tarefa.id),
        } : undefined}
        comecouEm={situacao?.separation_started_at}
        comecou={separacaoComecou(situacao, itens)}
        progresso={progresso}
        grupos={lista.grupos}
        listaHref={pedido ? hrefDaListaDeSeparacao(pedido.key) : null}
        operador={operador}
        coordenacao={coordenacao}
        fechada={situacao?.status === "completed"}
        ocupadas={ocupadas}
        caixasDaLinha={caixasDaLinha}
        comOutraCaixa={comOutraCaixa}
        etiquetas={etiquetas}
        // Com o pedido junto, a volta das etiquetas é à bancada.
        etiquetasHref={etiquetas.length ? labelsUrl({ boxes: etiquetas.map((etiqueta) => etiqueta.code), order: pedidoId }) : null}
        volumes={volumes}
        caixasInteiras={caixasInteiras}
        fechandoVolume={fechar.isPending}
        // A etiqueta sai ao fechar o volume, sem o total (decisão 12).
        etiquetaDoVolumeHref={(volume) => (pedido ? labelsUrl({ order: pedido.orderId ?? pedido.key, volumes: [volume.numero] }) : null)}
        fotoDe={(item) => fotoDoItem(item.sku_code, item.sku, item.client_item_code)}
        onSeparar={(linha) => gravar.mutate({ tipo: "separar", linha })}
        onDesfazer={(linha) => gravar.mutate({ tipo: "desfazer", linha })}
        onLevarACaixa={(linha) =>
          gravar.mutate({ tipo: "levar", linha, caixas: (caixasDaLinha.get(linha.id) ?? []).map((caixa) => ({ box_code: caixa.box_code, qty: caixa.qty })) })
        }
        // Sem os volumes lidos ao vivo, a bancada não sabe os números: a divisão espera por eles.
        paraDividir={paraDividir}
        onDividir={volumesDaTarefaAoVivo ? abrirDivisao : undefined}
        onFecharVolume={(volume, pesoKg) => fechar.mutate({ volume, pesoKg })}
        onOutraCaixa={(linha) =>
          setOutraCaixa({
            id: linha.id,
            nome: linha.nome || linha.codigos,
            posicao: String(linha.item.location ?? ""),
            quantidade: linha.quantidade,
            caixas: candidatasDaLinha.get(linha.id) ?? [],
            // Começa na sugestão do sistema: a pessoa só corrige.
            informadas: Object.fromEntries((caixasDaLinha.get(linha.id) ?? []).map((caixa) => [caixa.box_code, caixa.qty])),
          })
        }
        onSepararMenos={(linha) =>
          setDiferenca({ id: linha.id, nome: linha.nome || linha.codigos, posicao: String(linha.item.location ?? ""), pedido: linha.quantidade, separado: Math.max(0, linha.quantidade - 1), motivo: "", detalhe: "" })
        }
        onConcluir={() => {
          chaveDaConclusao.current = null;
          setLacre("");
        }}
      />
      <SepararMenosDialog
        diferenca={diferenca}
        registrando={Boolean(diferenca && ocupadas.get(diferenca.id) === "menos")}
        onMudar={setDiferenca}
        onFechar={() => setDiferenca(null)}
        onRegistrar={() => {
          const linha = diferenca ? lista.grupos.flatMap((grupo) => grupo.linhas).find((candidata) => candidata.id === diferenca.id) : undefined;
          if (linha && diferenca) gravar.mutate({ tipo: "menos", linha, diferenca });
        }}
      />
      <OutraCaixaDialog
        linha={outraCaixa}
        confirmando={Boolean(outraCaixa && ocupadas.get(outraCaixa.id) === "outra")}
        onMudar={setOutraCaixa}
        onFechar={() => setOutraCaixa(null)}
        onConfirmar={() => {
          const linha = outraCaixa ? lista.grupos.flatMap((grupo) => grupo.linhas).find((candidata) => candidata.id === outraCaixa.id) : undefined;
          if (linha && outraCaixa) gravar.mutate({ tipo: "outra", linha, caixas: caixasParaEnviar(outraCaixa.informadas) });
        }}
      />
      <DividirEmVolumesDialog
        divisao={divisao ? (divisaoEnviada ?? divisaoNaTela) : null}
        confirmando={Boolean(divisaoEnviada)}
        onMudar={(nova) => setDivisao({ id: nova.id, modo: nova.modo, partes: nova.partes })}
        onFechar={() => setDivisao(null)}
        onConfirmar={() => {
          const linha = divisaoNaTela ? linhasDaLista.find((candidata) => candidata.id === divisaoNaTela.id) : undefined;
          if (linha && divisaoNaTela) gravar.mutate({ tipo: "dividir", linha, divisao: divisaoNaTela });
        }}
      />
      <ConcluirSeparacaoDialog
        aberto={lacre !== null}
        numero={pedido?.orderNumber ?? ""}
        resumo={resumo}
        volumes={volumes ? volumesAoConcluir(volumes) : null}
        caixas={caixasDoDialogo}
        lacre={lacre ?? ""}
        estado={estadoDaConclusao}
        conferindo={conferindo}
        onLacre={setLacre}
        onFechar={() => {
          setLacre(null);
          setFimDaConclusao(null);
        }}
        onConfirmar={() => concluir.mutate()}
        onConferir={() => void conferirConclusao()}
      />
    </>
  );
}
