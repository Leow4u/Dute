import { formatarDataInterna } from "@/lib/data-interna";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  collection,
  doc,
  getDocFromServer,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  query,
} from "firebase/firestore";
import {
  BrainCircuit,
  Database,
  Download,
  FileCheck2,
  FileText,
  RefreshCw,
  ShieldCheck,
  UploadCloud,
} from "lucide-react";

import { AgentNotes } from "@/components/agent/agent-notes";
import { AgentPlaybooks } from "@/components/agent/agent-playbooks";
import { FantasmasDaLista, LeituraDaListaDoAgente } from "@/components/agent/leitura-do-agente";
import { Esqueleto } from "@/components/ui/esqueleto";
import { lerDocsDoServidor } from "@/lib/cloud-api";
import { useAppUser } from "@/lib/auth";
import { prepararFotoInterna } from "@/lib/foto-interna";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { AvisoDeEspera } from "@/components/ui/aviso-de-espera";
import { BotaoDeAcao, type EstadoDaAcao } from "@/components/ui/botao-de-acao";
import { Button } from "@/components/ui/button";
import { Progresso } from "@/components/ui/progresso";
import { CARREGANDO } from "@/lib/carregando/tempo";
import { useAtualizarLista } from "@/lib/carregando/use-atualizar-lista";
import { desfechoDoErro } from "@/lib/carregando/use-acao-na-linha";
import { useEspera } from "@/lib/carregando/use-espera";
import { comPrazoSemAvanco } from "@/lib/conexao";
import { PageHeader } from "@/components/ui/page-header";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { firestore } from "@/lib/firebase";
import { cn } from "@/lib/utils";
import { recordCustomerCode } from "@/lib/active-customer";
import { useActiveCustomer } from "@/lib/active-customer-context";
import { clienteDoNucleo } from "@/lib/agente/cliente";
import { ProvedorDoAgente } from "@/lib/agente/contexto";
import { abreAgenteDoNucleo } from "@/lib/agente/navegacao";

const knowledgeCollection = "ai_agent_knowledge";
const textChunkCollection = "ai_agent_knowledge_chunks";
const fileCollection = "ai_agent_knowledge_files";
const fileChunkCollection = "ai_agent_knowledge_file_chunks";
const maxUploadBytes = 8 * 1024 * 1024;
const fileChunkSize = 320_000;
const textChunkSize = 4_000;

type FirestoreTimestampLike = {
  toDate?: () => Date;
  seconds?: number;
};

type KnowledgeDocument = {
  id: string;
  title?: string;
  document_type?: string;
  customer_code?: string;
  source_file_name?: string;
  summary?: string;
  status?: string;
  pages?: number;
  chunk_count?: number;
  sha256?: string;
  ingested_at?: string | FirestoreTimestampLike | null;
  created_at?: string | FirestoreTimestampLike | null;
  updated_at?: string | FirestoreTimestampLike | null;
  extraction_status?: string;
  file_available?: boolean;
  file_storage_mode?: string;
  download_file_id?: string;
  content_type?: string;
  size_bytes?: number;
};

type KnowledgeFile = {
  id: string;
  knowledge_id?: string;
  file_name?: string;
  content_type?: string;
  size_bytes?: number;
  sha256?: string;
  chunk_count?: number;
  storage_mode?: string;
  created_at?: string | FirestoreTimestampLike | null;
};

type KnowledgeFileChunk = {
  id: string;
  knowledge_id?: string;
  chunk_index?: number;
  data_base64?: string;
};

type UploadFormState = {
  title: string;
  customer_code: string;
  document_type: string;
  notes: string;
};

const initialForm: UploadFormState = {
  title: "",
  // Vazio: o envio usa o cliente ativo no menu.
  customer_code: "",
  document_type: "documento_operacional",
  notes: "",
};

