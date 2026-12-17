import { canManagePerson, roleLabel } from "@/lib/access";
import { dataDoCampo, validadeDoConvite, type TomDaValidade } from "@/lib/validade-do-convite";
import type { Invite, Person } from "@/lib/pessoas";

import { BotaoDeAcao } from "@/components/ui/botao-de-acao";
import { Button } from "@/components/ui/button";

import type { AcoesDasPessoas } from "./acoes";

const TOM: Record<TomDaValidade, string> = {
  ok: "bg-success",
  aviso: "bg-warning",
  vencido: "bg-destructive",
  pedido: "bg-primary",
  antigo: "bg-muted-foreground",
};

function pessoaDoConvite(invite: Invite): Person {
  return {
    key: `invite:${invite.id}`,
    kind: "invite",
    id: invite.id,
    name: invite.nome || invite.email,
    email: invite.email,
    role: invite.role,
    customerCode: invite.customer_code ?? "",
    state: "pending",
    emailStatus: invite.email_status,
    lastSentAt: invite.email_requested_at,
    loginPreparationPending: invite.login_preparation_pending,
  };
}

function enviadoEm(valor: Invite["email_requested_at"]): string {
  const data = dataDoCampo(valor);
  if (!data) return "Agendado";
  const partes = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(data);
  const ler = (tipo: Intl.DateTimeFormatPartTypes) => partes.find((parte) => parte.type === tipo)?.value ?? "";
  return `${ler("day")}/${ler("month")}, ${ler("hour")}:${ler("minute")}`;
}

function iniciais(nome: string): string {
  const partes = nome.trim().split(/\s+/).slice(0, 2);
  return partes.map((parte) => parte.charAt(0).toLocaleUpperCase("pt-BR")).join("") || "?";
}

/** Convites que ainda não viraram acesso, mais o pedido de quem já não consegue abrir o link. */
export function convitesNaAba(invites: readonly Invite[]): Invite[] {
  return invites
    .filter((invite) => invite.status === "pending" || (invite.renewal_requested === true && invite.status !== "replaced"))
    .slice()
    .sort((a, b) => (a.nome || a.email).localeCompare(b.nome || b.email, "pt-BR"));
}

export function ConvitesPendentes({
  invites,
  nomes,
  acoes,
  agora = new Date(),
}: {
  invites: readonly Invite[];
  nomes: ReadonlyMap<string, string>;
  acoes: AcoesDasPessoas;
  agora?: Date;
}) {
  const linhas = convitesNaAba(invites);
  if (!linhas.length) {
    return (
      <p role="status" className="rounded-lg border border-border bg-card px-5 py-12 text-center text-sm font-bold text-muted-foreground">
        Nenhum convite pendente
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <p className="rounded-lg border border-info-soft-border bg-info-soft px-4 py-3 text-sm font-semibold text-info-soft-foreground">
        Cada link de convite vale 72 h e funciona uma única vez. Reenviar gera um novo link válido por 72 h e invalida o anterior na hora.
      </p>
      <div className="overflow-hidden rounded-lg border border-border bg-card">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border bg-muted/40 text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="px-5 py-3 font-extrabold">Pessoa</th>
              <th className="px-3 py-3 font-extrabold">Perfil</th>
              <th className="px-3 py-3 font-extrabold">Validade do convite</th>
              <th className="px-3 py-3 font-extrabold">Enviado</th>
              <th className="px-5 py-3 text-right font-extrabold">Ações</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {linhas.map((invite) => {
              const pessoa = pessoaDoConvite(invite);
              const validade = validadeDoConvite(invite, agora);
              const cliente = invite.customer_code ? nomes.get(invite.customer_code) ?? invite.customer_code : null;
              const perfil = invite.role === "cliente" && cliente ? `${roleLabel(invite.role)} · ${cliente}` : roleLabel(invite.role);
              const pode = canManagePerson(acoes.actorRole, invite.role);
              const pendente = invite.status === "pending";
              const fila = invite.email_status === "pending" && !invite.login_preparation_pending;
              return (
                <tr key={invite.id}>
                  <td className="px-5 py-4">
                    <span className="flex items-center gap-3">
                      <span aria-hidden className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-extrabold">
                        {iniciais(pessoa.name)}
                      </span>
                      <span>
                        <span className="block font-extrabold">{pessoa.name}</span>
                        <span className="block break-all text-xs font-semibold text-muted-foreground">{invite.email}</span>
                      </span>
                    </span>
                  </td>
                  <td className="px-3 py-4 font-semibold">{perfil}</td>
                  <td className="px-3 py-4">
                    <span className="flex items-center gap-2 font-bold">
                      <span aria-hidden className={`size-2 rounded-full ${TOM[validade.tom]}`} />
                      {validade.rotulo}
                    </span>
                    {validade.detalhe ? <span className="mt-1 block text-xs font-semibold text-muted-foreground">{validade.detalhe}</span> : null}
                    {validade.percentual > 0 ? (
                      <span className="mt-2 block h-1.5 max-w-40 overflow-hidden rounded-full bg-muted">
                        <span className={`block h-full ${TOM[validade.tom]}`} style={{ width: `${validade.percentual}%` }} />
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-4 font-semibold">{enviadoEm(invite.email_requested_at)}</td>
                  <td className="px-5 py-4">
                    {pode && pendente ? (
                      <span className="flex justify-end gap-2">
                        <BotaoDeAcao
                          type="button"
                          estado="repouso"
                          variant={validade.tom === "pedido" ? "default" : "outline"}
                          rotulo="Reenviar"
                          andamento="Reenviando…"
                          bloqueado={fila || acoes.resendInvite.isPending}
                          onClick={() => acoes.setResending(pessoa)}
                        />
                        <Button type="button" variant="ghost" onClick={() => acoes.cancelarConvite(pessoa)}>
                          Cancelar
                        </Button>
                      </span>
                    ) : (
                      <span className="block text-right text-xs font-semibold text-muted-foreground">Convide de novo em Convidar pessoa.</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
