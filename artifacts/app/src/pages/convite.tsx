import { isSignInWithEmailLink, signInWithEmailAndPassword, signInWithEmailLink, signOut } from "firebase/auth";
import { httpsCallable } from "firebase/functions";
import { Check, Clock, Eye, EyeOff, Mail } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useLocation } from "wouter";

import { AuthShell } from "@/components/auth-shell";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { BotaoDeAcao } from "@/components/ui/botao-de-acao";
import { Button } from "@/components/ui/button";
import { CarregandoNaRegiao } from "@/components/ui/carregando-na-regiao";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAppUser } from "@/lib/auth";
import {
  conviteEncerrado,
  conviteLido,
  destinoDoConvite,
  mensagemDoConvite,
  nomeDoAceite,
  perfilDoConvite,
  primeiroNome,
  type ConviteEncerrado,
  type ConviteLido,
} from "@/lib/convite";
import { firebaseApp, firebaseAuth, firebaseConfigError } from "@/lib/firebase";
import { functionsDoApp } from "@/lib/firebase-functions";
import { lugarPadraoDoFoco, segurarOFocoQueSai } from "@/lib/foco-de-volta";
import { REGRAS_DA_SENHA, regrasDaSenha, senhaPronta } from "@/lib/senha-do-convite";

const CHAVE_EMAIL = "dute.emailDoConvite";

/**
 * Convite por link mágico: o e-mail abre esta tela já com o endereço
 * confirmado. A pessoa só cria a senha. O aceite é do servidor.
 */

export type TelaDoConvite =
  | { tela: "carregando" }
  | { tela: "invalido"; motivo: "sem_link" | "desconhecido" }
  | { tela: "encerrado"; convite: ConviteEncerrado; pedido: boolean }
  | { tela: "outra_conta"; email: string }
  | { tela: "confirmar_email"; convite: ConviteLido; email: string }
  | { tela: "sem_magico"; convite: ConviteLido }
  | { tela: "link_gasto"; convite: ConviteLido; enviado: boolean }
  | { tela: "senha"; convite: ConviteLido; senha: string; confirmacao: string; mostrar: boolean; mostrarConfirmacao: boolean; tentativa: boolean }
  | { tela: "sucesso"; convite: ConviteLido };

export type AcaoDoConviteComEspera = "salvar" | "confirmarEmail" | "pedir" | "sairDaOutraConta" | "enviarLink";

export type AcoesDoConvite = {
  lerDeNovo: () => void;
  senha: (valor: string) => void;
  confirmacao: (valor: string) => void;
  mostrar: () => void;
  mostrarConfirmacao: () => void;
  salvar: () => void;
  email: (valor: string) => void;
  confirmarEmail: () => void;
  pedir: () => void;
  enviarLink: () => void;
  sairDaOutraConta: () => void;
  voltarAoLogin: () => void;
  voltarAoSistema: () => void;
  ir: () => void;
};

function TrocaDeTela({ children }: { children: ReactNode }) {
  const raiz = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const elemento = raiz.current;
    return () => {
      if (elemento) segurarOFocoQueSai(elemento, () => lugarPadraoDoFoco(elemento.ownerDocument));
    };
  }, []);
  return <div ref={raiz}>{children}</div>;
}

function Erro({ erro }: { erro: string | null }) {
  return erro ? (
    <Alert variant="destructive">
      <AlertDescription>{erro}</AlertDescription>
    </Alert>
  ) : null;
}

function situacaoEncerrada(convite: ConviteEncerrado): string {
  if (convite.status === "used") return "Já foi usado";
  if (convite.status === "revoked") return "Cancelado";
  if (!convite.expires_at) return "Vencido";
  const data = new Date(convite.expires_at);
  if (Number.isNaN(data.getTime())) return "Vencido";
  const partes = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(data);
  const ler = (tipo: Intl.DateTimeFormatPartTypes) => partes.find((parte) => parte.type === tipo)?.value ?? "";
  return `Vencido em ${ler("day")}/${ler("month")}, ${ler("hour")}:${ler("minute")}`;
}