function toMillis(value: unknown) {
  if (!value) return 0;
  if (typeof value === "string") {
    const millis = Date.parse(value);
    return Number.isFinite(millis) ? millis : 0;
  }
  if (typeof value === "object" && value !== null) {
    const typed = value as FirestoreTimestampLike;
    if (typeof typed.toDate === "function") return typed.toDate().getTime();
    if (typeof typed.seconds === "number") return typed.seconds * 1000;
  }
  return 0;
}

function formatDate(value: unknown) {
  const millis = toMillis(value);
  if (!millis) return "Sem data";
  return formatarDataInterna(typeof value === "string" ? value : new Date(millis), "data-hora") ?? "Sem data";
}

function formatBytes(bytes?: number) {
  if (!bytes || bytes <= 0) return "Tamanho não informado";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function asNumber(value: unknown) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function safeDocId(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\w.-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 160)
    .toLowerCase();
}

function titleFromFile(file: File) {
  return file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");
}

async function sha256Hex(buffer: ArrayBuffer) {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function arrayBufferToBase64(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const step = 0x8000;
  for (let index = 0; index < bytes.length; index += step) {
    binary += String.fromCharCode(...bytes.subarray(index, index + step));
  }
  return btoa(binary);
}

function base64ToBlob(chunks: KnowledgeFileChunk[], contentType?: string) {
  const binary = atob(
    chunks
      .sort((a, b) => asNumber(a.chunk_index) - asNumber(b.chunk_index))
      .map((chunk) => chunk.data_base64 ?? "")
      .join(""),
  );
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new Blob([bytes], {
    type: contentType || "application/octet-stream",
  });
}

function textChunks(text: string) {
  const chunks: string[] = [];
  for (let index = 0; index < text.length; index += textChunkSize) {
    chunks.push(text.slice(index, index + textChunkSize));
  }
  return chunks;
}

function fileBase64Chunks(base64: string) {
  const chunks: string[] = [];
  for (let index = 0; index < base64.length; index += fileChunkSize) {
    chunks.push(base64.slice(index, index + fileChunkSize));
  }
  return chunks;
}

function isTextLike(file: File) {
  return (
    file.type.startsWith("text/") ||
    /\.(txt|md|csv|json)$/i.test(file.name)
  );
}

function documentTypeLabel(type?: string) {
  const value = String(type ?? "").replace(/_/g, " ");
  if (!value) return "Documento";
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function extractionLabel(status?: string) {
  if (status === "processed") return "Consultável";
  if (status === "pending_processing") return "Aguardando extração";
  return "Indexado";
}

function sortDocuments(items: KnowledgeDocument[]) {
  return [...items].sort(
    (a, b) =>
      toMillis(b.ingested_at ?? b.created_at ?? b.updated_at) -
      toMillis(a.ingested_at ?? a.created_at ?? a.updated_at),
  );
}

async function commitInBatches(
  operations: Array<(batch: ReturnType<typeof writeBatch>) => void>,
  size = 10,
  /** A cada lote gravado: o prazo da gravação conta de cada avanço. */
  aoGravarLote?: () => void,
) {
  if (!firestore) throw new Error("Firestore não configurado.");
  for (let index = 0; index < operations.length; index += size) {
    const batch = writeBatch(firestore);
    operations.slice(index, index + size).forEach((operation) => operation(batch));
    await batch.commit();
    aoGravarLote?.();
  }
}

/** A gravação da vez: o id, quantos pedaços do arquivo e trechos do texto ela escreve, e o evento dela. */
interface EnvioDoConhecimento {
  id: string;
  pedacos: number;
  trechos: number;
  evento: Parameters<typeof emitKnowledgeEvent>[0];
  eventoSaiu: boolean;
}

/** O id do pedaço n (de 1 em diante) do conhecimento: o mesmo na gravação e no "Conferir". */
function idDoPedaco(knowledgeId: string, numero: number): string {
  return `${knowledgeId}_${String(numero).padStart(4, "0")}`;
}

async function emitKnowledgeEvent(input: {
  id: string;
  title: string;
  customer_code: string;
  file_name: string;
  extraction_status: string;
}) {
  await fetch("/api/ai/events", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      type: "knowledge.uploaded",
      title: "Conhecimento adicionado ao Agent Dute",
      description: `${input.title} foi anexado à base de conhecimento.`,
      severity:
        input.extraction_status === "processed" ? "info" : "attention",
      entity_type: "conhecimento",
      entity_id: input.id,
      customer_code: input.customer_code,
      payload: {
        file_name: input.file_name,
        extraction_status: input.extraction_status,
      },
    }),
  }).catch(() => undefined);
}

