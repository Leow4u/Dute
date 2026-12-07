import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { collection } from "firebase/firestore";
import { useLocation, useSearch } from "wouter";

import { useToast } from "@/hooks/use-toast";
import { chamarComercial, novaChave } from "@/lib/comercial/api";
import { acoesDepoisDoEnvio, pedidoDeExecucaoDireta } from "@/lib/comercial/depois-do-envio";
import {
  cadastroDoDocumento,
  contatoDoDocumento,
  contratoDoDocumento,
  hojeLocal,
  localDoDocumento,
  payloadNovoProspect,
} from "@/lib/comercial/clientes";
import {
  assinaturaDoEnvio,
  chaveDaIntencao,
  enviarEAbrirDocumento,
  envioDaFicha,
  type AcaoDeEnvio,
  type ResultadoDoEnvio,
  type TentativaDeChamada,
} from "@/lib/comercial/envio";
import { leituraPendente } from "@/lib/carregando/leitura-pendente";
import { novaTentativaDe, useLeitura, useNomes } from "@/lib/comercial/leitura";
import { classificarErro, payloadCriar } from "@/lib/comercial/montar";
import {
  contarSegmentos,
  hrefDoOrcamento,
  itemDaFila,
  itensVisiveisDaFila,
  orcamentoDaFicha,
  segmentoInicial,
  SEGMENTOS_DA_FILA,
  type ItemDaFila,
  type OrdemDaFila,
  type SegmentoDaFila,
} from "@/lib/comercial/orcamentos";
import { ROTA_ORCAMENTOS } from "@/lib/comercial/navegacao";
import { useTelaLarga } from "@/lib/comercial/tela";
import { useAppUser } from "@/lib/auth";

import { useDepoisDoEnvio } from "./depois-do-envio";
import { NovoOrcamentoDialog, type NovoOrcamento } from "./novo-orcamento-dialog";
import { FilaView, type ContextoDaFila } from "./orcamentos-view";

/**
 * Comercial › Orçamentos (docs/mockups/ComFila.dc.html; parte 11 de
 * docs/plataforma/fase-6-comercial.md). Lê pelo Firestore, como as regras
 * permitem a owner, admin e comercial (`demands`, `quotes`, `customers`,
 * `customer_contacts`, `customer_locations` e `contracts`), e cria o
 * orçamento só pela callable saveQuote (functions/comercial), com a chave de
 * idempotência em `request_id`. Na ficha, "Enviar ao cliente" grava por
 * advanceQuote, com a situação e a edição que a fila mostrou (e a mesma
 * chave se a pessoa clica de novo no mesmo envio), e só então abre o
 * documento para o PDF.
 */

type Documento = { id: string; data: Record<string, unknown> };

const comoDocumento = (id: string, data: Record<string, unknown>): Documento => ({ id, data });

/** O relógio da fila: o tempo na etapa anda sem recarregar. */
function useAgora(intervaloMs = 60_000): Date {
  const [agora, setAgora] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setAgora(new Date()), intervaloMs);
    return () => window.clearInterval(id);
  }, [intervaloMs]);
  return agora;
}

type Dialogo = { chave: string; prospectChave: string; modo: "orcamento" | "execucao" };

