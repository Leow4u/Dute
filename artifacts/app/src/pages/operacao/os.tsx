import { AbrirFrete } from "@/features/warehouse-ops/order-freight";
import { useEffect, useRef, useState } from "react";
import { Ban, ClipboardCheck, ClipboardPen, ImagePlus, Printer, RotateCcw } from "lucide-react";
import { collection, doc } from "firebase/firestore";
import { Link, useSearch } from "wouter";

import { PosicaoDosVeiculosDaOs } from "@/components/operacao/posicao-dos-veiculos-da-os";
import { BotaoDeAcao } from "@/components/ui/botao-de-acao";
import { Button } from "@/components/ui/button";
import { ProgressoDasFotos } from "@/components/ui/progresso-das-fotos";
import { useEnvioDeFotos } from "@/lib/carregando/use-envio-de-fotos";
import { OS_AO_VIVO_LIBERADA } from "@/lib/liberacao";
import { useAppUser } from "@/lib/auth";
import {
  andamentoInicial,
  nomeDaAssinaturaDoArquivo,
  pedidosDoAndamento,
  problemaDaFoto,
  problemasDoAndamento,
  type AnexosDaConclusao,
  type FormularioDeAndamento,
} from "@/lib/operacao/andamento";
import { chamarOperacao, mensagemDoErro, novaChave } from "@/lib/operacao/api";
import { enviarAssinatura, enviarFoto, escolherFotos, type FotoEscolhida } from "@/lib/operacao/enviar-foto";
import { acoesDaRecusa, fichaDaLeitura, recusaPendente } from "@/lib/operacao/ficha-da-os";
import { clienteDaLeitura, hojeIso, nomesPorCodigo } from "@/lib/operacao/fila";
import { demandaDoHoje } from "@/lib/operacao/hoje";
import { novaTentativaDe, useDocumento, useLeitura } from "@/lib/operacao/leitura";
import { useUrlsDasFotos } from "@/lib/operacao/use-urls-das-fotos";
import { fichaDaBusca, hrefDaImpressaoDaOs, hrefDaRevisao } from "@/lib/operacao/navegacao";

import { AndamentoView } from "./andamento-view";
import { CancelarVistoriaView } from "./cancelar-vistoria-view";
import { ReabrirView } from "./reabrir-view";
import { OsView, type EstadoDaFicha } from "./os-view";

/**
 * Operação › OS (partes 3.7d, 3.7e e 3.9c): a OS da URL (?numero=), a
 * demanda, o cliente e as fotos sobre OsView, e o painel de Registrar
 * andamento, que chama as callables em ordem e depois sobe as fotos da
 * ocorrência. Na conclusão, sobem antes as fotos do final (etapa Fim) e a
 * foto da via assinada; completeServiceOrder vem por último. Na vistoria
 * aberta, agendada ou em execução, a coordenação tem Cancelar vistoria, com
 * o motivo (pergunta 58). Na conclusão do celular recusada, anexa a
 * assinatura à conclusão, conclui com estes dados ou dispensa (pergunta 66).
 */

/** A vistoria que se cancela: a mesma regra do servidor (exigirCancelavel). */
const STATUS_DA_VISTORIA_QUE_CANCELA = ["aberta", "agendada", "em_execucao"] as const;
/** Quem cancela a vistoria e resolve a conclusão recusada: os papéis das callables da coordenação. */
const PAPEIS_DA_COORDENACAO = ["owner", "admin", "interno"] as const;

/** O nome da assinatura no fim do caminho ("os/10045-01/assinatura/as_….png" dá "as_….png"). */
function arquivoDoCaminho(caminho: string): string {
  return caminho.slice(caminho.lastIndexOf("/") + 1);
}