/**
 * Um número do Conhecimento, pela leitura de que ele sai (carregamento v2,
 * momento 2): antes de ler, o bloco no lugar do "0"; lido, o número; a
 * leitura que falhou, "—" e, para o leitor de tela, "Não carregou". Os
 * números dos documentos não esperam os arquivos fonte, nem o contrário.
 */
function Contador({ rotulo, leitura, valor }: { rotulo: string; leitura: { data: unknown; isError: boolean }; valor: number }) {
  return (
    <p data-contador={rotulo} className="text-2xl font-semibold">
      {leitura.data !== undefined ? (
        valor
      ) : leitura.isError ? (
        <>
          <span aria-hidden="true">—</span>
          <span className="sr-only">Não carregou</span>
        </>
      ) : (
        <Esqueleto forma="contagem" className="mt-2" />
      )}
    </p>
  );
}

export default function AgentKnowledge() {
  const { toast } = useToast();
  const { user } = useAppUser();
  const { code: activeCustomerCode } = useActiveCustomer();
  // Mesmo critério do backend (NOTE_REVIEWER_ROLES).
  const canReviewNotes = ["owner", "admin", "interno", "suporte"].includes(String(user?.publicMetadata.role ?? ""));
  // Com o agente do núcleo (parte 5.5k), as anotações e os playbooks são os do cliente ativo, pelo núcleo.
  const doNucleo = abreAgenteDoNucleo(user?.publicMetadata.role);
  const agenteDoCliente = useMemo(() => clienteDoNucleo("wms", activeCustomerCode), [activeCustomerCode]);
  const queryClient = useQueryClient();
  const [form, setForm] = useState<UploadFormState>(initialForm);
  const [file, setFile] = useState<File | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const documents = useQuery({
    queryKey: ["agent-knowledge-documents"],
    queryFn: async (): Promise<KnowledgeDocument[]> => {
      if (!firestore) return [];
      // Sem rede, o Firestore responde do cache: a base velha ou vazia viraria "Sem documentos na base".
      const snapshot = await lerDocsDoServidor(collection(firestore, knowledgeCollection));
      return sortDocuments(
        snapshot.docs.map(
          (item) =>
            ({
              id: item.id,
              ...item.data(),
            }) as KnowledgeDocument,
        ),
      );
    },
  });

  const files = useQuery({
    queryKey: ["agent-knowledge-files"],
    queryFn: async (): Promise<KnowledgeFile[]> => {
      if (!firestore) return [];
      const snapshot = await lerDocsDoServidor(collection(firestore, fileCollection));
      return snapshot.docs.map(
        (item) =>
          ({
            id: item.id,
            ...item.data(),
          }) as KnowledgeFile,
      );
    },
  });
  // O Atualizar das listas (carregamento v2, momento 7): só gira quando a pessoa toca nele, acorda o Firestore que se
  // deu por offline antes de reler (a leitura daqui é a do servidor, e o cache não vale) e, no fim, "Lista atualizada".
  const atualizarLista = useAtualizarLista([documents, files]);

  const filesByKnowledge = useMemo(() => {
    return new Map(
      (files.data ?? []).map((item) => [item.knowledge_id ?? item.id, item]),
    );
  }, [files.data]);

  const summary = useMemo(() => {
    const items = documents.data ?? [];
    return {
      total: items.length,
      consultable: items.filter(
        (item) =>
          item.extraction_status === "processed" ||
          asNumber(item.chunk_count) > 0,
      ).length,
      chunks: items.reduce((sum, item) => sum + asNumber(item.chunk_count), 0),
      files: files.data?.length ?? 0,
    };
  }, [documents.data, files.data]);

  // As etapas da gravação (o cadastro, o arquivo em pedaços e os trechos de
  // texto), com o prazo de 70 s contado de cada lote gravado: a gravação
  // direta no Firestore, sem rede, esperaria para sempre, e a lenta, mas
  // andando, não desiste (carregamento v2, parte 11). Ficam no formulário
  // desde o repouso. O id é o do conteúdo, então repetir regrava o mesmo
  // documento.
  const etapasDoEnvio = file && isTextLike(file) ? ["Cadastro", "Arquivo", "Trechos"] : ["Cadastro", "Arquivo"];
  const [etapaDoEnvio, setEtapaDoEnvio] = useState(0);
  const [fimDoEnvio, setFimDoEnvio] = useState<"erro" | "sem-resposta" | null>(null);
  const [conferindoEnvio, setConferindoEnvio] = useState(false);
  /** O que a gravação da vez escreve (para o "Conferir" saber o último pedaço) e o evento, que sai uma vez só. */
  const envioDaVez = useRef<EnvioDoConhecimento | null>(null);
  const upload = useMutation({
    mutationFn: () => comPrazoSemAvanco((avancou) => gravarConhecimento(avancou), CARREGANDO.desisteMs),
    onSuccess: () => anexado(),
    onError: (error) => {
      if (desfechoDoErro(error) === "sem-resposta") {
        setFimDoEnvio("sem-resposta");
        return;
      }
      setFimDoEnvio("erro");
      toast({
        title: "Falha ao anexar conhecimento",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      });
    },
  });
  async function anexado() {
    setFimDoEnvio(null);
    setEtapaDoEnvio(0);
    setForm(initialForm);
    setFile(null);
    await queryClient.invalidateQueries({
      queryKey: ["agent-knowledge-documents"],
    });
    await queryClient.invalidateQueries({
      queryKey: ["agent-knowledge-files"],
    });
    await queryClient.invalidateQueries({ queryKey: ["ai-overview"] });
    toast({ title: "Conhecimento anexado ao Agent Dute" });
  }
  useEffect(() => {
    if (fimDoEnvio !== "erro") return undefined;
    const volta = setTimeout(() => setFimDoEnvio((atual) => (atual === "erro" ? null : atual)), CARREGANDO.erroVisivelMs);
    return () => clearTimeout(volta);
  }, [fimDoEnvio]);
  // Conferindo, o estado continua sem resposta: o botão diz "Conferindo…", e não a gravação de novo.
  const estadoDoEnvio: EstadoDaAcao = upload.isPending ? "andamento" : (fimDoEnvio ?? "repouso");
  const esperaDoEnvio = useEspera(upload.isPending);
  /**
   * O "Conferir" do prazo sem resposta: lê no servidor o cadastro, o arquivo,
   * o último pedaço e o último trecho, e nunca regrava. A gravação é em
   * ordem: com o último lá, está tudo lá, e segue o sucesso (com o evento, se
   * a gravação por baixo ainda não o mandou). Pela metade, volta a "Anexar".
   */
  async function conferirEnvio() {
    const vez = envioDaVez.current;
    if (conferindoEnvio || !firestore || !vez) return;
    setConferindoEnvio(true);
    try {
      const db = firestore;
      const lidos = await Promise.all([
        getDocFromServer(doc(db, knowledgeCollection, vez.id)),
        getDocFromServer(doc(db, fileCollection, vez.id)),
        ...(vez.pedacos ? [getDocFromServer(doc(db, fileChunkCollection, idDoPedaco(vez.id, vez.pedacos)))] : []),
        ...(vez.trechos ? [getDocFromServer(doc(db, textChunkCollection, idDoPedaco(vez.id, vez.trechos)))] : []),
      ]);
      if (lidos.every((lido) => lido.exists())) {
        await emitirUmaVez(vez);
        await anexado();
      } else {
        setFimDoEnvio(null);
      }
    } catch (error) {
      toast({ title: "Não consegui conferir o conhecimento", description: error instanceof Error ? error.message : undefined, variant: "destructive" });
    } finally {
      setConferindoEnvio(false);
    }
  }

  /** O evento da gravação sai uma vez: pela gravação que terminou por baixo ou pelo "Conferir", o que vier antes. */
  function emitirUmaVez(vez: EnvioDoConhecimento): Promise<void> {
    if (vez.eventoSaiu) return Promise.resolve();
    vez.eventoSaiu = true;
    return emitKnowledgeEvent(vez.evento);
  }

  async function gravarConhecimento(avancou: () => void) {
    if (!firestore) throw new Error("Firestore não configurado.");
    const db = firestore;
    if (!file) throw new Error("Selecione um arquivo.");
    if (file.size > maxUploadBytes) {
      throw new Error("Arquivo acima do limite atual de 8 MB.");
    }
    setFimDoEnvio(null);
    setEtapaDoEnvio(1);

    const pronto = await prepararFotoInterna(file, { documento: true });
    if (pronto.size > maxUploadBytes) throw new Error("Arquivo acima do limite atual de 8 MB.");
    const buffer = await pronto.arrayBuffer();
    const hash = await sha256Hex(buffer);
    const baseId = safeDocId(`${titleFromFile(pronto)}_${hash.slice(0, 16)}`);
    const knowledgeId = baseId || `knowledge_${Date.now()}`;
    const title = form.title.trim() || titleFromFile(pronto);
    const base64 = arrayBufferToBase64(buffer);
    const fileChunks = fileBase64Chunks(base64);
    const nowIso = new Date().toISOString();
    const readableText = isTextLike(pronto) ? await pronto.text() : "";
    const chunks = readableText ? textChunks(readableText) : [];
    const extractionStatus = readableText
      ? "processed"
      : "pending_processing";
    const vez: EnvioDoConhecimento = {
      id: knowledgeId,
      pedacos: fileChunks.length,
      trechos: chunks.length,
      evento: {
        id: knowledgeId,
        title,
        customer_code: form.customer_code.trim() || activeCustomerCode,
        file_name: pronto.name,
        extraction_status: extractionStatus,
      },
      eventoSaiu: false,
    };
    envioDaVez.current = vez;

    await setDoc(
      doc(firestore, knowledgeCollection, knowledgeId),
      {
        id: knowledgeId,
        title,
        document_type: form.document_type,
        customer_code: form.customer_code.trim() || activeCustomerCode,
        source_file_name: pronto.name,
        summary:
          form.notes.trim() ||
          (readableText
            ? readableText.slice(0, 700)
            : "Arquivo anexado para processamento de conhecimento."),
        status: "active",
        sha256: hash,
        chunk_count: chunks.length,
        pages: null,
        extraction_status: extractionStatus,
        file_available: true,
        file_storage_mode: "firestore_chunks",
        download_file_id: knowledgeId,
        content_type: pronto.type || "application/octet-stream",
        size_bytes: pronto.size,
        ingested_at: nowIso,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      },
      { merge: true },
    );

    await setDoc(
      doc(firestore, fileCollection, knowledgeId),
      {
        id: knowledgeId,
        knowledge_id: knowledgeId,
        file_name: pronto.name,
        content_type: pronto.type || "application/octet-stream",
        size_bytes: pronto.size,
        sha256: hash,
        chunk_count: fileChunks.length,
        storage_mode: "firestore_chunks",
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      },
      { merge: true },
    );
    avancou();

    setEtapaDoEnvio(2);
    await commitInBatches(
      fileChunks.map((chunk, index) => (batch) => {
        batch.set(
            doc(
              db,
              fileChunkCollection,
              idDoPedaco(knowledgeId, index + 1),
            ),
          {
            id: idDoPedaco(knowledgeId, index + 1),
            knowledge_id: knowledgeId,
            chunk_index: index,
            data_base64: chunk,
            created_at: serverTimestamp(),
          },
        );
      }),
      10,
      avancou,
    );

    if (chunks.length) {
      setEtapaDoEnvio(3);
      await commitInBatches(
        chunks.map((chunk, index) => (batch) => {
          batch.set(
            doc(
              db,
              textChunkCollection,
              idDoPedaco(knowledgeId, index + 1),
            ),
            {
              id: idDoPedaco(knowledgeId, index + 1),
              knowledge_id: knowledgeId,
              chunk_index: index,
              text: chunk,
              source_file_name: pronto.name,
              title,
              customer_code: form.customer_code.trim() || activeCustomerCode,
              document_type: form.document_type,
              created_at: serverTimestamp(),
            },
          );
        }),
        50,
        avancou,
      );
    }

    await emitirUmaVez(vez);
  }

  async function downloadFile(item: KnowledgeDocument) {
    if (!firestore) return;
    const fileId = item.download_file_id ?? item.id;
    const linkedFile = filesByKnowledge.get(fileId) ?? filesByKnowledge.get(item.id);
    if (!linkedFile) {
      toast({
        title: "Arquivo fonte indisponível",
        description: "O texto do documento existe na base, mas o PDF original ainda não foi anexado.",
        variant: "destructive",
      });
      return;
    }

    setDownloadingId(item.id);
    try {
      const snapshot = await lerDocsDoServidor(
        query(
          collection(firestore, fileChunkCollection),
          where("knowledge_id", "==", linkedFile.id),
        ),
      );
      const chunks = snapshot.docs.map(
        (chunk) =>
          ({
            id: chunk.id,
            ...chunk.data(),
          }) as KnowledgeFileChunk,
      );
      if (!chunks.length) throw new Error("Arquivo sem chunks gravados.");

      const blob = base64ToBlob(chunks, linkedFile.content_type);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = linkedFile.file_name ?? item.source_file_name ?? `${item.id}.pdf`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast({
        title: "Falha ao baixar documento",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      });
    } finally {
      setDownloadingId(null);
    }
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (conferindoEnvio) return;
    if (estadoDoEnvio === "sem-resposta") void conferirEnvio();
    else if (estadoDoEnvio !== "andamento" && file) upload.mutate();
  }

  return (
    <div className="space-y-7">
      <PageHeader
        title="Conhecimento"
        actions={
          <BotaoDeAcao
            variant="outline"
            // O Atualizar com 44 px (seção 7).
            className="min-h-11"
            estado={atualizarLista.atualizando ? "andamento" : "repouso"}
            icone={<RefreshCw className="h-4 w-4" />}
            rotulo="Atualizar"
            andamento="Atualizando…"
            onClick={atualizarLista.atualizar}
          />
        }
      />

      {canReviewNotes && doNucleo ? (
        <ProvedorDoAgente cliente={agenteDoCliente}>
          <AgentNotes />
          <AgentPlaybooks />
        </ProvedorDoAgente>
      ) : null}
      {canReviewNotes && !doNucleo ? <AgentNotes /> : null}
      {canReviewNotes && !doNucleo ? <AgentPlaybooks /> : null}

      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Card>
          <CardContent className="flex items-center gap-4 p-5 md:p-6">
            <Database className="h-5 w-5 text-primary" />
            <div>
              <p className="text-sm text-muted-foreground">Documentos</p>
              <Contador rotulo="Documentos" leitura={documents} valor={summary.total} />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center gap-4 p-5 md:p-6">
            <ShieldCheck className="h-5 w-5 text-primary" />
            <div>
              <p className="text-sm text-muted-foreground">Consultáveis</p>
              <Contador rotulo="Consultáveis" leitura={documents} valor={summary.consultable} />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center gap-4 p-5 md:p-6">
            <FileText className="h-5 w-5 text-primary" />
            <div>
              <p className="text-sm text-muted-foreground">Trechos</p>
              <Contador rotulo="Trechos" leitura={documents} valor={summary.chunks} />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center gap-4 p-5 md:p-6">
            <FileCheck2 className="h-5 w-5 text-primary" />
            <div>
              <p className="text-sm text-muted-foreground">Arquivos fonte</p>
              <Contador rotulo="Arquivos fonte" leitura={files} valor={summary.files} />
            </div>
          </CardContent>
        </Card>
      </section>

      <section className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="space-y-4">
          <LeituraDaListaDoAgente
            leitura={documents}
            rotulo="Carregando documentos…"
            falha="Não foi possível carregar os documentos."
            fantasmas={<FantasmasDaLista linhas={2} altura="h-60" className="lg:grid lg:grid-cols-2 lg:gap-4" />}
          >
          {documents.data?.length ? (
            <div className="grid gap-4 lg:grid-cols-2">
              {documents.data.map((item) => {
                const linkedFile =
                  filesByKnowledge.get(item.download_file_id ?? item.id) ??
                  filesByKnowledge.get(item.id);
                const canDownload = Boolean(linkedFile);
                const consultable = asNumber(item.chunk_count) > 0;

                return (
                  <Card key={item.id} className="overflow-hidden">
                    <CardHeader className="border-b border-border/60 bg-card">
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0">
                          <CardTitle className="line-clamp-2 text-base leading-6">
                            {item.title ?? item.source_file_name ?? "Documento"}
                          </CardTitle>
                          <CardDescription className="mt-2">
                            {item.source_file_name ?? item.id}
                          </CardDescription>
                        </div>
                        <Badge
                          variant={consultable ? "default" : "outline"}
                          className="shrink-0"
                        >
                          {extractionLabel(item.extraction_status)}
                        </Badge>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-5 pt-5">
                      <p className="line-clamp-4 text-sm leading-6 text-muted-foreground">
                        {item.summary ??
                          "Documento ativo na base de conhecimento do Agent Dute."}
                      </p>
                      <div className="grid grid-cols-2 gap-3 text-sm">
                        <div className="rounded-2xl border border-border/70 bg-card p-3">
                          <p className="text-xs text-muted-foreground">Cliente</p>
                          <p className="mt-1 font-medium">
                            {recordCustomerCode(item)}
                          </p>
                        </div>
                        <div className="rounded-2xl border border-border/70 bg-card p-3">
                          <p className="text-xs text-muted-foreground">Tipo</p>
                          <p className="mt-1 font-medium">
                            {documentTypeLabel(item.document_type)}
                          </p>
                        </div>
                        <div className="rounded-2xl border border-border/70 bg-card p-3">
                          <p className="text-xs text-muted-foreground">Páginas</p>
                          <p className="mt-1 font-medium">
                            {asNumber(item.pages) || "N/D"}
                          </p>
                        </div>
                        <div className="rounded-2xl border border-border/70 bg-card p-3">
                          <p className="text-xs text-muted-foreground">Trechos</p>
                          <p className="mt-1 font-medium">
                            {asNumber(item.chunk_count)}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-4">
                        <span className="text-xs text-muted-foreground">
                          {formatDate(item.ingested_at ?? item.created_at)}
                        </span>
                        <BotaoDeAcao
                          variant="outline"
                          size="sm"
                          className="max-md:min-h-12"
                          estado={downloadingId === item.id ? "andamento" : "repouso"}
                          icone={<Download className="h-4 w-4" />}
                          rotulo="Baixar"
                          andamento="Baixando…"
                          bloqueado={!canDownload}
                          onClick={() => void downloadFile(item)}
                        />
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          ) : (
            <Empty className="min-h-[320px] rounded-lg border border-dashed border-border bg-card">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <FileText className="h-5 w-5" />
                </EmptyMedia>
                <EmptyTitle>Sem documentos na base</EmptyTitle>
                <EmptyDescription>
                  Os documentos reais adicionados ao Agent Dute aparecerão aqui.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
          </LeituraDaListaDoAgente>
        </div>

        <Card className="h-fit">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <UploadCloud className="h-4 w-4 text-primary" />
              Anexar conhecimento
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={submit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="knowledge-file">Arquivo</Label>
                <Input
                  id="knowledge-file"
                  type="file"
                  accept=".pdf,.txt,.md,.csv,.json,application/pdf,text/*"
                  onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                />
                {file ? (
                  <p className="text-xs text-muted-foreground">
                    {file.name} · {formatBytes(file.size)}
                  </p>
                ) : null}
              </div>
              <div className="space-y-2">
                <Label htmlFor="knowledge-title">Título</Label>
                <Input
                  id="knowledge-title"
                  value={form.title}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      title: event.target.value,
                    }))
                  }
                  placeholder={file ? titleFromFile(file) : "Nome do documento"}
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="knowledge-customer">Cliente</Label>
                  <Input
                    id="knowledge-customer"
                    placeholder={activeCustomerCode}
                    value={form.customer_code}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        customer_code: event.target.value,
                      }))
                    }
                  />
                </div>
                <div className="space-y-2">
                  <Label>Tipo</Label>
                  <Select
                    value={form.document_type}
                    onValueChange={(value) =>
                      setForm((current) => ({
                        ...current,
                        document_type: value,
                      }))
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="contrato_assinado">
                        Contrato assinado
                      </SelectItem>
                      <SelectItem value="proposta_comercial">
                        Proposta comercial
                      </SelectItem>
                      <SelectItem value="documento_operacional">
                        Documento operacional
                      </SelectItem>
                      <SelectItem value="regra_cliente">
                        Regra do cliente
                      </SelectItem>
                      <SelectItem value="procedimento">
                        Procedimento
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="knowledge-notes">Resumo</Label>
                <Textarea
                  id="knowledge-notes"
                  value={form.notes}
                  rows={5}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      notes: event.target.value,
                    }))
                  }
                  placeholder="Resumo operacional ou orientação para o Agent Dute"
                />
              </div>
              <Alert className="border-primary/15 bg-primary/5">
                <ShieldCheck className="h-4 w-4" />
                <AlertTitle>Base governada</AlertTitle>
                <AlertDescription>
                  O Agent Dute usa os trechos indexados desta coleção como contexto operacional.
                </AlertDescription>
              </Alert>
              <Progresso
                forma="etapas"
                titulo="Anexando ao Agent Dute"
                itens={etapasDoEnvio.map((rotulo, indice) => ({
                  rotulo,
                  estado: indice + 1 < etapaDoEnvio ? "feito" : indice + 1 === etapaDoEnvio && upload.isPending ? "andamento" : "fila",
                }))}
              />
              <div data-lugar-do-aviso="" className="grid min-h-9 items-center">
                {upload.isPending && esperaDoEnvio.calmo ? <AvisoDeEspera fase="demorando" tipo="escrita" desdeMs={esperaDoEnvio.decorridoMs} /> : null}
                {estadoDoEnvio === "sem-resposta" ? <AvisoDeEspera fase="sem-resposta" tipo="escrita" /> : null}
              </div>
              <BotaoDeAcao
                type="submit"
                className="min-h-11 w-full"
                estado={conferindoEnvio ? "andamento" : estadoDoEnvio}
                icone={<UploadCloud />}
                rotulo="Anexar ao Agent Dute"
                andamento={conferindoEnvio ? "Conferindo…" : "Anexando…"}
                sucesso="Anexado"
                erro="Não anexado"
                bloqueado={estadoDoEnvio === "repouso" && !file}
              />
            </form>
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
