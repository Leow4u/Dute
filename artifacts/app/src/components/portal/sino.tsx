import { forwardRef, useRef, useState, type ComponentPropsWithoutRef } from "react";
import { collection, doc, limit, orderBy, query, where } from "firebase/firestore";
import { faltaDaConsulta, useLeituraComFalha } from "@/lib/carregando/use-leitura-com-falha";
import { useQuery } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import { Link } from "wouter";

import { CarregandoNaRegiao } from "@/components/ui/carregando-na-regiao";
import { FalhaAoVivo } from "@/components/ui/erro-na-leitura";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useAppUser } from "@/lib/auth";
import { chamarOperacao } from "@/lib/operacao/api";
import { useDocumento } from "@/lib/operacao/leitura";
import { useLeituraDoPortal } from "@/lib/portal/leitura-do-portal";
import { usePortalStock } from "@/lib/portal/stock-context";
import { SOMENTE_ARMAZENAGEM } from "@/lib/somente-armazenagem";
import {
  AVISOS_NO_SINO,
  MODELOS_GERAIS,
  avisoDoPortal,
  avisoNovo,
  avisosNovos,
  quandoDoAviso,
  rotuloDoSino,
  vistosAteDoDocumento,
  type AvisoDoPortal,
} from "@/lib/portal/avisos";
import { cn } from "@/lib/utils";

/**
 * O sino do portal (docs/plataforma/fase-4-financeiro.md, parte 4.6c;
 * docs/mockups/Portal.dc.html): o botão com o ponto quando há aviso novo e a
 * lista dos últimos avisos, cada um levando à tela dele. Abrir o sino marca
 * tudo como visto; enquanto ele fica aberto, os novos continuam marcados.
 * Sem legenda: rótulos, dados e ações. Segue o docs/sistema-visual.md do WMS
 * até o portal adotar a v3.
 */

type BotaoDoSinoProps = ComponentPropsWithoutRef<"button"> & { novos: number };

export const BotaoDoSino = forwardRef<HTMLButtonElement, BotaoDoSinoProps>(function BotaoDoSino({ novos, className, ...props }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={rotuloDoSino(novos)}
      className={cn(
        "relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-sidebar-foreground/80 focus-visible:outline-hidden transition-colors duration-200 hover:bg-card hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-foco",
        className,
      )}
      {...props}
    >
      <Bell className="h-5 w-5" aria-hidden="true" />
      {novos > 0 ? <span aria-hidden="true" className="absolute right-2.5 top-2.5 size-2.5 rounded-full border-2 border-sidebar bg-primary" /> : null}
    </button>
  );
});

export type ListaDeAvisosProps = {
  avisos: AvisoDoPortal[] | null;
  erro: boolean;
  /** Até quando o login tinha visto ao abrir o sino: o que veio depois fica marcado como novo. */
  vistosAte: Date | null;
  agora: Date;
  onEscolher?: (aviso: AvisoDoPortal) => void;
  /** A nova tentativa da leitura que falhou (carregamento v2, parte 13f). */
  tentando?: boolean;
  onTentar?: () => void;
  /** O que falta: a conexão (sem nada lido, o aviso da conexão) ou o servidor (parte 13j). */
  falta?: "conexao" | "servidor" | null;
};