function CampoSenha({
  id,
  rotulo,
  valor,
  mostrar,
  onValor,
  onMostrar,
}: {
  id: string;
  rotulo: string;
  valor: string;
  mostrar: boolean;
  onValor: (valor: string) => void;
  onMostrar: () => void;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{rotulo}</Label>
      <div className="relative">
        <Input
          id={id}
          type={mostrar ? "text" : "password"}
          autoComplete="new-password"
          value={valor}
          onChange={(event) => onValor(event.target.value)}
          className="pr-11"
        />
        <button
          type="button"
          className="auth-olho absolute right-3 top-1/2 -translate-y-1/2"
          aria-label={mostrar ? `Ocultar ${rotulo.toLowerCase()}` : `Mostrar ${rotulo.toLowerCase()}`}
          onClick={onMostrar}
        >
          {mostrar ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
        </button>
      </div>
    </div>
  );
}

export function ConviteView({
  estado,
  erro,
  ocupado,
  acoes,
}: {
  estado: TelaDoConvite;
  erro: string | null;
  ocupado: boolean | AcaoDoConviteComEspera;
  acoes: AcoesDoConvite;
}) {
  const emAndamento = (acao: AcaoDoConviteComEspera) => (ocupado === true || ocupado === acao ? "andamento" : "repouso");
  const travado = Boolean(ocupado);

  if (estado.tela === "carregando") {
    return (
      <AuthShell title="Validando convite" fonteOutfit>
        <TrocaDeTela key="carregando">
          <CarregandoNaRegiao rotulo="Conferindo seu convite…" onTentar={acoes.lerDeNovo} className="justify-center" />
        </TrocaDeTela>
      </AuthShell>
    );
  }

  if (estado.tela === "invalido") {
    return (
      <AuthShell title="Convite necessário" fonteOutfit>
        <TrocaDeTela key="invalido">
          <div className="space-y-4">
            <Alert variant="destructive">
              <AlertDescription>
                {estado.motivo === "sem_link" ? "Este cadastro só funciona por link de convite." : "Convite inválido ou não encontrado."}
              </AlertDescription>
            </Alert>
            <Button type="button" variant="outline" className="w-full" onClick={acoes.voltarAoLogin}>
              Voltar para login
            </Button>
          </div>
        </TrocaDeTela>
      </AuthShell>
    );
  }

  if (estado.tela === "outra_conta") {
    return (
      <AuthShell title="Você já está conectado" subtitle="Saia desta conta para abrir o convite sem misturar os acessos." fonteOutfit>
        <TrocaDeTela key="outra_conta">
          <div className="space-y-4">
            <p className="break-all font-semibold">{estado.email}</p>
            <Erro erro={erro} />
            <BotaoDeAcao
              className="w-full"
              estado={emAndamento("sairDaOutraConta")}
              rotulo="Sair e continuar com o convite"
              andamento="Saindo…"
              onClick={acoes.sairDaOutraConta}
            />
            <Button type="button" variant="outline" className="w-full" onClick={acoes.voltarAoSistema}>
              Voltar ao sistema
            </Button>
          </div>
        </TrocaDeTela>
      </AuthShell>
    );
  }

  if (estado.tela === "encerrado") {
    const { convite } = estado;
    return (
      <AuthShell title="Este convite expirou ou já foi usado" subtitle="Por segurança, os links de convite valem por 72 horas e podem ser usados apenas uma vez." fonteOutfit>
        <TrocaDeTela key="encerrado">
          <div className="space-y-4">
            <span aria-hidden className="inline-flex size-11 items-center justify-center rounded-lg bg-warning-soft text-warning-soft-foreground">
              <Clock className="size-5" />
            </span>
            <dl className="space-y-2 text-sm">
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-[var(--auth-muted)]">Convite para</dt>
                <dd className="break-all text-right font-semibold">{convite.email}</dd>
              </div>
              {convite.cliente ? (
                <div className="flex items-baseline justify-between gap-4">
                  <dt className="text-[var(--auth-muted)]">Cliente</dt>
                  <dd className="text-right font-semibold">{convite.cliente}</dd>
                </div>
              ) : null}
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-[var(--auth-muted)]">Situação</dt>
                <dd className="text-right font-semibold text-warning-soft-foreground">{situacaoEncerrada(convite)}</dd>
              </div>
            </dl>
            <Erro erro={erro} />
            {estado.pedido ? (
              <p role="status" className="text-sm font-semibold">Avisamos a Dutelog. O novo link sai quando alguém da equipe reenviar.</p>
            ) : (
              <BotaoDeAcao
                type="button"
                className="w-full"
                estado={emAndamento("pedir")}
                rotulo="Pedir novo convite"
                andamento="Pedindo…"
                bloqueado={travado && emAndamento("pedir") === "repouso"}
                onClick={acoes.pedir}
              />
            )}
            <p className="text-sm text-[var(--auth-muted)]">
              Avisaremos o administrador da Dutelog para enviar um novo link para {convite.email}.
            </p>
            <button type="button" className="w-full text-sm font-medium text-[var(--auth-accent)] hover:underline" onClick={acoes.voltarAoLogin}>
              Já tenho conta? Ir para o login
            </button>
          </div>
        </TrocaDeTela>
      </AuthShell>
    );
  }

  if (estado.tela === "confirmar_email") {
    return (
      <AuthShell
        title="Confirme seu e-mail para continuar"
        subtitle="Você abriu o convite em outro aparelho ou navegador. Digite o e-mail que recebeu o convite para validar seu acesso."
        fonteOutfit
      >
        <TrocaDeTela key="confirmar_email">
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              acoes.confirmarEmail();
            }}
          >
            <span aria-hidden className="inline-flex size-11 items-center justify-center rounded-lg bg-info-soft text-info-soft-foreground">
              <Mail className="size-5" />
            </span>
            <div className="space-y-2">
              <Label htmlFor="convite-confirmar-email">E-mail do convite</Label>
              <Input
                id="convite-confirmar-email"
                type="email"
                autoComplete="email"
                value={estado.email}
                onChange={(event) => acoes.email(event.target.value)}
                required
              />
            </div>
            <Erro erro={erro} />
            <BotaoDeAcao
              type="submit"
              className="w-full"
              estado={emAndamento("confirmarEmail")}
              rotulo="Continuar para criar senha"
              andamento="Entrando…"
              bloqueado={Boolean(firebaseConfigError)}
            />
            <p className="text-sm text-[var(--auth-muted)]">Só quem tem o link e sabe o e-mail do convite segue adiante. Você não vai receber outro e-mail.</p>
          </form>
        </TrocaDeTela>
      </AuthShell>
    );
  }

  if (estado.tela === "link_gasto") {
    return (
      <AuthShell
        title="Este link de acesso já não abre"
        subtitle="Ele expirou ou já foi aberto. O convite continua válido por até 72 horas."
        fonteOutfit
      >
        <TrocaDeTela key="link_gasto">
          <div className="space-y-4">
            <p className="text-sm">Peça outro link para o mesmo e-mail. O convite não muda.</p>
            <p className="break-all text-sm font-semibold">{estado.convite.email}</p>
            <Erro erro={erro} />
            {estado.enviado ? (
              <p role="status" className="text-sm font-semibold">Enviamos um novo link para {estado.convite.email}. Abra o e-mail mais recente.</p>
            ) : (
              <BotaoDeAcao
                type="button"
                className="w-full"
                estado={emAndamento("enviarLink")}
                rotulo="Enviar novo link de acesso"
                andamento="Enviando…"
                bloqueado={travado && emAndamento("enviarLink") === "repouso"}
                onClick={acoes.enviarLink}
              />
            )}
          </div>
        </TrocaDeTela>
      </AuthShell>
    );
  }

  if (estado.tela === "sem_magico") {
    return (
      <AuthShell title="Abra o link do e-mail" subtitle="Este endereço não traz o link de acesso. Use o botão do e-mail para entrar e definir a senha." fonteOutfit>
        <TrocaDeTela key="sem_magico">
          <div className="space-y-4">
            <p className="break-all text-sm font-semibold">{estado.convite.email}</p>
            <Button type="button" variant="outline" className="w-full" onClick={acoes.voltarAoLogin}>
              Voltar para login
            </Button>
          </div>
        </TrocaDeTela>
      </AuthShell>
    );
  }

  if (estado.tela === "sucesso") {
    const destino = destinoDoConvite(estado.convite);
    return (
      <AuthShell title={`Tudo pronto, ${primeiroNome(estado.convite.nome, estado.convite.email)}!`} subtitle="Sua senha foi criada e seu acesso já está ativo." fonteOutfit>
        <TrocaDeTela key="sucesso">
          <div className="space-y-4">
            <span aria-hidden className="inline-flex size-11 items-center justify-center rounded-lg bg-success-soft text-success-soft-foreground">
              <Check className="size-5" />
            </span>
            <dl className="space-y-2 text-sm">
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-[var(--auth-muted)]">E-mail</dt>
                <dd className="break-all text-right font-semibold">{estado.convite.email}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-[var(--auth-muted)]">Perfil</dt>
                <dd className="text-right font-semibold">{perfilDoConvite(estado.convite)}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-[var(--auth-muted)]">Senha</dt>
                <dd className="text-right font-semibold text-emerald-400">Criada agora</dd>
              </div>
              <div className="flex items-baseline justify-between gap-4">
                <dt className="text-[var(--auth-muted)]">E-mail confirmado</dt>
                <dd className="text-right font-semibold text-emerald-400">Pelo convite</dd>
              </div>
            </dl>
            <BotaoDeAcao type="button" className="w-full" estado="repouso" rotulo={destino.rotulo} andamento="Entrando…" onClick={acoes.ir} />
            <p className="text-center text-sm text-[var(--auth-muted)]">{destino.levando}</p>
          </div>
        </TrocaDeTela>
      </AuthShell>
    );
  }

  const { convite } = estado;
  const regras = regrasDaSenha(estado.senha, estado.confirmacao);
  const pronto = senhaPronta(estado.senha, estado.confirmacao);
  const nome = primeiroNome(convite.nome, convite.email);
  return (
    <AuthShell title={`Bem-vindo(a), ${nome}`} subtitle="Falta só criar sua senha. Seu e-mail já foi confirmado pelo próprio convite." fonteOutfit>
      <TrocaDeTela key="senha">
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            acoes.salvar();
          }}
        >
          <div className="space-y-1">
            <p className="font-semibold">{nome}</p>
            <p className="break-all text-sm text-[var(--auth-muted)]">{convite.email}</p>
            <p className="text-sm font-semibold">{perfilDoConvite(convite)}</p>
            <p className="text-sm font-semibold text-emerald-400">E-mail verificado pelo convite</p>
          </div>
          <CampoSenha id="convite-senha" rotulo="Criar senha" valor={estado.senha} mostrar={estado.mostrar} onValor={acoes.senha} onMostrar={acoes.mostrar} />
          <CampoSenha
            id="convite-confirmacao"
            rotulo="Confirmar senha"
            valor={estado.confirmacao}
            mostrar={estado.mostrarConfirmacao}
            onValor={acoes.confirmacao}
            onMostrar={acoes.mostrarConfirmacao}
          />
          {!regras.confirma && estado.confirmacao ? <p className="text-sm font-semibold text-destructive">As senhas não conferem</p> : null}
          <div>
            <p className="text-xs font-semibold tracking-wide text-[var(--auth-muted)]">SUA SENHA PRECISA TER</p>
            <ul className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
              {REGRAS_DA_SENHA.map((regra) => {
                const ok = regras[regra.id];
                const falha = !ok && (estado.tentativa || estado.senha.length > 0 || estado.confirmacao.length > 0);
                return (
                  <li key={regra.id} className={ok ? "text-emerald-400" : falha ? "text-destructive" : "text-[var(--auth-muted)]"}>
                    <span aria-hidden>{ok ? "✓" : falha ? "✕" : "○"} </span>
                    {regra.texto}
                  </li>
                );
              })}
            </ul>
          </div>
          <Erro erro={erro} />
          <BotaoDeAcao
            type="submit"
            className="w-full"
            estado={emAndamento("salvar")}
            rotulo="Salvar senha e entrar"
            andamento="Salvando…"
            bloqueado={!pronto || Boolean(firebaseConfigError) || (travado && emAndamento("salvar") === "repouso")}
          />
          {!pronto ? <p className="text-center text-sm text-[var(--auth-muted)]">O botão libera quando todos os itens ficarem verdes.</p> : null}
        </form>
      </TrocaDeTela>
    </AuthShell>
  );
}

