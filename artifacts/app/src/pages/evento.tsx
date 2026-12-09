import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { collection, limit, orderBy, query, where, type DocumentData } from "firebase/firestore";
import { getDownloadURL, ref } from "firebase/storage";
import { useSearch } from "wouter";

import { Button } from "@/components/ui/button";
import { Confirmacao } from "@/components/ui/confirmacao";
import { ProgressoDasFotos } from "@/components/ui/progresso-das-fotos";
import {
  EquipeDialogo,
  FecharEdicaoDialogo,
  FotosDialogo,
  OndeDialogo,
  PrecoDialogo,
  PrevistoDialogo,
  RegistroDialogo,
  SepararAteDialogo,
  type EquipeDoFormulario,
  type OndeDoFormulario,
  type OpcaoDeMomento,
} from "@/features/eventos/ficha-dialogos";
import { PAGINA_DE_DEVOLUCOES, devolucoesParaLigar, podeSemEstoque } from "@/lib/eventos/retorno";
import { ID_DO_CHEGOU_EM } from "@/features/eventos/retorno-da-edicao";
import { useToast } from "@/hooks/use-toast";
import { useActiveCustomer } from "@/lib/active-customer-context";
import { useAppUser } from "@/lib/auth";
import { leituraPendente } from "@/lib/carregando/leitura-pendente";
import { avisoDoErroDaEscrita, useTentativaDaEscrita } from "@/lib/carregando/tentativa-da-escrita";
import { desfechoDoErro } from "@/lib/carregando/use-acao-na-linha";
import { useEnvioDeFotos } from "@/lib/carregando/use-envio-de-fotos";
import { prepararFotoInterna } from "@/lib/foto-interna";
import { enviarComProgresso } from "@/lib/envio-de-fotos";
import { tipoDoArquivo } from "@/lib/eventos/anexos";
import { caminhoDoArquivoDaEdicao, nomeDoArquivo, problemaDoArquivoDaEdicao } from "@/lib/eventos/arquivos";
import {
  cronogramaComPrevisto,
  formDoPreco,
  formDoRegistro,
  historicoDaEdicao,
  linhasDaFicha,
  modoDaAcao,
  oQueFalta,
  pedidoDoRegistro,
  podeRetirarFoto,
  rotuloDaFoto,
  previstoDoFormulario,
  temFim,
  tituloDoMomento,
  type EventoLido,
  type FormDoRegistro,
  type PrevistoDoFormulario,
} from "@/lib/eventos/ficha";
import { devolucaoDaLeitura, edicaoDaLeitura, referenciaDaEdicao } from "@/lib/eventos/leitura";
import { idDaEdicaoNaBusca } from "@/lib/eventos/navegacao";
import { nomeDaProposta, precoDosCampos, problemaDaProposta, propostaDoArquivo, subirProposta, type ValorDoPreco } from "@/lib/eventos/proposta";
import type { EdicaoView, MomentoView, ReceberRetorno } from "@/lib/eventos/tipos";
import { usePrecoView } from "@/lib/eventos/use-precos";
import { useDevolucoesDisponiveis } from "@/lib/eventos/use-devolucoes-disponiveis";
import { obterStorage } from "@/lib/storage-do-app";
import { novaChave } from "@/lib/operacao/api";
import { novaTentativaDe, useDocumento, useLeitura } from "@/lib/operacao/leitura";
import { canOperateWarehouse, canSeeCatalogPrice } from "@/lib/permissions";
import { anexarDocumento, anexarFoto, fecharEdicao, fecharPreco, receberRetorno, registrarMomento, retirarFoto, salvarEdicao, salvarEquipe } from "@/lib/wms/eventos";

import { EventoView, ID_DO_ADICIONAR_FOTOS, type AcaoDaFicha, type EstadoDaFicha, type FotoNaFicha } from "./evento-view";

/**
 * Armazenagem › Eventos › a ficha da edição (docs/superpowers/specs/2026-11-26-eventos-design.md,
 * "As telas › Armazenagem"; prancha docs/mockups/EventosWmsFicha.dc.html;
 * eventos, parte 8). Lê a edição e os `events` dela ao vivo, pelas regras
 * (uma igualdade, sem índice composto). Cada diálogo grava pela callable dele
 * e fica aberto em andamento; a recusa do servidor fica no diálogo; o
 * resultado incerto do registro repete a mesma chave ("Tentar de novo"). As
 * fotos e o documento sobem pelo SDK e depois entram na edição pela callable;
 * a nova tentativa repete o mesmo arquivo e a mesma chave, e o arquivo que já
 * subiu (a regra só cria o que não existe: `storage/unauthorized`) conta como
 * subido. Nenhuma chamada manda campo vazio. O retorno ao estoque (parte 9)
 * grava pelo bloco dele, com a chave da tentativa: a recusa fica no rodapé
 * do bloco, e o resultado incerto deixa "Tentar de novo" com a mesma chave.
 */