export function ListaDeAvisos({ avisos, erro, vistosAte, agora, onEscolher, tentando = false, onTentar, falta = null }: ListaDeAvisosProps) {
  return (
    <div className="flex max-h-[min(28rem,70dvh)] flex-col">
      <h2 className="border-b border-border/60 px-4 py-3 text-sm font-semibold text-foreground">Avisos</h2>
      {erro ? (
        onTentar ? (
          <FalhaAoVivo leitura={{ tentando, tentar: onTentar, falta }} mensagem="Não foi possível carregar os avisos." className="px-4 py-6" semCartao estreito />
        ) : (
          <p role="alert" className="px-4 py-6 text-sm text-destructive">
            Não foi possível carregar os avisos.
          </p>
        )
      ) : avisos === null ? (
        // Lendo, a caixa e o rótulo aos 300 ms, no lugar do texto seco (carregamento v2, parte 13f).
        <CarregandoNaRegiao rotulo="Carregando os avisos…" onTentar={onTentar} className="px-4 py-6" />
      ) : !avisos.length ? (
        <p className="px-4 py-6 text-sm text-muted-foreground">Nenhum aviso.</p>
      ) : (
        <ul className="min-h-0 overflow-y-auto p-1">
          {avisos.map((aviso) => {
            const novo = avisoNovo(aviso, vistosAte);
            return (
              <li key={aviso.id}>
                <Link
                  href={aviso.link}
                  onClick={() => onEscolher?.(aviso)}
                  className="flex gap-3 rounded-lg px-3 py-2.5 focus-visible:outline-hidden transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-foco"
                >
                  <span aria-hidden="true" className={cn("mt-1.5 size-2 shrink-0 rounded-full", novo ? "bg-primary" : "bg-transparent")} />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className={cn("text-sm text-foreground", novo ? "font-semibold" : "font-medium")}>
                      {novo ? <span className="sr-only">Novo: </span> : null}
                      {aviso.titulo}
                    </span>
                    {aviso.texto ? <span className="text-xs text-muted-foreground">{aviso.texto}</span> : null}
                    <span className="text-xs text-muted-foreground">{quandoDoAviso(aviso.criadoEm, agora)}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** O sino do cliente: os últimos avisos e até quando este login os viu, ao vivo. */
export function SinoDoPortal({ lado = "right", className }: { lado?: "right" | "bottom"; className?: string }) {
  const { user } = useAppUser();
  const uid = user?.uid ?? null;
  const codigo = user?.publicMetadata.role === "cliente" ? (user.publicMetadata.customer_code ?? null) : null;
  const acesso = usePortalStock();
  const conhecido = Boolean(uid && codigo && !acesso.loading && !acesso.error);
  const porEstoque = conhecido && acesso.enabled && acesso.managed;
  const direto = conhecido && !porEstoque;
  const colecao = useLeituraDoPortal(
    direto ? `client_notifications:${codigo}:${uid}:${acesso.enabled ? "legado" : "gerais"}:${SOMENTE_ARMAZENAGEM}` : null,
    (db) => query(collection(db, "client_notifications"),
      where("customer_code", "==", codigo),
      ...(acesso.enabled ? [] : [where("modelo", "in", MODELOS_GERAIS)]),
      orderBy("created_at", "desc"), limit(AVISOS_NO_SINO)),
    (id, dados) => avisoDoPortal(id, dados, SOMENTE_ARMAZENAGEM),
  );
  const leituraAutorizada = useQuery({
    queryKey: ["portal-stock-notifications", uid, codigo, acesso.accessKey],
    enabled: porEstoque,
    staleTime: 15_000,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const resposta = await fetch("/api/client/stock-data", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ view: "notifications" }),
      });
      if (!resposta.ok) throw new Error("Não foi possível carregar os avisos.");
      const dados: { notifications: Array<Record<string, unknown>> } = await resposta.json();
      const avisos: AvisoDoPortal[] = [];
      for (const linha of dados.notifications) {
        const aviso = avisoDoPortal(String(linha.id), linha, SOMENTE_ARMAZENAGEM);
        if (!aviso) continue;
        if (aviso.stockId && !acesso.stocks.some(estoque => estoque.id === aviso.stockId)) continue;
        if (!aviso.stockId && (aviso.modelo === "estoque_parado" || aviso.modelo === "estoque_disponivel")) continue;
        avisos.push(aviso);
      }
      return avisos;
    },
  });
  const autorizados = useLeituraComFalha(leituraAutorizada);
  const avisos = porEstoque ? (autorizados.isError ? null : autorizados.data ?? null) : direto ? colecao.itens : null;
  const erro = Boolean(acesso.error || (porEstoque ? autorizados.isError : direto && colecao.erro));
  const marca = useDocumento(
    uid && codigo ? `client_notification_reads:${uid}` : null,
    (db) => doc(db, "client_notification_reads", uid ?? "-"),
    (_id, dados) => vistosAteDoDocumento(dados),
  );
  const [aberto, setAberto] = useState(false);
  // O que estava visto ao abrir: os novos continuam marcados até fechar.
  const [vistosAoAbrir, setVistosAoAbrir] = useState<Date | null>(null);
  const marcando = useRef(false);
  const vistosAte = marca.item ?? null;
  const novos = avisos ? avisosNovos(avisos, vistosAte) : 0;

  if (!codigo) return null;

  function mudar(abrir: boolean) {
    setAberto(abrir);
    if (!abrir) return;
    setVistosAoAbrir(vistosAte);
    if (porEstoque && autorizados.isStale) void autorizados.refetch();
    if (!novos || marcando.current) return;
    marcando.current = true;
    // Marcar é só conveniência: se falhar, o ponto volta na próxima abertura.
    void chamarOperacao("markNotificationsRead", {})
      .catch(() => undefined)
      .finally(() => {
        marcando.current = false;
      });
  }

  return (
    <Popover open={aberto} onOpenChange={mudar}>
      <PopoverTrigger asChild>
        <BotaoDoSino novos={novos} className={className} />
      </PopoverTrigger>
      <PopoverContent side={lado} align="end" collisionPadding={16} className="w-[min(22rem,calc(100vw-2rem))] p-0">
        <ListaDeAvisos
          avisos={avisos}
          erro={erro}
          tentando={porEstoque ? autorizados.isFetching : colecao.tentando}
          onTentar={acesso.error ? acesso.retry : porEstoque ? () => void autorizados.refetch() : colecao.tentar}
          falta={porEstoque ? faltaDaConsulta(autorizados).falta : colecao.falta}
          vistosAte={vistosAoAbrir}
          agora={new Date()}
          onEscolher={aviso => {
            if (aviso.stockId) acesso.select(aviso.stockId);
            setAberto(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
