import { useRef, useState } from "react";
import { collection, query, where } from "firebase/firestore";

import { useConteudoDaEdicaoRegistrada } from "@/features/eventos/arquivos-do-portal";
import { useToast } from "@/hooks/use-toast";
import { useAppUser } from "@/lib/auth";
import { leituraPendente } from "@/lib/carregando/leitura-pendente";
import { EDICOES_COLLECTION, edicaoDaLeitura } from "@/lib/eventos/leitura";
import { edicoesDoEvento, podeCancelarNoPortal } from "@/lib/eventos/registrada";
import type { EdicaoAoVivo } from "@/lib/eventos/use-eventos";
import { novaChave } from "@/lib/operacao/api";
import { novaTentativaDe } from "@/lib/operacao/leitura";
import { useLeituraDoPortal } from "@/lib/portal/leitura-do-portal";
import { cancelarEdicao } from "@/lib/wms/eventos";
import { EventoRegistradoView } from "./evento-registrado-view";

/** A rota já escuta a edição para decidir entre o formulário e a leitura. */
export function ClienteEventoRegistrado({ id, viva }: { id: string; viva: EdicaoAoVivo }) {
  const { user } = useAppUser();
  const codigo = user?.publicMetadata.customer_code ?? null;
  const edicao = codigo && viva.edicao?.customer_code === codigo && viva.edicao.id === id ? viva.edicao : null;
  const evento = edicao?.event_id;
  const irmas = useLeituraDoPortal(
    evento && codigo ? `portal:edicoes-do-evento:${codigo}:${evento}` : null,
    (db) => query(collection(db, EDICOES_COLLECTION), where("customer_code", "==", codigo), where("event_id", "==", evento)),
    edicaoDaLeitura,
  );
  const conteudo = useConteudoDaEdicaoRegistrada(edicao, codigo);
  const { toast } = useToast();
  const [chave, setChave] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const emEnvio = useRef(false);

  async function confirmar() {
    if (!edicao || !chave || emEnvio.current) return;
    emEnvio.current = true;
    setOcupado(true);
    setErro(null);
    try {
      await cancelarEdicao({ id: edicao.id, idempotency_key: chave });
      setChave(null);
      toast({ title: "Edição cancelada" });
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : "Não foi possível cancelar a edição.");
    } finally {
      emEnvio.current = false;
      setOcupado(false);
    }
  }

  return (
    <main className="h-full min-h-0 w-full overflow-y-auto print:h-auto print:overflow-visible">
      <EventoRegistradoView {...conteudo}
        estado={edicao ? "pronta" : viva.erro ? "erro" : viva.edicao === undefined ? "carregando" : "nao_encontrada"}
        edicao={edicao}
        edicoes={edicoesDoEvento(irmas.itens ?? [], id)}
        edicoesPendentes={irmas.itens === null ? leituraPendente(irmas) : undefined}
        leitura={novaTentativaDe([{ ...viva, item: viva.edicao }, irmas])}
        onImprimir={() => window.print()}
        cancelar={edicao && (podeCancelarNoPortal(edicao.status) || chave) ? {
          aberto: Boolean(chave), ocupado, erro,
          onAbrir: () => { setErro(null); setChave(novaChave()); },
          onConfirmar: () => void confirmar(), onFechar: () => { if (!emEnvio.current) setChave(null); },
        } : undefined}
      />
    </main>
  );
}