const ID_DA_EDICAO = /^ced_[a-f0-9]{16}$/;

/**
 * O diálogo aberto. `versao` é a edição que a pessoa viu quando ele abriu:
 * vai no expected_edicao dos salvamentos com CAS, e não a leitura ao vivo,
 * que pode já trazer o que outra aba gravou (e o CAS não protegeria nada).
 */
type Aberto =
  | { tipo: "registro"; form: FormDoRegistro; escolhe: boolean; versao: number }
  | { tipo: "previsto"; momento: MomentoView; previsto: PrevistoDoFormulario; versao: number }
  | { tipo: "separar_ate"; valor: string; versao: number }
  | { tipo: "onde"; onde: OndeDoFormulario; versao: number }
  | { tipo: "equipe"; equipe: EquipeDoFormulario; versao: number }
  | { tipo: "fechar_edicao"; edition_id: string }
  | { tipo: "fechar_preco"; edition_id: string; valor: ValorDoPreco; nome: string | null }
  | { tipo: "fotos"; arquivos: File[]; momento_id: string };

/** O arquivo de cada foto e de cada documento, guardado entre as tentativas. */
type ArquivoNoEnvio = { nome: string; chave: string; momento_id: string | null; subiu: boolean };

function textoOuNulo(valor: unknown): string | null {
  return typeof valor === "string" && valor.trim() ? valor.trim() : null;
}

function eventoLido(id: string, data: DocumentData): EventoLido | null {
  const occurredAt = textoOuNulo(data.occurred_at);
  if (!occurredAt) return null;
  const ator = data.actor && typeof data.actor === "object" ? (data.actor as Record<string, unknown>) : {};
  return { id, type: String(data.type ?? ""), title: String(data.title ?? ""), occurred_at: occurredAt, actor: { name: textoOuNulo(ator.name) } };
}

/** "storage/unauthorized" na nova tentativa: o arquivo já subiu, e a regra não deixa regravar. */
function jaSubiu(erro: unknown): boolean {
  return (erro as { code?: string } | null)?.code === "storage/unauthorized";
}

/** O momento das fotos que a ficha propõe: o que está acontecendo, o último feito, ou o primeiro. */
function momentoDasFotos(edicao: EdicaoView): string {
  const emCurso = edicao.cronograma.find((momento) => momento.feito && !momento.feito.fim && (momento.previsto.ate || momento.tipo === "outro"));
  const feitos = edicao.cronograma.filter((momento) => momento.feito);
  return (emCurso ?? feitos[feitos.length - 1] ?? edicao.cronograma[0])?.id ?? "";
}

/** Os status em que a ficha desenha o bloco do retorno: o registro, no evento; o que voltou, depois. */
const STATUS_DO_RETORNO = ["no_evento", "retornado", "fechado"];

function pedidoDoPreco(alvo: Extract<Aberto, { tipo: "fechar_preco" }>) {
  const { preco } = precoDosCampos(alvo.valor);
  if (!preco) return null;
  const proposta = alvo.valor.proposta && alvo.nome ? propostaDoArquivo(alvo.valor.proposta, alvo.nome) : null;
  return { edition_id: alvo.edition_id, ...preco, ...(proposta ? { proposta } : {}) };
}

/** O texto vazio não vai: o servidor recusa o campo só opcional com null (o SDK troca o undefined por null). */
/**
 * O pedido do registro para a tentativa: sem a chave e sem a versão (a
 * correção). A versão entra só no corpo montado, para a repetição depois de
 * um resultado incerto ser o mesmo pedido, com a mesma chave.
 */
function pedidoDaTentativa(edicao: EdicaoView, form: FormDoRegistro) {
  const { idempotency_key: _chave, expected_edicao: _versao, ...corpo } = pedidoDoRegistro(edicao, form, "");
  return { tipo: "registro", corpo };
}

function semVazios<T extends Record<string, string>>(campos: T): Partial<T> {
  return Object.fromEntries(Object.entries(campos).filter(([, valor]) => valor.trim() !== "").map(([chave, valor]) => [chave, valor.trim()])) as Partial<T>;
}