export default function ComercialOrcamentosPage() {
  const { toast } = useToast();
  const { user } = useAppUser();
  const [, navegar] = useLocation();
  const parametros = new URLSearchParams(useSearch());
  const fichaNaUrl = parametros.get("ficha");
  const etapaNaUrl = SEGMENTOS_DA_FILA.find((etapa) => etapa === parametros.get("etapa"));
  const telaLarga = useTelaLarga();
  const role = user?.publicMetadata.role ?? null;
  const agora = useAgora();
  const [segmento, setSegmento] = useState<SegmentoDaFila | null>(null);
  const [busca, setBusca] = useState("");
  const [ordem, setOrdem] = useState<OrdemDaFila>("tempo");
  /** O orçamento que está na ficha: não troca sozinho quando a fila muda (orcamentoDaFicha). */
  const [naFicha, setNaFicha] = useState<string | null>(null);
  const retornoDaFila = useRef<{ main: HTMLElement; idDaLinha: string; topo: number } | null>(null);
  const [dialogo, setDialogo] = useState<Dialogo | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erroDoEnvio, setErroDoEnvio] = useState<{ numero: string; mensagem: string } | null>(null);
  /** A chave do envio: clicar de novo no mesmo envio (a resposta se perdeu) leva a mesma request_id. */
  const tentativaDoEnvio = useRef<TentativaDeChamada | null>(null);

  const demandas = useLeitura("demands", (db) => collection(db, "demands"), comoDocumento);
  const orcamentos = useLeitura("quotes", (db) => collection(db, "quotes"), comoDocumento);
  const cadastros = useLeitura("customers", (db) => collection(db, "customers"), cadastroDoDocumento);
  const contatos = useLeitura("contatos:todos", (db) => collection(db, "customer_contacts"), contatoDoDocumento);
  const locais = useLeitura("locais:todos", (db) => collection(db, "customer_locations"), localDoDocumento);
  const contratos = useLeitura("contracts", (db) => collection(db, "contracts"), contratoDoDocumento);

  const estado = demandas.erro || orcamentos.erro ? "erro" : demandas.itens === null || orcamentos.itens === null ? "carregando" : "pronto";

  const itens = useMemo<ItemDaFila[]>(() => {
    if (!demandas.itens || !orcamentos.itens) return [];
    const porNumero = new Map(orcamentos.itens.map((quote) => [quote.id, quote.data]));
    return demandas.itens
      .map((demanda) => itemDaFila(demanda.id, demanda.data, porNumero.get(demanda.id) ?? null))
      .filter((item): item is ItemDaFila => item !== null);
  }, [demandas.itens, orcamentos.itens]);

  // A fila abre no segmento do papel, uma vez, quando os orçamentos chegam.
  useEffect(() => {
    if (segmento === null && estado === "pronto") setSegmento(segmentoInicial(role, contarSegmentos(itens)));
  }, [segmento, estado, role, itens]);
  const segmentoAtual: SegmentoDaFila = etapaNaUrl ?? segmento ?? "todas";

  const visiveis = useMemo(
    () => itensVisiveisDaFila(itens, segmentoAtual, busca, ordem),
    [itens, segmentoAtual, busca, ordem],
  );
  const selecionado = fichaNaUrl
    ? itens.find((item) => item.numero === fichaNaUrl) ?? null
    : orcamentoDaFicha(itens, visiveis, null, telaLarga ? naFicha : null, telaLarga);
  const fichaVisivelNoCelular = !telaLarga && Boolean(fichaNaUrl) && estado === "pronto" && selecionado !== null;

  useLayoutEffect(() => {
    const retorno = retornoDaFila.current;
    if (!retorno) {
      if (fichaVisivelNoCelular) {
        const voltar = document.querySelector<HTMLElement>("[data-voltar-fila]");
        const main = voltar?.closest("main");
        if (main) main.scrollTop = 0;
        voltar?.focus({ preventScroll: true });
      }
      return;
    }
    if (telaLarga) {
      retornoDaFila.current = null;
      return;
    }
    const { main, idDaLinha, topo } = retorno;
    if (fichaVisivelNoCelular) {
      main.scrollTop = 0;
      main.querySelector<HTMLElement>("[data-voltar-fila]")?.focus({ preventScroll: true });
      return;
    }
    const linha = document.getElementById(idDaLinha);
    main.scrollTop = linha ? topo : 0;
    const alvo = linha ?? main.querySelector<HTMLElement>("[data-busca-fila]");
    alvo?.focus({ preventScroll: true });
    retornoDaFila.current = null;
  }, [fichaVisivelNoCelular, telaLarga]);
  // Guarda o que a ficha mostra, depois que a fila abriu no segmento do papel.
  const numeroNaFicha = segmento === null ? null : (selecionado?.numero ?? null);
  useEffect(() => {
    if (numeroNaFicha !== naFicha) setNaFicha(numeroNaFicha);
  }, [numeroNaFicha, naFicha]);

  const nomeDe = useNomes(
    selecionado
      ? [selecionado.autorUid, selecionado.aprovacao?.porUid, selecionado.devolucao?.porUid, ...selecionado.marcos.map((marco) => marco.porUid)]
      : [],
  );

  const depois = useDepoisDoEnvio({ contatos: contatos.itens ?? [], leituraDosContatos: leituraPendente(contatos), contratos: contratos.itens ?? [] });
  // O aviso da recusa vale para o orçamento em que aconteceu: ao trocar de ficha, sai.
  const numeroSelecionado = selecionado?.numero ?? null;
  useEffect(() => {
    depois.limparAviso();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [numeroSelecionado]);
  const acoesDaEtapa = selecionado
    ? acoesDepoisDoEnvio(selecionado, { role, uid: user?.uid })
    : { principal: null, secundarias: [] };

  const contexto = useMemo<ContextoDaFila>(
    () => ({
      prospects: new Set((cadastros.itens ?? []).filter((cadastro) => cadastro.estagio === "prospect").map((cadastro) => cadastro.code)),
      contatos: new Map((contatos.itens ?? []).map((contato) => [contato.id, { nome: contato.nome, empresa: contato.empresa }])),
      locais: new Map((locais.itens ?? []).map((local) => [local.id, local.nome])),
      contratos: new Map((contratos.itens ?? []).map((contrato) => [contrato.id, contrato])),
      nomeDe,
    }),
    [cadastros.itens, contatos.itens, locais.itens, contratos.itens, nomeDe],
  );

  const abrirNovo = (modo: Dialogo["modo"]) => {
    setErro(null);
    setDialogo({ chave: novaChave(), prospectChave: novaChave(), modo });
  };

  function navegarNaFila(ficha: string | null, etapa?: SegmentoDaFila, substituir = false) {
    const proxima = new URLSearchParams(parametros);
    if (ficha) proxima.set("ficha", ficha);
    else proxima.delete("ficha");
    if (etapa) proxima.set("etapa", etapa);
    const consulta = proxima.toString();
    navegar(consulta ? `${ROTA_ORCAMENTOS}?${consulta}` : ROTA_ORCAMENTOS, { replace: substituir });
  }

  function selecionarOrcamento(numero: string) {
    if (!telaLarga) {
      // O shell rola o main. Capture a posição antes de a ficha esconder a lista.
      const linha = document.getElementById(`orcamentos-linha-${encodeURIComponent(numero)}`);
      if (linha) {
        const main = linha.closest("main") ?? document.documentElement;
        retornoDaFila.current = { main, idDaLinha: linha.id, topo: main.scrollTop };
      }
    }
    navegarNaFila(numero);
  }

  async function criar(novo: NovoOrcamento) {
    if (!dialogo) return;
    setOcupado(true);
    setErro(null);
    try {
      let resultado: { numero: string; rotulo: string };
      let sucesso: string | null = null;
      if (dialogo.modo === "execucao") {
        // A demanda direta (executada antes do orçamento): create_execution, com a chave do diálogo.
        const pedido = pedidoDeExecucaoDireta({ ...novo, de: novo.de ?? "", ate: novo.ate ?? "" }, dialogo.chave);
        resultado = await chamarComercial<{ numero: string; rotulo: string }>(pedido.callable, pedido.payload);
        sucesso = pedido.sucesso;
      } else {
        resultado = await chamarComercial<{ numero: string; rotulo: string }>("saveQuote", payloadCriar(novo, dialogo.chave));
      }
      setDialogo(null);
      toast({ title: sucesso ?? `Orçamento ${resultado.rotulo ?? resultado.numero} criado` });
      navegar(hrefDoOrcamento(resultado.numero));
    } catch (error) {
      setErro(error instanceof Error ? error.message : "Não foi possível criar o orçamento.");
    } finally {
      setOcupado(false);
    }
  }

  async function enviar(item: ItemDaFila, acao: AcaoDeEnvio) {
    // A situação e a edição que a fila mostra: o servidor recusa se o orçamento mudou.
    const orcamento = { numero: item.numero, status: item.status, edicao: item.edicao };
    tentativaDoEnvio.current = chaveDaIntencao(tentativaDoEnvio.current, assinaturaDoEnvio(acao, orcamento), novaChave);
    setEnviando(true);
    setErroDoEnvio(null);
    try {
      await enviarEAbrirDocumento({
        acao,
        orcamento,
        chave: tentativaDoEnvio.current.chave,
        chamar: (payload) => chamarComercial<ResultadoDoEnvio>("advanceQuote", payload),
        abrir: navegar,
      });
      tentativaDoEnvio.current = null;
      toast({ title: acao === "send" ? "Orçamento enviado" : "Aprovado e enviado" });
    } catch (error) {
      // A fila é ao vivo: depois de uma recusa de concorrência, ela já mostra o orçamento como está.
      setErroDoEnvio({ numero: item.numero, mensagem: classificarErro(error).mensagem });
    } finally {
      setEnviando(false);
    }
  }

  async function criarProspect(prospect: { nome: string; cnpj: string }): Promise<string | null> {
    if (!dialogo) return null;
    setOcupado(true);
    setErro(null);
    try {
      const resultado = await chamarComercial<{ customer_code: string }>(
        "saveCommercialCustomer",
        payloadNovoProspect({ nome: prospect.nome, codigo: "", cnpj: prospect.cnpj, cidade: "", uf: "" }, dialogo.prospectChave),
      );
      // Outro prospect no mesmo diálogo é outra intenção: chave nova.
      setDialogo((atual) => (atual ? { ...atual, prospectChave: novaChave() } : atual));
      toast({ title: "Prospect criado" });
      return resultado.customer_code;
    } catch (error) {
      setErro(error instanceof Error ? error.message : "Não foi possível criar o prospect.");
      return null;
    } finally {
      setOcupado(false);
    }
  }

  return (
    <>
      <FilaView
        estado={estado}
        leitura={novaTentativaDe([demandas, orcamentos])}
        itens={itens}
        visiveis={visiveis}
        ordem={ordem}
        onOrdem={setOrdem}
        agora={agora}
        segmento={segmentoAtual}
        onSegmento={(proximo) => {
          setNaFicha(null);
          navegarNaFila(null, proximo);
        }}
        busca={busca}
        onBusca={(valor) => {
          setBusca(valor);
          setNaFicha(null);
          if (fichaNaUrl) navegarNaFila(null, undefined, true);
        }}
        selecionado={selecionado}
        onSelecionar={selecionarOrcamento}
        fichaAberta={fichaVisivelNoCelular}
        onVoltar={() => navegarNaFila(null, undefined, true)}
        contexto={contexto}
        onNovo={() => abrirNovo("orcamento")}
        onOrcarExecucao={() => abrirNovo("execucao")}
        onAbrir={(numero) => {
          // Sem orçamento ainda (a direta da Operação), não há montagem para abrir: a ficha oferece Orçar execução.
          if (!itens.find((item) => item.numero === numero)?.semOrcamento) navegar(hrefDoOrcamento(numero));
        }}
        envio={{
          acao: selecionado ? envioDaFicha(selecionado, role) : null,
          ocupado: enviando,
          erro: erroDoEnvio && erroDoEnvio.numero === selecionado?.numero ? erroDoEnvio.mensagem : null,
          onEnviar: (item, acao) => void enviar(item, acao),
        }}
        depois={{
          acoes: acoesDaEtapa,
          ocupado: depois.ocupado,
          aviso: depois.aviso && depois.aviso.numero === selecionado?.numero ? depois.aviso.mensagem : null,
          onAcao: (acao) => {
            if (selecionado) depois.abrir(acao, selecionado);
          },
        }}
      />
      {depois.dialogo}
      <NovoOrcamentoDialog
        aberto={dialogo !== null}
        modo={dialogo?.modo}
        ocupado={ocupado}
        erro={erro}
        onCancelar={() => {
          if (!ocupado) setDialogo(null);
        }}
        cadastros={cadastros.itens ?? []}
        leituraDosCadastros={leituraPendente(cadastros)}
        contratos={contratos.itens ?? []}
        hoje={hojeLocal()}
        onCriar={(novo) => void criar(novo)}
        onCriarProspect={criarProspect}
      />
    </>
  );
}