export default function PaginaOs() {
  const numero = fichaDaBusca(useSearch()) ?? "";
  const os = useDocumento(
    numero ? `service_orders/${numero}` : null,
    (db) => doc(db, "service_orders", numero),
    (id, dados) => fichaDaLeitura(id, dados, OS_AO_VIVO_LIBERADA),
  );
  const demandaNumero = os.item?.demanda ?? null;
  const demanda = useDocumento(demandaNumero ? `demands/${demandaNumero}` : null, (db) => doc(db, "demands", demandaNumero ?? "-"), demandaDoHoje);
  const clientes = useLeitura("customers", (db) => collection(db, "customers"), clienteDaLeitura);
  // As fotos e a assinatura da conclusão (as regras liberam a leitura a quem coordena).
  const urls = useUrlsDasFotos([
    ...(os.item?.fotos ?? []).map((foto) => foto.caminho),
    ...(os.item?.conclusao?.assinatura ? [os.item.conclusao.assinatura] : []),
    ...(os.item?.recusaDoCampo ? [os.item.recusaDoCampo.assinatura] : []),
  ]);

  const estado: EstadoDaFicha = !numero || os.item === null ? "nao_encontrada" : os.erro ? "erro" : os.item === undefined ? "carregando" : "pronto";
  const ficha = os.item ?? null;

  const [form, setForm] = useState<FormularioDeAndamento | null>(null);
  const [tentou, setTentou] = useState(false);
  const [fotos, setFotos] = useState<FotoEscolhida[]>([]);
  const [fotosDoFinal, setFotosDoFinal] = useState<FotoEscolhida[]>([]);
  // A assinatura da conclusão: o arquivo escolhido, que sobe antes, ou a do celular que já está no Storage (arquivo null).
  const [assinatura, setAssinatura] = useState<{ arquivo: File | null; nome: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [erroDasFotos, setErroDasFotos] = useState<string | null>(null);
  // As fotos anexadas sobem uma por vez, compactadas e com a contagem (parte 11 do carregamento v2).
  // A que falha é dita pelo Anunciador ("1 foto não enviada"); o motivo fica na tela, sem outro
  // alerta, e sai quando o "Tentar de novo" ou a escolha nova começa.
  const [motivoDoEnvio, setMotivoDoEnvio] = useState<string | null>(null);
  const escolhidas = useRef(new Map<File, FotoEscolhida>());
  const envioDasFotos = useEnvioDeFotos<void>({
    enviarUma: (arquivo, aoProgredir, sinal) => {
      const foto = escolhidas.current.get(arquivo);
      if (!ficha || !foto) return Promise.reject(new Error("A OS não está aberta."));
      return enviarFoto(ficha.numero, foto, { chave: `foto:${foto.nome}` }, aoProgredir, sinal);
    },
    aoFalhar: (error) => setMotivoDoEnvio(mensagemDoErro(error)),
  });
  const enviandoFotos = envioDasFotos.enviando;
  useEffect(() => {
    if (enviandoFotos) setMotivoDoEnvio(null);
  }, [enviandoFotos]);
  const chave = useRef<string>("");
  // O instante da ocorrência e da inclusão, o mesmo em cada nova tentativa do
  // painel: a chamada que já gravou se repete igual (a chave devolve o mesmo
  // resultado), em vez de voltar recusada como outro conteúdo.
  const instanteDaTentativa = useRef<Date | null>(null);
  const { user } = useAppUser();
  const podeReabrir = user?.publicMetadata.role === "owner" || user?.publicMetadata.role === "admin";
  const [reabrir, setReabrir] = useState<{ motivo: string; tentou: boolean; chave: string } | null>(null);
  const coordena = (PAPEIS_DA_COORDENACAO as readonly string[]).includes(user?.publicMetadata.role ?? "");
  const podeCancelar =
    coordena &&
    ficha?.tipo === "vistoria" &&
    (STATUS_DA_VISTORIA_QUE_CANCELA as readonly string[]).includes(ficha.status);
  const [cancelar, setCancelar] = useState<{ motivo: string; tentou: boolean; chave: string } | null>(null);

  async function confirmarCancelamento() {
    if (!ficha || !cancelar) return;
    if (cancelar.motivo.trim().length < 3) return setCancelar({ ...cancelar, tentou: true });
    setOcupado(true);
    setErro(null);
    try {
      await chamarOperacao("saveServiceOrder", {
        action: "cancel",
        idempotency_key: cancelar.chave,
        numero: ficha.numero,
        expected_edicao: ficha.edicao,
        motivo: cancelar.motivo.trim(),
      });
      setCancelar(null);
    } catch (error) {
      setErro(mensagemDoErro(error));
    } finally {
      setOcupado(false);
    }
  }

  async function confirmarReabertura() {
    if (!ficha || !reabrir) return;
    if (reabrir.motivo.trim().length < 3) return setReabrir({ ...reabrir, tentou: true });
    setOcupado(true);
    setErro(null);
    try {
      await chamarOperacao("reopenServiceOrder", { idempotency_key: reabrir.chave, numero: ficha.numero, motivo: reabrir.motivo.trim() });
      setReabrir(null);
    } catch (error) {
      setErro(mensagemDoErro(error));
    } finally {
      setOcupado(false);
    }
  }

  const recusa = ficha && coordena ? recusaPendente(ficha) : null;
  const [erroDaRecusa, setErroDaRecusa] = useState<string | null>(null);
  const [resolvendo, setResolvendo] = useState<"anexar" | "dispensar" | null>(null);

  async function resolver(acao: "anexar" | "dispensar") {
    if (!ficha || !recusa) return;
    setOcupado(true);
    setResolvendo(acao);
    setErroDaRecusa(null);
    try {
      // A chave é da recusa: repetir depois de perder a resposta devolve o mesmo resultado.
      await chamarOperacao("resolveFieldCompletion", { idempotency_key: `recusa:${acao}:${recusa.recusadaEm}`, numero: ficha.numero, acao, recusada_em: recusa.recusadaEm });
    } catch (error) {
      setErroDaRecusa(mensagemDoErro(error));
    } finally {
      setOcupado(false);
      setResolvendo(null);
    }
  }

  /**
   * Concluir com estes dados: a conclusão do escritório já com a hora, quem
   * concluiu (se ainda está na equipe), quem recebeu e a assinatura do celular.
   */
  function concluirComDados() {
    if (!ficha || !recusa) return;
    abrir();
    const doCelular = andamentoInicial(ficha, new Date(recusa.instante));
    const informadoPor = ficha.equipe.find((pessoa) => pessoa.id === recusa.informadoPor)?.id ?? doCelular.informadoPor;
    setForm({ ...doCelular, tipo: "conclusao", informadoPor, aceite: "assinatura", nome: recusa.nome, cargo: recusa.cargo ?? "" });
    setAssinatura({ arquivo: null, nome: arquivoDoCaminho(recusa.assinatura) });
  }

  function abrir() {
    if (!ficha) return;
    chave.current = novaChave();
    instanteDaTentativa.current = null;
    setForm(andamentoInicial(ficha, new Date()));
    setTentou(false);
    setFotos([]);
    setFotosDoFinal([]);
    setAssinatura(null);
    setErro(null);
  }

  function fechar() {
    setForm(null);
    setFotos([]);
    setFotosDoFinal([]);
    setAssinatura(null);
    setErro(null);
  }

  const anexos: AnexosDaConclusao = { fotosDoFinal: fotosDoFinal.length, assinatura: assinatura?.nome ?? null };

  async function registrar() {
    if (!ficha || !form) return;
    setTentou(true);
    const agora = new Date();
    if (problemasDoAndamento(form, ficha, agora, anexos).length) return;
    instanteDaTentativa.current ??= agora;
    const instante = instanteDaTentativa.current;
    setOcupado(true);
    setErro(null);
    try {
      if (form.tipo === "conclusao") {
        // A conclusão confere as fotos do final e a assinatura: elas sobem antes.
        for (const foto of fotosDoFinal) await enviarFoto(ficha.numero, foto, { chave: `${chave.current}:fim:${foto.nome}`, etapa: "fim" });
        if (form.aceite === "assinatura" && assinatura?.arquivo) await enviarAssinatura(ficha.numero, { arquivo: assinatura.arquivo, nome: assinatura.nome, contentType: assinatura.arquivo.type });
      }
      let ocorrencia: string | null = null;
      for (const pedido of pedidosDoAndamento(form, ficha, chave.current, instante, assinatura?.nome ?? null)) {
        const resultado = await chamarOperacao<{ ocorrencia?: string }>(pedido.callable, pedido.dados);
        ocorrencia = resultado.ocorrencia ?? ocorrencia;
      }
      for (const foto of fotos) {
        await enviarFoto(ficha.numero, foto, { chave: `${chave.current}:foto:${foto.nome}`, ocorrencia });
      }
      fechar();
    } catch (error) {
      setErro(mensagemDoErro(error));
    } finally {
      setOcupado(false);
    }
  }

  function anexar(arquivos: File[]) {
    if (!ficha || !arquivos.length || enviandoFotos) return;
    const escolha = escolherFotos(arquivos, ficha.janela?.data ?? null);
    setErroDasFotos(escolha.problema);
    if (escolha.problema) return;
    for (const foto of escolha.fotos) escolhidas.current.set(foto.arquivo, foto);
    envioDasFotos.enviar(escolha.fotos.map((foto) => foto.arquivo));
  }

  const recebeAndamento = ficha?.status === "agendada" || ficha?.status === "em_execucao";
  return (
    <OsView
      estado={estado}
      origemDoPedido={ficha && demanda.item?.pedidoWms && demanda.item.customerCode === ficha.customerCode ? (
        <div className="flex flex-wrap items-center gap-2 text-sm"><span>Pedido de origem {demanda.item.pedidoWms.numero}</span>
          <AbrirFrete orderId={demanda.item.pedidoWms.id} customer={ficha.customerCode} />
        </div>
      ) : undefined}
      leitura={novaTentativaDe([os])}
      linhaDoTempo={OS_AO_VIVO_LIBERADA}
      rastreamento={
        OS_AO_VIVO_LIBERADA && coordena && ficha?.status === "em_execucao" ? (
          <PosicaoDosVeiculosDaOs key={`${user?.uid}:${ficha.numero}`} numero={ficha.numero} veiculos={ficha.veiculos} />
        ) : null
      }
      numero={numero}
      ficha={ficha}
      cabecalho={{
        cliente: ficha ? nomesPorCodigo(clientes.itens ?? [])[ficha.customerCode] || ficha.customerCode : "",
        titulo: demanda.item?.titulo ?? null,
        tipo: demanda.item?.tipo ?? null,
      }}
      hoje={hojeIso()}
      urls={urls}
      acoes={
        ficha && ficha.status !== "cancelada" ? (
          <>
            <Button asChild variant="outline">
              <Link href={hrefDaImpressaoDaOs(ficha.numero)}>
                <Printer aria-hidden="true" className="size-4" />
                Imprimir
              </Link>
            </Button>
            {recebeAndamento && !form && !cancelar ? (
              <Button type="button" onClick={abrir}>
                <ClipboardPen aria-hidden="true" className="size-4" />
                Registrar andamento
              </Button>
            ) : null}
            {podeCancelar && !form && !cancelar ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setErro(null);
                  setCancelar({ motivo: "", tentou: false, chave: novaChave() });
                }}
              >
                <Ban aria-hidden="true" className="size-4" />
                Cancelar vistoria
              </Button>
            ) : null}
            {ficha.status === "em_revisao" ? (
              <Button asChild>
                <Link href={hrefDaRevisao(ficha.numero)}>
                  <ClipboardCheck aria-hidden="true" className="size-4" />
                  Revisar
                </Link>
              </Button>
            ) : null}
            {ficha.status === "revisada" && ficha.tipo !== "vistoria" && podeReabrir && !reabrir ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setErro(null);
                  setReabrir({ motivo: "", tentou: false, chave: novaChave() });
                }}
              >
                <RotateCcw aria-hidden="true" className="size-4" />
                Reabrir
              </Button>
            ) : null}
          </>
        ) : null
      }
      painel={
        ficha && cancelar ? (
          <CancelarVistoriaView
            motivo={cancelar.motivo}
            onMotivo={(motivo) => setCancelar({ ...cancelar, motivo })}
            problema={cancelar.tentou && cancelar.motivo.trim().length < 3 ? "Informe o motivo do cancelamento." : null}
            erro={erro}
            ocupado={ocupado}
            onVoltar={() => setCancelar(null)}
            onCancelar={() => void confirmarCancelamento()}
          />
        ) : ficha && reabrir ? (
          <ReabrirView
            motivo={reabrir.motivo}
            onMotivo={(motivo) => setReabrir({ ...reabrir, motivo })}
            problema={reabrir.tentou && reabrir.motivo.trim().length < 3 ? "Informe o motivo da reabertura." : null}
            erro={erro}
            ocupado={ocupado}
            onCancelar={() => setReabrir(null)}
            onReabrir={() => void confirmarReabertura()}
          />
        ) : ficha && form ? (
          <AndamentoView
            ficha={ficha}
            form={form}
            onForm={setForm}
            problemas={tentou ? problemasDoAndamento(form, ficha, new Date(), anexos) : []}
            erro={erro}
            ocupado={ocupado}
            fotos={fotos.map((foto) => foto.arquivo.name)}
            onFotos={(arquivos) => {
              const escolha = escolherFotos(arquivos, ficha.janela?.data ?? null);
              setErro(escolha.problema);
              setFotos([...fotos, ...escolha.fotos]);
            }}
            onTirarFoto={(indice) => setFotos(fotos.filter((_, atual) => atual !== indice))}
            anexos={{
              fotosDoFinal: fotosDoFinal.map((foto) => foto.arquivo.name),
              assinatura: assinatura ? (assinatura.arquivo?.name ?? "Assinatura do celular") : null,
              onFotosDoFinal: (arquivos) => {
                const escolha = escolherFotos(arquivos, ficha.janela?.data ?? null);
                setErro(escolha.problema);
                setFotosDoFinal([...fotosDoFinal, ...escolha.fotos]);
              },
              onTirarFotoDoFinal: (indice) => setFotosDoFinal(fotosDoFinal.filter((_, atual) => atual !== indice)),
              onAssinatura: (arquivo) => {
                if (!arquivo) return setAssinatura(null);
                const problema = problemaDaFoto(arquivo);
                const nome = nomeDaAssinaturaDoArquivo(arquivo.type);
                setErro(problema ? `${arquivo.name}: ${problema}` : null);
                setAssinatura(problema || !nome ? null : { arquivo, nome });
              },
            }}
            onCancelar={fechar}
            onRegistrar={() => void registrar()}
          />
        ) : null
      }
      acoesDaRecusa={
        ficha && recusa ? (
          <>
            {acoesDaRecusa(ficha).includes("anexar") ? (
              <BotaoDeAcao
                estado={resolvendo === "anexar" ? "andamento" : "repouso"}
                bloqueado={ocupado && resolvendo !== "anexar"}
                rotulo="Anexar à conclusão"
                andamento="Anexando à conclusão…"
                onClick={() => void resolver("anexar")}
              />
            ) : null}
            {acoesDaRecusa(ficha).includes("concluir") && !form ? (
              <Button feedbackDeAcao type="button" onClick={concluirComDados} disabled={ocupado}>
                Concluir com estes dados
              </Button>
            ) : null}
            <BotaoDeAcao
              variant="ghost"
              estado={resolvendo === "dispensar" ? "andamento" : "repouso"}
              bloqueado={ocupado && resolvendo !== "dispensar"}
              rotulo="Dispensar"
              andamento="Dispensando…"
              onClick={() => void resolver("dispensar")}
            />
            {erroDaRecusa ? (
              <span role="alert" className="text-sm text-destructive">
                {erroDaRecusa}
              </span>
            ) : null}
          </>
        ) : null
      }
      anexarFotos={
        recebeAndamento ? (
          <span className="flex items-center gap-3">
            {erroDasFotos ? (
              <span role="alert" className="text-sm text-destructive">
                {erroDasFotos}
              </span>
            ) : motivoDoEnvio ? (
              <span className="text-sm text-destructive">{motivoDoEnvio}</span>
            ) : null}
            <label
              aria-disabled={enviandoFotos}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-card px-3 text-sm font-semibold text-foreground hover:bg-muted focus-within:outline-hidden focus-within:ring-2 focus-within:ring-foco aria-disabled:pointer-events-none aria-disabled:opacity-50"
            >
              <ImagePlus aria-hidden="true" className="size-4" />
              Anexar
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                className="sr-only"
                // Ocupado não é desabilitado: com disabled, o foco que estava aqui caía no corpo.
                aria-disabled={enviandoFotos || undefined}
                onClick={(event) => {
                  if (enviandoFotos) event.preventDefault();
                }}
                onChange={(event) => {
                  anexar(Array.from(event.target.files ?? []));
                  event.target.value = "";
                }}
              />
            </label>
          </span>
        ) : null
      }
      envioDasFotos={<ProgressoDasFotos fotos={envioDasFotos} />}
    />
  );
}