function lerGuardado(): string {
  try {
    return localStorage.getItem(CHAVE_EMAIL)?.trim().toLowerCase() ?? "";
  } catch {
    return "";
  }
}

function guardarEmail(email: string) {
  try {
    localStorage.setItem(CHAVE_EMAIL, email);
  } catch {
    // Aba privada: a pessoa confirma o e-mail de novo se a página recarregar.
  }
}

async function lerConvite(token: string): Promise<unknown> {
  if (!firebaseApp) return null;
  const procurar = httpsCallable<{ token: string }, unknown>(functionsDoApp(firebaseApp), "lookupInvite");
  return (await procurar({ token })).data;
}

async function aceitarNoServidor(token: string, nome: string, senha: string): Promise<{ role?: string }> {
  if (!firebaseApp) throw new Error("Firebase não configurado.");
  const aceitar = httpsCallable<{ token: string; nome: string; senha: string }, { role?: string }>(functionsDoApp(firebaseApp), "acceptInvite");
  const { data } = await aceitar({ token, nome, senha });
  return data ?? {};
}

function linkDeAcessoGasto(erro: unknown): boolean {
  const codigo = (erro as { code?: unknown } | null)?.code;
  return codigo === "auth/invalid-action-code" || codigo === "auth/expired-action-code";
}