export default function PaginaEvento() {
  const lido = idDaEdicaoNaBusca(useSearch());
  const id = lido && ID_DA_EDICAO.test(lido) ? lido : null;
  const { user } = useAppUser();
  const papel = user?.publicMetadata.role ?? null;
  const opera = canOperateWarehouse(papel);
  const leValores = canSeeCatalogPrice(papel);
  const { options } = useActiveCustomer();
  const { toast } = useToast();
  const tentativa = useTentativaDaEscrita();
  const tentativaDaRetirada = useTentativaDaEscrita();
  const tentativaDoRetorno = useTentativaDaEscrita();
  const queryClient = useQueryClient();

  const leituraDaEdicao = useDocumento(id ? `evento:${id}` : null, (db) => referenciaDaEdicao(db, id ?? "-"), edicaoDaLeitura);
  const leituraDoHistorico = useLeitura(
    id ? `evento-historico:${id}` : null,
    (db) => query(collection(db, "events"), where("entity_id", "==", id ?? "-")),
    eventoLido,
  );
  const edicao = leituraDaEdicao.item ?? null;
  const [buscaDevolucoes, setBuscaDevolucoes] = useState<{ edicaoId: string; limite: number } | null>(null);
  const permiteDevolucoes = edicao && edicao.id === id && edicao.status === "no_evento" && opera && podeSemEstoque(edicao);
  const codigoDasDevolucoes = permiteDevolucoes && buscaDevolucoes?.edicaoId === id ? edicao.customer_code : null;
  useEffect(() => {
    if (!permiteDevolucoes || buscaDevolucoes?.edicaoId !== id) setBuscaDevolucoes(null);
  }, [id, permiteDevolucoes, buscaDevolucoes?.edicaoId]);
  const limiteDevolucoes = buscaDevolucoes?.limite ?? PAGINA_DE_DEVOLUCOES;
  const leituraDasDevolucoes = useLeitura(
    codigoDasDevolucoes ? `evento-devolucoes:${codigoDasDevolucoes}:${id}:${limiteDevolucoes}` : null,
    (db) => query(collection(db, "returns"), where("customer_code", "==", codigoDasDevolucoes), orderBy("created_at", "desc"), limit(limiteDevolucoes + 1)),
    devolucaoDaLeitura,
  );
  const candidatas = (leituraDasDevolucoes.itens ?? []).slice(0, limiteDevolucoes);
  const disponiveis = useDevolucoesDisponiveis(codigoDasDevolucoes ? id : null, devolucoesParaLigar(candidatas, edicao?.pedido));
  const leituraDoPreco = usePrecoView(id, leValores);
  const preco = leValores ? leituraDoPreco.item : undefined;

  const [aberto, setAberto] = useState<Aberto | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [progressoDaProposta, setProgressoDaProposta] = useState<number | null>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [anexoQueFalhou, setAnexoQueFalhou] = useState<File | null>(null);
  /** A foto em confirmação: o id e o rótulo lidos no clique (a foto pode sair da leitura ao vivo com a confirmação aberta). */
  const [aRetirar, setARetirar] = useState<{ id: string; rotulo: string } | null>(null);
  /** A recusa do servidor ao retorno e o último pedido mandado (para o "Tentar de novo"). */
  const [erroDoRetorno, setErroDoRetorno] = useState<string | null>(null);
  const [ultimoRetorno, setUltimoRetorno] = useState<Omit<ReceberRetorno, "idempotency_key"> | null>(null);
  const arquivos = useRef(new Map<File, ArquivoNoEnvio>());
  const ultimaEdicao = useRef(edicao);
  ultimaEdicao.current = edicao;

  // As fotos abrem pelo endereço do Storage; a que não abriu fica sem a miniatura.
  useEffect(() => {
    if (!edicao) return undefined;
    const faltam = edicao.fotos.filter((foto) => foto.caminho && !urls[foto.caminho]);
    if (!faltam.length) return undefined;
    let vivo = true;
    void obterStorage().then((storage) => {
      if (!vivo || !storage) return;
      void Promise.all(
        faltam.map((foto) =>
          getDownloadURL(ref(storage, foto.caminho)).then(
            (url) => [foto.caminho, url] as const,
            () => null,
          ),
        ),
      ).then((pares) => {
        if (!vivo) return;
        const novos = pares.filter((par): par is readonly [string, string] => par !== null);
        if (novos.length) setUrls((atuais) => ({ ...atuais, ...Object.fromEntries(novos) }));
      });
    });
    return () => {
      vivo = false;
    };
  }, [edicao, urls]);

  const envioDasFotos = useEnvioDeFotos<void>({
    enviarUma: async (arquivo, aoProgredir, sinal) => {
      const atual = ultimaEdicao.current;
      const storage = await obterStorage();
      if (!atual || !storage) throw new Error("Firebase não configurado.");
      const guardado = arquivos.current.get(arquivo);
      if (!guardado?.momento_id) throw new Error("Escolha o momento das fotos.");
      if (!guardado.subiu) {
        const pronta = await prepararFotoInterna(arquivo);
        if (!guardado.nome) {
          const nome = nomeDoArquivo("ft", pronta.type);
          if (!nome) throw new Error("Use foto JPG, PNG ou WebP.");
          guardado.nome = nome;
        }
        const problema = problemaDoArquivoDaEdicao(pronta, "foto");
        if (problema) throw Object.assign(new Error(problema), { code: "invalid-argument" });
        await enviarComProgresso(ref(storage, caminhoDoArquivoDaEdicao("foto", atual.customer_code, atual.id, guardado.nome)), pronta, { contentType: pronta.type }, aoProgredir, sinal).catch(
          (falha: unknown) => {
            if (!jaSubiu(falha)) throw falha;
          },
        );
        guardado.subiu = true;
      }
      // A nova tentativa chama só a callable, com o mesmo arquivo e a mesma chave.
      await anexarFoto({ edition_id: atual.id, arquivo: guardado.nome, momento_id: guardado.momento_id, idempotency_key: guardado.chave });
      arquivos.current.delete(arquivo);
    },
    aoConcluir: (feitas) => {
      if (feitas.length) toast({ title: feitas.length === 1 ? "Foto anexada." : `${feitas.length} fotos anexadas.` });
    },
    aoFalhar: (falha) => toast({ title: "Foto não anexada", description: falha instanceof Error ? falha.message : undefined, variant: "destructive" }),
  });

  const anexar = useMutation({
    mutationFn: async (arquivo: File) => {
      const atual = ultimaEdicao.current;
      const storage = await obterStorage();
      if (!atual || !storage) throw new Error("Firebase não configurado.");
      const tipo = tipoDoArquivo(arquivo);
      const problema = problemaDoArquivoDaEdicao({ type: tipo, size: arquivo.size }, "documento");
      if (problema) throw Object.assign(new Error(problema), { code: "invalid-argument" });
      let guardado = arquivos.current.get(arquivo);
      if (!guardado) {
        const nome = nomeDoArquivo("dc", tipo);
        if (!nome) throw Object.assign(new Error("Use PDF, imagem ou planilha (.xlsx)."), { code: "invalid-argument" });
        guardado = { nome, chave: novaChave(), momento_id: null, subiu: false };
        arquivos.current.set(arquivo, guardado);
      }
      if (!guardado.subiu) {
        const pronto = await prepararFotoInterna(arquivo, { manterTipo: true });
        const problemaFinal = problemaDoArquivoDaEdicao({ type: tipo, size: pronto.size }, "documento");
        if (problemaFinal) throw Object.assign(new Error(problemaFinal), { code: "invalid-argument" });
        await enviarComProgresso(ref(storage, caminhoDoArquivoDaEdicao("documento", atual.customer_code, atual.id, guardado.nome)), pronto, { contentType: tipo }).catch((falha: unknown) => {
          if (!jaSubiu(falha)) throw falha;
        });
        guardado.subiu = true;
      }
      await anexarDocumento({ edition_id: atual.id, arquivo: guardado.nome, nome: arquivo.name.trim().slice(0, 120) || guardado.nome, idempotency_key: guardado.chave });
      arquivos.current.delete(arquivo);
    },
    onMutate: () => setAnexoQueFalhou(null),
    onSuccess: () => toast({ title: "Documento anexado." }),
    onError: (falha: Error, arquivo) => {
      if (desfechoDoErro(falha) !== "recusado") setAnexoQueFalhou(arquivo);
      else arquivos.current.delete(arquivo);
      toast({ ...avisoDoErroDaEscrita(falha, "Documento não anexado"), description: falha.message });
    },
  });

  const gravar = useMutation({
    mutationFn: async (alvo: Aberto) => {
      const atual = ultimaEdicao.current;
      if (!atual) throw new Error("Edição não encontrada.");
      if (alvo.tipo === "fotos") throw new Error("Nada para gravar.");
      if (alvo.tipo === "fechar_edicao") {
        const pedido = { edition_id: alvo.edition_id };
        return tentativa.enviar(pedido, () => pedido, fecharEdicao);
      }
      if (alvo.tipo === "fechar_preco") {
        const pedido = pedidoDoPreco(alvo);
        if (!pedido) throw Object.assign(new Error("Informe o preço fechado"), { code: "invalid-argument" });
        const arquivo = alvo.valor.proposta;
        if (arquivo) {
          const problema = problemaDaProposta(arquivo);
          if (problema || !alvo.nome) throw Object.assign(new Error(problema ?? "A proposta precisa ser PDF ou imagem."), { code: "invalid-argument" });
          setProgressoDaProposta(0);
          await subirProposta(arquivo, { customer_code: atual.customer_code, edition_id: alvo.edition_id }, alvo.nome, setProgressoDaProposta);
        }
        return tentativa.enviar(pedido, () => pedido, fecharPreco);
      }
      const base = { id: atual.id, expected_edicao: alvo.versao, customer_code: atual.customer_code };
      switch (alvo.tipo) {
        case "registro": {
          const vista = { ...atual, edicao: alvo.versao };
          return tentativa.enviar(
            pedidoDaTentativa(atual, alvo.form),
            () => {
              const { idempotency_key: _chave, ...corpo } = pedidoDoRegistro(vista, alvo.form, "");
              return corpo;
            },
            (comChave) => registrarMomento(comChave),
          );
        }
        case "previsto":
          return salvarEdicao({ ...base, patch: { cronograma: cronogramaComPrevisto(atual, alvo.momento.id, alvo.previsto) } });
        case "separar_ate":
          return salvarEdicao({ ...base, patch: { separar_ate: alvo.valor.trim() || null } });
        case "onde": {
          const { contato, telefone, ...lugar } = semVazios(alvo.onde);
          return salvarEdicao({ ...base, patch: { onde: { ...lugar, contato: { ...(contato ? { nome: contato } : {}), ...(telefone ? { telefone } : {}) } } } });
        }
        case "equipe": {
          const texto = (valor: string) => valor.trim() || null;
          return salvarEquipe({
            edition_id: atual.id,
            expected_edicao: alvo.versao,
            equipe: { estoquistas: texto(alvo.equipe.estoquistas), do_cliente: texto(alvo.equipe.do_cliente), veiculo: texto(alvo.equipe.veiculo), contato_no_local: texto(alvo.equipe.contato_no_local) },
            observacoes_dutelog: alvo.equipe.observacoes_dutelog.trim(),
          });
        }
        default:
          throw new Error("Nada para gravar.");
      }
    },
    onMutate: () => setErro(null),
    onSettled: () => setProgressoDaProposta(null),
    onSuccess: (_resultado, alvo) => {
      setAberto(null);
      if (alvo.tipo === "fechar_preco" || alvo.tipo === "fechar_edicao") {
        toast({ title: alvo.tipo === "fechar_preco" ? "Preço fechado" : "Edição fechada" });
        void queryClient.invalidateQueries({ queryKey: ["eventos"] });
      } else {
        toast({ title: "Salvo." });
      }
    },
    onError: (falha: Error) => {
      // A recusa fica no diálogo, com a frase do servidor (a entrega no local sem hora, a versão que mudou).
      if (desfechoDoErro(falha) === "recusado") {
        setErro(falha.message);
        return;
      }
      toast({ ...avisoDoErroDaEscrita(falha, "Não salvo"), description: falha.message });
    },
  });

  const retirar = useMutation({
    mutationFn: async (foto: { id: string }) => {
      const atual = ultimaEdicao.current;
      if (!atual) throw new Error("Edição não encontrada.");
      const pedido = { tipo: "retirar_foto", edition_id: atual.id, foto_id: foto.id };
      return tentativaDaRetirada.enviar(pedido, () => ({ edition_id: atual.id, foto_id: foto.id }), (corpo) => retirarFoto(corpo));
    },
    onSuccess: () => {
      setARetirar(null);
      toast({ title: "Foto retirada" });
    },
    onError: (falha: Error) => toast({ ...avisoDoErroDaEscrita(falha, "Foto não retirada"), description: falha.message }),
  });

  const retornar = useMutation({
    mutationFn: (entrada: Omit<ReceberRetorno, "idempotency_key">) => tentativaDoRetorno.enviar(entrada, () => entrada, (corpo) => receberRetorno(corpo)),
    onMutate: (entrada) => {
      setErroDoRetorno(null);
      setUltimoRetorno(entrada);
    },
    onSuccess: () => {
      // A edição ao vivo já chega retornada; a agenda e o Início releem.
      toast({ title: "Retorno registrado" });
      void queryClient.invalidateQueries({ queryKey: ["eventos"] });
    },
    onError: (falha: Error) => {
      if (desfechoDoErro(falha) === "recusado") {
        setErroDoRetorno(falha.message);
        return;
      }
      toast({ ...avisoDoErroDaEscrita(falha, "Retorno não registrado"), description: falha.message });
    },
  });

  const cliente = useMemo(() => (edicao ? options.find((opcao) => opcao.code === edicao.customer_code)?.name ?? "" : ""), [edicao, options]);

  const fotos: FotoNaFicha[] = useMemo(() => {
    if (!edicao) return [];
    const nomes = new Map(edicao.cronograma.map((momento) => [momento.id, tituloDoMomento(momento)]));
    // As mais recentes primeiro, como a prancha: pela hora do registro e, na mesma hora, a gravada por último.
    const recentes = edicao.fotos
      .map((foto, indice) => ({ foto, indice }))
      .sort((a, b) => (b.foto.registrado_em ?? "").localeCompare(a.foto.registrado_em ?? "") || b.indice - a.indice)
      .map(({ foto }) => foto);
    return recentes.map((foto) => ({ id: foto.id, momento: (foto.momento_id && nomes.get(foto.momento_id)) || "Foto", url: urls[foto.caminho] ?? null }));
  }, [edicao, urls]);

  const estado: EstadoDaFicha = !id
    ? { fase: "nao_encontrada" }
    : leituraDaEdicao.item === undefined
      ? leituraDaEdicao.erro
        ? { fase: "falha" }
        : { fase: "carregando" }
      : !edicao
        ? { fase: "nao_encontrada" }
        : {
            fase: "pronta",
            edicao,
            cliente,
            historico: historicoDaEdicao(leituraDoHistorico.itens ?? [], leValores),
            // Até a primeira leitura, a espera ou a falha; com a lista já lida, a falha fica na faixa ao vivo do topo.
            historicoPendente: leituraDoHistorico.itens === null ? leituraPendente(leituraDoHistorico) : undefined,
            fotos,
          };

  const momentosParaRegistrar = (atual: EdicaoView): OpcaoDeMomento[] =>
    linhasDaFicha(atual, papel)
      .filter((linha) => linha.momento_id && (linha.acao === "registrar" || linha.acao === "registrar_fim"))
      .map((linha) => ({ id: linha.momento_id!, titulo: linha.titulo }));

  const formPara = (atual: EdicaoView, momentoId: string, acao: "registrar" | "registrar_fim" | "editar"): FormDoRegistro | null => {
    const momento = atual.cronograma.find((item) => item.id === momentoId);
    return momento ? formDoRegistro(atual, momento, modoDaAcao(atual, momento, acao)) : null;
  };

  const abrir = (acao: AcaoDaFicha) => {
    if (!edicao) return;
    setErro(null);
    tentativa.esquecer();
    switch (acao.tipo) {
      case "fechar_edicao":
        setAberto({ tipo: "fechar_edicao", edition_id: edicao.id });
        return;
      case "fechar_preco":
        setAberto({ tipo: "fechar_preco", edition_id: edicao.id, valor: formDoPreco(preco), nome: null });
        return;
      case "registrar":
      case "registrar_fim":
      case "editar_feito": {
        const form = formPara(edicao, acao.momento_id, acao.tipo === "editar_feito" ? "editar" : acao.tipo);
        if (form) setAberto({ tipo: "registro", form, escolhe: false, versao: edicao.edicao });
        return;
      }
      case "registrar_retorno": {
        const chegada = document.getElementById(ID_DO_CHEGOU_EM);
        chegada?.scrollIntoView?.({ block: "center" });
        chegada?.focus();
        return;
      }
      case "registrar_momento": {
        const opcoes = momentosParaRegistrar(edicao);
        const primeiro = opcoes[0];
        if (!primeiro) {
          toast({ title: "Todos os momentos já foram registrados." });
          return;
        }
        const acaoDoPrimeiro = linhasDaFicha(edicao, papel).find((linha) => linha.momento_id === primeiro.id)?.acao === "registrar_fim" ? "registrar_fim" : "registrar";
        const form = formPara(edicao, primeiro.id, acaoDoPrimeiro);
        if (form) setAberto({ tipo: "registro", form, escolhe: true, versao: edicao.edicao });
        return;
      }
      case "editar_previsto": {
        const momento = edicao.cronograma.find((item) => item.id === acao.momento_id);
        if (momento) setAberto({ tipo: "previsto", momento, previsto: previstoDoFormulario(momento), versao: edicao.edicao });
        return;
      }
      case "editar_separar_ate":
        setAberto({ tipo: "separar_ate", valor: edicao.separar_ate ?? "", versao: edicao.edicao });
        return;
      case "editar_onde":
        setAberto({
          tipo: "onde",
          versao: edicao.edicao,
          onde: { local: edicao.onde.local ?? "", endereco: edicao.onde.endereco ?? "", contato: edicao.onde.contato.nome ?? "", telefone: edicao.onde.contato.telefone ?? "" },
        });
        return;
      case "editar_equipe":
        setAberto({
          tipo: "equipe",
          versao: edicao.edicao,
          equipe: {
            estoquistas: edicao.equipe.estoquistas ?? "",
            do_cliente: edicao.equipe.do_cliente ?? "",
            veiculo: edicao.equipe.veiculo ?? "",
            contato_no_local: edicao.equipe.contato_no_local ?? "",
            observacoes_dutelog: edicao.observacoes_dutelog ?? "",
          },
        });
        return;
    }
  };

  const fechar = () => {
    setAberto(null);
    setErro(null);
  };

  const base = (alvo: Aberto) => ({
    estado: gravar.isPending ? ("andamento" as const) : ("repouso" as const),
    erro,
    onConfirmar: () => {
      if (gravar.isPending) return;
      // A entrega pela ficha precisa de quem levou e da placa: sem eles, nem chama (a frase é a do servidor).
      if (alvo.tipo === "registro" && alvo.form.modo === "entrega" && (!alvo.form.quem_levou.trim() || !alvo.form.placa.trim())) {
        setErro("Informe quem levou e a placa.");
        return;
      }
      gravar.mutate(alvo);
    },
    onFechar: fechar,
  });

  let dialogo = null;
  if (aberto && edicao) {
    switch (aberto.tipo) {
      case "fechar_edicao":
        if (aberto.edition_id === edicao.id) dialogo = <FecharEdicaoDialogo {...base(aberto)} falta={oQueFalta(edicao, preco)} rotulo={tentativa.repete({ edition_id: edicao.id }) ? "Tentar de novo" : undefined} />;
        break;
      case "fechar_preco":
        if (leValores && aberto.edition_id === edicao.id) dialogo = (
          <PrecoDialogo {...base(aberto)}
            valor={aberto.valor}
            progresso={progressoDaProposta}
            rotulo={tentativa.repete(pedidoDoPreco(aberto)) ? "Tentar de novo" : undefined}
            onPreco={(valor) => {
              const nome = valor.proposta && valor.proposta !== aberto.valor.proposta ? nomeDaProposta(tipoDoArquivo(valor.proposta)) : aberto.nome;
              setAberto({ ...aberto, valor, nome });
              setErro(null);
            }}
          />
        );
        break;
      case "registro": {
        const momento = edicao.cronograma.find((item) => item.id === aberto.form.momento_id);
        dialogo = (
          <RegistroDialogo
            {...base(aberto)}
            rotulo={tentativa.repete(pedidoDaTentativa(edicao, aberto.form)) ? "Tentar de novo" : undefined}
            momento={momento ? tituloDoMomento(momento) : ""}
            comFim={momento ? temFim(momento) || Boolean(momento.feito?.fim) : false}
            form={aberto.form}
            onForm={(form) => {
              setAberto({ ...aberto, form });
              setErro(null);
            }}
            momentos={aberto.escolhe ? momentosParaRegistrar(edicao) : undefined}
            onMomento={(momentoId) => {
              const acao = linhasDaFicha(edicao, papel).find((linha) => linha.momento_id === momentoId)?.acao === "registrar_fim" ? "registrar_fim" : "registrar";
              const form = formPara(edicao, momentoId, acao);
              if (form) setAberto({ ...aberto, form });
              setErro(null);
            }}
          />
        );
        break;
      }
      case "previsto":
        dialogo = (
          <PrevistoDialogo
            {...base(aberto)}
            momento={tituloDoMomento(aberto.momento)}
            comFim={Boolean(aberto.momento.previsto.ate) || ["montagem", "evento", "outro"].includes(aberto.momento.tipo)}
            previsto={aberto.previsto}
            onPrevisto={(previsto) => {
              setAberto({ ...aberto, previsto });
              setErro(null);
            }}
          />
        );
        break;
      case "separar_ate":
        dialogo = (
          <SepararAteDialogo
            {...base(aberto)}
            separarAte={aberto.valor}
            onSepararAte={(valor) => {
              setAberto({ ...aberto, valor });
              setErro(null);
            }}
          />
        );
        break;
      case "onde":
        dialogo = (
          <OndeDialogo
            {...base(aberto)}
            onde={aberto.onde}
            onOnde={(onde) => {
              setAberto({ ...aberto, onde });
              setErro(null);
            }}
          />
        );
        break;
      case "equipe":
        dialogo = (
          <EquipeDialogo
            {...base(aberto)}
            equipe={aberto.equipe}
            onEquipe={(equipe) => {
              setAberto({ ...aberto, equipe });
              setErro(null);
            }}
          />
        );
        break;
      case "fotos":
        dialogo = (
          <FotosDialogo
            quantas={aberto.arquivos.length}
            momentos={edicao.cronograma.map((momento) => ({ id: momento.id, titulo: tituloDoMomento(momento) }))}
            momentoId={aberto.momento_id}
            onMomento={(momento_id) => setAberto({ ...aberto, momento_id })}
            onFechar={fechar}
            onEnviar={() => {
              for (const arquivo of aberto.arquivos) arquivos.current.set(arquivo, { nome: "", chave: novaChave(), momento_id: aberto.momento_id, subiu: false });
              envioDasFotos.enviar(aberto.arquivos);
              setAberto(null);
            }}
          />
        );
        break;
    }
  }

  const envio = (
    <>
      <ProgressoDasFotos fotos={envioDasFotos} />
      {anexoQueFalhou ? (
        <div className="flex flex-wrap items-center gap-3 text-sm font-semibold text-foreground">
          <span>{anexoQueFalhou.name}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => anexar.mutate(anexoQueFalhou)}>
            Tentar de novo
          </Button>
        </div>
      ) : null}
    </>
  );

  return (
    <EventoView
      estado={estado}
      leitura={novaTentativaDe(leValores ? [leituraDaEdicao, leituraDoHistorico, leituraDoPreco] : [leituraDaEdicao, leituraDoHistorico])}
      preco={preco}
      precoPendente={leValores && preco === undefined ? leituraPendente({ ...leituraDoPreco, itens: null }) : undefined}
      papel={papel}
      opera={opera}
      onAcao={abrir}
      onFotos={(escolhidas) => {
        if (!edicao) return;
        setErro(null);
        setAberto({ tipo: "fotos", arquivos: escolhidas, momento_id: momentoDasFotos(edicao) });
      }}
      onAnexar={(arquivo) => {
        if (!anexar.isPending) anexar.mutate(arquivo);
      }}
      onAbrirDocumento={(documento) => {
        const falhou = () => toast({ title: "Não foi possível abrir o documento.", variant: "destructive" });
        // A aba precisa abrir no clique para o navegador aceitar mesmo que o Storage demore.
        const aba = window.open("", "_blank");
        if (aba) aba.opener = null;
        void obterStorage().then((storage) => {
          if (!storage) {
            aba?.close();
            falhou();
            return;
          }
          void getDownloadURL(ref(storage, documento.caminho))
            .then((url) => {
              if (aba) aba.location.href = url;
              else window.location.assign(url);
            })
            .catch(() => {
              aba?.close();
              falhou();
            });
        });
      }}
      retiraFoto={edicao ? podeRetirarFoto(papel, edicao.status) : false}
      onRetirarFoto={(fotoId) => {
        if (!edicao) return;
        const rotulo = rotuloDaFoto(edicao, fotoId);
        if (!rotulo) return;
        tentativaDaRetirada.esquecer();
        setARetirar({ id: fotoId, rotulo });
      }}
      envio={envio}
      retorno={
        edicao && STATUS_DO_RETORNO.includes(edicao.status)
          ? {
              podeRegistrar: opera && edicao.status === "no_evento",
              devolucoes: disponiveis.opcoes,
              carregandoDevolucoes: (leituraDasDevolucoes.itens === null && !leituraDasDevolucoes.erro) || disponiveis.carregando,
              aoMarcarSemEstoque: (marcado) => setBuscaDevolucoes(marcado ? { edicaoId: edicao.id, limite: PAGINA_DE_DEVOLUCOES } : null),
              maisDevolucoes: (leituraDasDevolucoes.itens?.length ?? 0) > limiteDevolucoes
                ? () => setBuscaDevolucoes({ edicaoId: edicao.id, limite: limiteDevolucoes + PAGINA_DE_DEVOLUCOES }) : undefined,
              tentarDevolucoes: leituraDasDevolucoes.erro ? leituraDasDevolucoes.tentar : disponiveis.tentar,
              estado: retornar.isPending ? "andamento" : "repouso",
              erro: erroDoRetorno,
              rotulo: ultimoRetorno && !retornar.isPending && tentativaDoRetorno.repete(ultimoRetorno) ? "Tentar de novo" : undefined,
              onConfirmar: (entrada) => {
                if (!retornar.isPending) retornar.mutate(entrada);
              },
              onFotos: (escolhidas) => {
                const momento = edicao.cronograma.find((item) => item.tipo === "retorno_ao_estoque");
                if (!momento) return;
                setErro(null);
                setAberto({ tipo: "fotos", arquivos: escolhidas, momento_id: momento.id });
              },
            }
          : null
      }
      dialogo={
        <>
          {dialogo}
          <Confirmacao
            aberta={Boolean(aRetirar)}
            ocupada={retirar.isPending}
            titulo={aRetirar ? `Retirar a ${aRetirar.rotulo}?` : ""}
            confirmar="Retirar foto"
            confirmando="Retirando…"
            perigo
            onConfirmar={() => {
              if (aRetirar && !retirar.isPending) retirar.mutate({ id: aRetirar.id });
            }}
            onFechar={() => setARetirar(null)}
            focoAoFechar={() => document.getElementById(ID_DO_ADICIONAR_FOTOS)}
          />
        </>
      }
    />
  );
}