async function pedirNovo(token: string): Promise<void> {
  if (!firebaseApp) throw new Error("Firebase não configurado.");
  const pedir = httpsCallable<{ token: string }, { ok?: boolean }>(functionsDoApp(firebaseApp), "requestInviteRenewal");
  const { data } = await pedir({ token });
  if (data?.ok !== true) throw new Error("Resposta inválida.");
}

async function enviarLinkDeAcesso(token: string): Promise<void> {
  if (!firebaseApp) throw new Error("Firebase não configurado.");
  const enviar = httpsCallable<{ token: string }, { ok?: boolean }>(functionsDoApp(firebaseApp), "sendInviteAccessLink");
  const { data } = await enviar({ token });
  if (data?.ok !== true) throw new Error("Resposta inválida.");
}

type Leitura = "carregando" | "sem_link" | "invalido" | { tipo: "aberto"; convite: ConviteLido } | { tipo: "encerrado"; convite: ConviteEncerrado };

export default function ConvitePage() {
  const [, setLocation] = useLocation();
  const { user, firebaseUser, isLoaded } = useAppUser();
  const [token] = useState(() => new URLSearchParams(window.location.search).get("invite")?.trim() ?? "");
  const [leitura, setLeitura] = useState<Leitura>(token ? "carregando" : "sem_link");
  const [passo, setPasso] = useState<"auto" | "confirmar" | "senha" | "sucesso" | "sem_magico" | "entrando" | "link_gasto">("auto");
  const [senha, setSenha] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [mostrar, setMostrar] = useState(false);
  const [mostrarConfirmacao, setMostrarConfirmacao] = useState(false);
  const [tentativa, setTentativa] = useState(false);
  const [emailDigitado, setEmailDigitado] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<AcaoDoConviteComEspera | false>(false);
  const [pedido, setPedido] = useState(false);
  const [linkEnviado, setLinkEnviado] = useState(false);
  const [leituraPedida, setLeituraPedida] = useState(0);
  const emAndamento = useRef(false);

  const convite = leitura && typeof leitura === "object" && leitura.tipo === "aberto" ? leitura.convite : null;
  const encerrado = leitura && typeof leitura === "object" && leitura.tipo === "encerrado" ? leitura.convite : null;

  useEffect(() => {
    if (!token) return;
    let ativo = true;
    lerConvite(token)
      .then((dados) => {
        if (!ativo) return;
        const aberto = conviteLido(token, dados);
        if (aberto) {
          setLeitura({ tipo: "aberto", convite: aberto });
          return;
        }
        const fechado = conviteEncerrado(token, dados);
        setLeitura(fechado ? { tipo: "encerrado", convite: fechado } : "invalido");
      })
      .catch(() => {
        if (ativo) setLeitura("invalido");
      });
    return () => {
      ativo = false;
    };
  }, [token, leituraPedida]);

  const emailDaSessao = (user?.primaryEmailAddress.emailAddress ?? firebaseUser?.email ?? "").toLowerCase();
  const outraConta = Boolean(convite && emailDaSessao && emailDaSessao !== convite.email);

  async function entrarComLink(email: string) {
    if (!firebaseAuth) throw new Error("Firebase não configurado.");
    await signInWithEmailLink(firebaseAuth, email, window.location.href);
    guardarEmail(email);
    const usuario = firebaseAuth.currentUser;
    if (usuario) await usuario.getIdToken(true);
  }

  useEffect(() => {
    if (!convite || !isLoaded || passo !== "auto" || emAndamento.current || outraConta) return;
    if (firebaseUser?.emailVerified && firebaseUser.email?.toLowerCase() === convite.email) {
      setPasso("senha");
      return;
    }
    if (!firebaseAuth || !isSignInWithEmailLink(firebaseAuth, window.location.href)) {
      setPasso("sem_magico");
      return;
    }
    const guardado = lerGuardado();
    if (guardado !== convite.email) {
      setPasso("confirmar");
      return;
    }
    emAndamento.current = true;
    setPasso("entrando");
    void entrarComLink(convite.email)
      .then(() => setPasso("senha"))
      .catch((falha) => {
        if (linkDeAcessoGasto(falha)) {
          setErro(null);
          setPasso("link_gasto");
          return;
        }
        setErro(mensagemDoConvite(falha));
        setPasso("confirmar");
      })
      .finally(() => {
        emAndamento.current = false;
      });
  }, [convite, firebaseUser, isLoaded, outraConta, passo]);

  useEffect(() => {
    if (passo !== "sucesso" || !convite) return;
    const destino = destinoDoConvite(convite).href;
    const id = window.setTimeout(() => setLocation(destino), 3000);
    return () => window.clearTimeout(id);
  }, [convite, passo, setLocation]);

  async function executar(qual: AcaoDoConviteComEspera, acao: () => Promise<void>) {
    emAndamento.current = true;
    setOcupado(qual);
    setErro(null);
    try {
      await acao();
    } catch (falha) {
      setErro(mensagemDoConvite(falha));
    } finally {
      emAndamento.current = false;
      setOcupado(false);
    }
  }

  async function salvarSenha() {
    if (!convite || !firebaseAuth || !senhaPronta(senha, confirmacao)) {
      setTentativa(true);
      return;
    }
    const usuario = firebaseAuth.currentUser;
    if (!usuario) return;
    await aceitarNoServidor(convite.token, nomeDoAceite("", usuario.displayName, convite), senha);
    await signInWithEmailAndPassword(firebaseAuth, convite.email, senha);
    setPasso("sucesso");
  }

  const acoes: AcoesDoConvite = {
    lerDeNovo: () => setLeituraPedida((atual) => atual + 1),
    senha: setSenha,
    confirmacao: setConfirmacao,
    mostrar: () => setMostrar((atual) => !atual),
    mostrarConfirmacao: () => setMostrarConfirmacao((atual) => !atual),
    salvar: () => {
      const usuario = firebaseAuth?.currentUser;
      if (!usuario || !convite) return;
      if (!senhaPronta(senha, confirmacao)) {
        setTentativa(true);
        return;
      }
      void executar("salvar", () => salvarSenha());
    },
    email: setEmailDigitado,
    confirmarEmail: () =>
      void executar("confirmarEmail", async () => {
        if (!convite) return;
        const digitado = emailDigitado.trim().toLowerCase();
        if (digitado !== convite.email) throw Object.assign(new Error("Este não é o e-mail do convite."), { code: "functions/invalid-argument" });
        try {
          await entrarComLink(digitado);
        } catch (falha) {
          if (linkDeAcessoGasto(falha)) {
            setPasso("link_gasto");
            return;
          }
          throw falha;
        }
        setPasso("senha");
      }),
    enviarLink: () =>
      void executar("enviarLink", async () => {
        if (!convite) return;
        await enviarLinkDeAcesso(convite.token);
        setLinkEnviado(true);
      }),
    pedir: () =>
      void executar("pedir", async () => {
        if (!encerrado) return;
        await pedirNovo(encerrado.token);
        setPedido(true);
      }),
    sairDaOutraConta: () =>
      void executar("sairDaOutraConta", async () => {
        if (firebaseAuth) await signOut(firebaseAuth);
        setPasso("auto");
      }),
    voltarAoLogin: () => setLocation("/sign-in"),
    voltarAoSistema: () => setLocation("/"),
    ir: () => {
      if (convite) setLocation(destinoDoConvite(convite).href);
    },
  };

  const estado: TelaDoConvite =
    !isLoaded || leitura === "carregando" || passo === "entrando"
      ? { tela: "carregando" }
      : leitura === "sem_link" || leitura === "invalido"
        ? { tela: "invalido", motivo: leitura === "sem_link" ? "sem_link" : "desconhecido" }
        : encerrado
          ? { tela: "encerrado", convite: encerrado, pedido }
          : !convite
            ? { tela: "invalido", motivo: "desconhecido" }
            : outraConta
              ? { tela: "outra_conta", email: emailDaSessao }
              : passo === "sucesso"
                ? { tela: "sucesso", convite }
                : passo === "senha"
                  ? { tela: "senha", convite, senha, confirmacao, mostrar, mostrarConfirmacao, tentativa }
                  : passo === "confirmar"
                    ? { tela: "confirmar_email", convite, email: emailDigitado }
                    : passo === "sem_magico"
                      ? { tela: "sem_magico", convite }
                      : passo === "link_gasto"
                        ? { tela: "link_gasto", convite, enviado: linkEnviado }
                        : { tela: "carregando" };

  return <ConviteView estado={estado} erro={erro} ocupado={ocupado} acoes={acoes} />;
}
