import { useEffect, useState, type ReactNode } from "react";
import { MESES_PAGAMENTO, TIPOS_PAGAMENTO, TIPOS_REAJUSTE, TIPOS_RENOVACAO } from "@workspace/dominio";
import { Plus, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogCancelar,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { CadastroComercial } from "@/lib/comercial/clientes";
import {
  ADITIVOS_COM_VIGENCIA,
  REGIMES_COBRANCA,
  ROTULO_DA_AUTORIZACAO,
  ROTULO_DA_RENOVACAO,
  ROTULO_DO_ADITIVO,
  ROTULO_DO_NUMERO,
  ROTULO_DO_PAGAMENTO,
  ROTULO_DO_REAJUSTE,
  ROTULO_DO_REGIME,
  TIPOS_ADITIVO,
  TIPOS_AUTORIZACAO,
  TIPOS_NUMERO_CONTRATO,
  aditivoDoForm,
  contratoDoForm,
  problemasDoAditivo,
  soDigitos,
  formDoContrato,
  formNovoAditivo,
  periodoDaTabela,
  proximaFaixa,
  type Aditivo,
  type AditivoDados,
  type Contrato,
  type ContratoDados,
  type FormAditivo,
  type FormContrato,
  type TabelaDoContrato,
} from "@/lib/comercial/contratos";
import { BotaoDeAcao } from "@/components/ui/botao-de-acao";

import { CampoData, focarCampo } from "./campo-data";

/**
 * Diálogos da aba Contratos: Registrar aditivo (recordAditivo) e Novo
 * contrato / Editar (saveContract). Cada um só monta e confere o formulário
 * (as mesmas regras da callable, que confere de novo); a gravação, com a
 * chave de idempotência e o estado esperado, é da página. Os diálogos abrem
 * fora do contêiner da tela (portal), então levam a classe .v3.
 */

const CAMPO_SELECT =
  "flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-sm focus-visible:border-primary focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring/25 disabled:opacity-50";

type BaseProps = {
  aberto: boolean;
  ocupado: boolean;
  erro: string | null;
  onCancelar: () => void;
};

function Campo({ id, rotulo, children, className }: { id: string; rotulo: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={className ? `min-w-0 space-y-1.5 ${className}` : "min-w-0 space-y-1.5"}>
      <Label htmlFor={id}>{rotulo}</Label>
      {children}
    </div>
  );
}

function Asterisco() {
  return <span aria-hidden="true"> *</span>;
}

/**
 * Grupo do formulário. Os de uso raro começam recolhidos; `forcar` abre
 * quando a validação aponta um campo lá dentro.
 */
function Grupo({
  titulo,
  children,
  opcional = false,
  forcar = false,
}: {
  titulo: string;
  children: ReactNode;
  opcional?: boolean;
  forcar?: boolean;
}) {
  const [aberto, setAberto] = useState(!opcional);
  useEffect(() => {
    if (forcar) setAberto(true);
  }, [forcar]);
  if (!opcional) {
    return (
      <fieldset className="grid gap-3 rounded-lg border border-border p-4">
        <legend className="px-1 text-xs font-extrabold uppercase tracking-wider text-muted-foreground">{titulo}</legend>
        {children}
      </fieldset>
    );
  }
  return (
    <fieldset className="rounded-lg border border-border">
      <legend className="px-1">
        <button
          type="button"
          className="inline-flex min-h-11 items-center px-1 text-xs font-extrabold uppercase tracking-wider text-muted-foreground"
          aria-expanded={aberto}
          onClick={() => setAberto((atual) => !atual)}
        >
          {titulo}
        </button>
      </legend>
      <div className={aberto ? "grid gap-3 p-4 pt-0" : "hidden"}>{children}</div>
    </fieldset>
  );
}

function grupoDoCampo(campo: string | undefined): string | null {
  if (!campo) return null;
  if (campo.startsWith("contrato-numero")) return "numeros";
  if (campo === "contrato-objeto") return "objeto";
  if (campo.startsWith("contrato-aviso") || campo.startsWith("contrato-oposicao") || campo.startsWith("contrato-indice") || campo.startsWith("contrato-data-base") || campo.startsWith("contrato-renovacao") || campo.startsWith("contrato-reajuste")) {
    return "renovacao";
  }
  if (campo.startsWith("contrato-servico") || campo === "contrato-regime" || campo === "contrato-codigo" || campo === "contrato-autorizacao" || campo === "contrato-prazo-perda") {
    return "cobranca";
  }
  if (campo.startsWith("contrato-impostos")) return "impostos";
  if (campo.startsWith("contrato-doc")) return "documentos";
  return null;
}

function Erro({ erro }: { erro: string | null }) {
  if (!erro) return null;
  return (
    <p role="alert" className="rounded-md border border-destructive-soft-border bg-destructive-soft px-3 py-2 text-sm font-semibold text-destructive-soft-foreground">
      {erro}
    </p>
  );
}

function Escolha<T extends string>({
  id,
  valor,
  opcoes,
  rotulos,
  onChange,
  disabled,
  vazio,
}: {
  id: string;
  valor: T | "";
  opcoes: readonly T[];
  rotulos: Record<T, string>;
  onChange: (valor: T) => void;
  disabled?: boolean;
  vazio?: string;
}) {
  return (
    <select id={id} value={valor} onChange={(event) => onChange(event.target.value as T)} disabled={disabled} className={CAMPO_SELECT}>
      {vazio !== undefined ? <option value="">{vazio}</option> : null}
      {opcoes.map((opcao) => (
        <option key={opcao} value={opcao}>
          {rotulos[opcao]}
        </option>
      ))}
    </select>
  );
}

function Remover({ rotulo, onClick, disabled }: { rotulo: string; onClick: () => void; disabled: boolean }) {
  return (
    <Button type="button" variant="ghost" size="icon" aria-label={rotulo} onClick={onClick} disabled={disabled} className="shrink-0">
      <X aria-hidden="true" />
    </Button>
  );
}

function Adicionar({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled: boolean }) {
  return (
    <Button type="button" variant="outline" size="sm" onClick={onClick} disabled={disabled} className="justify-self-start">
      <Plus aria-hidden="true" />
      {children}
    </Button>
  );
}

function Rodape({ ocupado, rotulo, andamento, onCancelar }: { ocupado: boolean; rotulo: string; andamento: string; onCancelar: () => void }) {
  return (
    <DialogFooter className="gap-2">
      <DialogCancelar onClick={onCancelar} />
      <BotaoDeAcao type="submit" estado={ocupado ? "andamento" : "repouso"} bloqueado={ocupado} rotulo={rotulo} andamento={andamento} />
    </DialogFooter>
  );
}

// --- Registrar aditivo -----------------------------------------------------------------

/**
 * `contrato` e `aditivos` são os de quando o diálogo abriu (a página os
 * guarda). O número não vem preenchido: a pessoa digita, e o servidor
 * recusa o que já está no histórico.
 */
export function RegistrarAditivoDialog({
  aberto,
  ocupado,
  erro,
  onCancelar,
  contrato,
  aditivos,
  tabelas,
  onSalvar,
}: BaseProps & {
  contrato: Contrato | null;
  aditivos: Aditivo[];
  tabelas: TabelaDoContrato[];
  onSalvar: (aditivo: AditivoDados) => void;
}) {
  const [form, setForm] = useState<FormAditivo | null>(null);
  const [problema, setProblema] = useState<string | null>(null);
  const [mostrarErros, setMostrarErros] = useState(false);
  useEffect(() => {
    if (aberto && contrato) {
      setForm(formNovoAditivo(contrato, aditivos));
      setProblema(null);
      setMostrarErros(false);
    }
  }, [aberto, contrato, aditivos]);
  const achados = form && mostrarErros ? problemasDoAditivo(form, aditivos) : [];
  const erroDo = (campo: string) => achados.some((item) => item.campo === campo);
  useEffect(() => {
    if (mostrarErros && achados[0]) focarCampo(achados[0].campo);
  }, [mostrarErros, achados[0]?.campo]);
  if (!contrato || !form) return null;
  const muda = (campo: keyof FormAditivo) => (event: { target: { value: string } }) =>
    setForm((atual) => (atual ? { ...atual, [campo]: event.target.value } : atual));
  const comVigencia = ADITIVOS_COM_VIGENCIA.includes(form.tipo);
  const borda = (campo: string) => (erroDo(campo) ? "border-destructive" : undefined);

  return (
    <Dialog open={aberto} ocupado={ocupado} onOpenChange={(open) => (!open ? onCancelar() : undefined)}>
      <DialogContent className="v3 max-h-[90dvh] max-w-lg overflow-y-auto">
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (ocupado) return;
            const conferido = aditivoDoForm(form, aditivos);
            setMostrarErros(true);
            setProblema(conferido.ok ? null : conferido.problema);
            if (conferido.ok) onSalvar(conferido.valor);
          }}
        >
          <DialogHeader className="sticky top-0 z-10 bg-card pb-1">
            <DialogTitle>{`Registrar aditivo ${contrato.dados.nome}`}</DialogTitle>
            <DialogDescription>{contrato.dados.nome}</DialogDescription>
          </DialogHeader>
          <Erro erro={mostrarErros ? problema ?? erro : erro} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Campo id="aditivo-numero" rotulo="Número">
              <Input
                id="aditivo-numero"
                value={form.numero}
                onChange={(evento) => setForm((atual) => (atual ? { ...atual, numero: soDigitos(evento.target.value, 3) } : atual))}
                inputMode="numeric"
                maxLength={3}
                required
                aria-invalid={erroDo("aditivo-numero") || undefined}
                className={borda("aditivo-numero")}
              />
            </Campo>
            <Campo id="aditivo-tipo" rotulo="Tipo">
              <Escolha
                id="aditivo-tipo"
                valor={form.tipo}
                opcoes={TIPOS_ADITIVO}
                rotulos={ROTULO_DO_ADITIVO}
                onChange={(tipo) => setForm((atual) => (atual ? { ...atual, tipo } : atual))}
                disabled={ocupado}
              />
            </Campo>
            <Campo id="aditivo-assinado" rotulo="Assinado em">
              <CampoData id="aditivo-assinado" value={form.assinadoEm} onChange={(valor) => setForm((atual) => (atual ? { ...atual, assinadoEm: valor } : atual))} disabled={ocupado} invalido={erroDo("aditivo-assinado")} />
            </Campo>
          </div>
          {comVigencia ? (
            <Grupo titulo="Vigência nova">
              <div className="grid gap-4 sm:grid-cols-2">
                <Campo id="aditivo-de" rotulo="Início">
                  <CampoData id="aditivo-de" value={form.vigenteDe} onChange={(valor) => setForm((atual) => (atual ? { ...atual, vigenteDe: valor } : atual))} disabled={ocupado} invalido={erroDo("aditivo-de")} />
                </Campo>
                <Campo id="aditivo-ate" rotulo="Fim">
                  <CampoData id="aditivo-ate" value={form.vigenteAte} onChange={(valor) => setForm((atual) => (atual ? { ...atual, vigenteAte: valor } : atual))} disabled={ocupado} invalido={erroDo("aditivo-ate")} />
                </Campo>
              </div>
            </Grupo>
          ) : null}
          {form.tipo === "preco" ? (
            <Grupo titulo="Tabelas de preço">
              {tabelas.length ? (
                tabelas.map((tabela) => {
                  const id = `aditivo-tabela-${tabela.id}`;
                  const marcada = form.tabelaIds.includes(tabela.id);
                  return (
                    <div key={tabela.id} className="flex items-center gap-2.5">
                      <Checkbox
                        id={id}
                        checked={marcada}
                        onCheckedChange={(checked) =>
                          setForm((atual) =>
                            atual
                              ? {
                                  ...atual,
                                  tabelaIds: checked
                                    ? [...atual.tabelaIds, tabela.id]
                                    : atual.tabelaIds.filter((item) => item !== tabela.id),
                                }
                              : atual,
                          )
                        }
                      />
                      <Label htmlFor={id} className="font-semibold">
                        {[tabela.nome, tabela.variante, periodoDaTabela(tabela)].filter(Boolean).join(" · ")}
                      </Label>
                    </div>
                  );
                })
              ) : (
                <p className="text-sm font-semibold text-muted-foreground">Nenhuma tabela</p>
              )}
            </Grupo>
          ) : null}
          <Grupo titulo="Documento">
            <div className="grid gap-4 sm:grid-cols-2">
              <Campo id="aditivo-doc-nome" rotulo={<>Nome<Asterisco /></>}>
                <Input id="aditivo-doc-nome" value={form.documentoNome} onChange={muda("documentoNome")} maxLength={200} aria-invalid={erroDo("aditivo-doc-nome") || undefined} className={borda("aditivo-doc-nome")} />
              </Campo>
              <Campo id="aditivo-doc-ref" rotulo={<>Referência<Asterisco /></>}>
                <Input id="aditivo-doc-ref" value={form.documentoReferencia} onChange={muda("documentoReferencia")} maxLength={500} aria-invalid={erroDo("aditivo-doc-ref") || undefined} className={borda("aditivo-doc-ref")} />
              </Campo>
            </div>
          </Grupo>
          <Campo id="aditivo-observacao" rotulo="Observação">
            <Textarea id="aditivo-observacao" value={form.observacao} onChange={muda("observacao")} maxLength={2000} />
          </Campo>
          <Rodape ocupado={ocupado} rotulo="Registrar aditivo" andamento="Registrando o aditivo…" onCancelar={onCancelar} />
        </form>
      </DialogContent>
    </Dialog>
  );
}

// --- Novo contrato e Editar ----------------------------------------------------------------

const ROTULO_DO_MES: Record<(typeof MESES_PAGAMENTO)[number], string> = { mesmo: "Mesmo mês", seguinte: "Mês seguinte" };
const IMPOSTOS = ["sim", "nao"] as const;
const ROTULO_DOS_IMPOSTOS: Record<(typeof IMPOSTOS)[number], string> = { sim: "Inclusos no preço", nao: "Não inclusos" };

/**
 * Sem `contrato`, novo contrato (o cliente se escolhe entre os clientes do
 * cadastro; prospect não tem contrato). Com ele, editar: o contrato é o de
 * quando o diálogo abriu, e a página manda a edição lida junto.
 */
export function ContratoDialog({
  aberto,
  ocupado,
  erro,
  onCancelar,
  contrato,
  clientes,
  onSalvar,
}: BaseProps & { contrato: Contrato | null; clientes: CadastroComercial[]; onSalvar: (dados: ContratoDados) => void }) {
  const [form, setForm] = useState<FormContrato>(() => formDoContrato(null));
  const [problema, setProblema] = useState<string | null>(null);
  const [campoErro, setCampoErro] = useState<string | null>(null);
  const [forcados, setForcados] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (aberto) {
      setForm(formDoContrato(contrato));
      setProblema(null);
      setCampoErro(null);
      setForcados(new Set());
    }
  }, [aberto, contrato]);
  useEffect(() => {
    if (!campoErro) return;
    const grupo = grupoDoCampo(campoErro);
    if (grupo) setForcados((atual) => new Set(atual).add(grupo));
    focarCampo(campoErro);
  }, [campoErro, problema]);
  const editando = contrato !== null;
  const define = <K extends keyof FormContrato>(campo: K, valor: FormContrato[K]) => setForm((atual) => ({ ...atual, [campo]: valor }));
  const texto = (campo: keyof FormContrato) => (event: { target: { value: string } }) => define(campo, event.target.value as never);
  const dias = (campo: "avisoDias" | "oposicaoDias" | "prazoPerdaDias" | "pagamentoDias") => (event: { target: { value: string } }) =>
    define(campo, soDigitos(event.target.value) as never);
  const linha = <K extends "numeros" | "regimes" | "documentos" | "faixas">(campo: K, index: number, mudanca: Partial<FormContrato[K][number]>) =>
    setForm((atual) => ({
      ...atual,
      [campo]: (atual[campo] as Array<FormContrato[K][number]>).map((item, posicao) => (posicao === index ? { ...item, ...mudanca } : item)),
    }));
  const tirar = (campo: "numeros" | "regimes" | "documentos" | "faixas", index: number) =>
    setForm((atual) => ({ ...atual, [campo]: (atual[campo] as unknown[]).filter((_, posicao) => posicao !== index) }));
  const opcoesDeCliente = clientes.filter((cliente) => cliente.estagio === "cliente").sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));

  return (
    <Dialog open={aberto} ocupado={ocupado} onOpenChange={(open) => (!open ? onCancelar() : undefined)}>
      <DialogContent className="v3 max-h-[90dvh] max-w-2xl overflow-y-auto">
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (ocupado) return;
            const conferido = contratoDoForm(form);
            if (!conferido.ok) {
              setProblema(conferido.problema);
              setCampoErro(conferido.campo ?? null);
              return;
            }
            setProblema(null);
            setCampoErro(null);
            onSalvar(conferido.valor);
          }}
        >
          <DialogHeader className="sticky top-0 z-10 bg-card pb-1">
            <DialogTitle>{editando ? `Editar contrato ${contrato.dados.nome}` : "Novo contrato"}</DialogTitle>
            {editando ? <DialogDescription>Edição {contrato.edicao}</DialogDescription> : null}
          </DialogHeader>
          <Erro erro={problema ?? erro} />

          <div className="grid gap-4 sm:grid-cols-2">
            <Campo id="contrato-cliente" rotulo="Cliente">
              <select
                id="contrato-cliente"
                value={form.customerCode}
                onChange={texto("customerCode")}
                disabled={editando || ocupado}
                className={CAMPO_SELECT}
              >
                <option value="">—</option>
                {editando && !opcoesDeCliente.some((cliente) => cliente.code === form.customerCode) ? (
                  <option value={form.customerCode}>{form.customerCode}</option>
                ) : null}
                {opcoesDeCliente.map((cliente) => (
                  <option key={cliente.id} value={cliente.code}>
                    {cliente.nome}
                  </option>
                ))}
              </select>
            </Campo>
            <Campo id="contrato-nome" rotulo="Nome">
              <Input id="contrato-nome" value={form.nome} onChange={texto("nome")} maxLength={160} required />
            </Campo>
          </div>

          <Grupo titulo="Números" opcional forcar={forcados.has("numeros")}>
            {form.numeros.map((numero, index) => (
              <div key={index} className="flex items-end gap-2">
                <Campo id={`contrato-numero-tipo-${index}`} rotulo="Tipo" className="w-40 shrink-0">
                  <Escolha
                    id={`contrato-numero-tipo-${index}`}
                    valor={numero.tipo}
                    opcoes={TIPOS_NUMERO_CONTRATO}
                    rotulos={ROTULO_DO_NUMERO}
                    onChange={(tipo) => linha("numeros", index, { tipo })}
                    disabled={ocupado}
                  />
                </Campo>
                <Campo id={`contrato-numero-${index}`} rotulo="Número" className="flex-1">
                  <Input
                    id={`contrato-numero-${index}`}
                    value={numero.numero}
                    onChange={(event) => linha("numeros", index, { numero: event.target.value })}
                    maxLength={80}
                  />
                </Campo>
                <Remover rotulo="Tirar número" onClick={() => tirar("numeros", index)} disabled={ocupado} />
              </div>
            ))}
            <Adicionar onClick={() => define("numeros", [...form.numeros, { tipo: "contrato", numero: "" }])} disabled={ocupado}>
              Número
            </Adicionar>
          </Grupo>

          <Grupo titulo="Objeto" opcional forcar={forcados.has("objeto")}>
          <Campo id="contrato-objeto" rotulo="Objeto">
            <Textarea id="contrato-objeto" value={form.objeto} onChange={texto("objeto")} maxLength={4000} />
          </Campo>
          </Grupo>

          <Grupo titulo="Vigência">
            <div className="grid gap-4 sm:grid-cols-2">
              <Campo id="contrato-de" rotulo="Início">
                <CampoData id="contrato-de" value={form.vigenteDe} onChange={(valor) => define("vigenteDe", valor)} disabled={ocupado} required />
              </Campo>
              <Campo id="contrato-ate" rotulo="Fim">
                <CampoData id="contrato-ate" value={form.vigenteAte} onChange={(valor) => define("vigenteAte", valor)} disabled={ocupado || form.semPrazo} />
              </Campo>
            </div>
            <div className="flex items-center gap-2.5">
              <Checkbox id="contrato-sem-prazo" checked={form.semPrazo} onCheckedChange={(checked) => define("semPrazo", checked === true)} />
              <Label htmlFor="contrato-sem-prazo" className="font-semibold">
                Prazo indeterminado
              </Label>
            </div>
          </Grupo>

          <Grupo titulo="Renovação e reajuste" opcional forcar={forcados.has("renovacao")}>
            <div className="grid gap-4 sm:grid-cols-3">
              <Campo id="contrato-renovacao" rotulo="Renovação">
                <Escolha
                  id="contrato-renovacao"
                  valor={form.renovacao}
                  opcoes={TIPOS_RENOVACAO}
                  rotulos={ROTULO_DA_RENOVACAO}
                  onChange={(renovacao) => define("renovacao", renovacao)}
                  disabled={ocupado}
                />
              </Campo>
              <Campo id="contrato-aviso" rotulo="Aviso de denúncia (dias antes do fim)">
                <Input id="contrato-aviso" value={form.avisoDias} onChange={dias("avisoDias")} inputMode="numeric" maxLength={4} />
              </Campo>
              {form.renovacao === "automatica" ? (
                <Campo id="contrato-oposicao" rotulo="Oposição (dias antes do fim)">
                  <Input id="contrato-oposicao" value={form.oposicaoDias} onChange={dias("oposicaoDias")} inputMode="numeric" maxLength={4} />
                </Campo>
              ) : null}
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <Campo id="contrato-reajuste" rotulo="Reajuste">
                <Escolha
                  id="contrato-reajuste"
                  valor={form.reajuste}
                  opcoes={TIPOS_REAJUSTE}
                  rotulos={ROTULO_DO_REAJUSTE}
                  onChange={(reajuste) => define("reajuste", reajuste)}
                  disabled={ocupado}
                />
              </Campo>
              {form.reajuste === "indice" ? (
                <>
                  <Campo id="contrato-indice" rotulo="Índice">
                    <Input id="contrato-indice" value={form.indice} onChange={texto("indice")} maxLength={40} />
                  </Campo>
                  <Campo id="contrato-data-base" rotulo="Data-base (dia/mês)">
                    <Input id="contrato-data-base" value={form.dataBase} onChange={texto("dataBase")} placeholder="01/07" maxLength={5} />
                  </Campo>
                </>
              ) : null}
            </div>
          </Grupo>

          <Grupo titulo="Cobrança" opcional forcar={forcados.has("cobranca")}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Campo id="contrato-regime" rotulo="Regime de cobrança">
                <Escolha
                  id="contrato-regime"
                  valor={form.regimePadrao}
                  opcoes={REGIMES_COBRANCA}
                  rotulos={ROTULO_DO_REGIME}
                  onChange={(regime) => define("regimePadrao", regime)}
                  disabled={ocupado}
                />
              </Campo>
              <Campo id="contrato-codigo" rotulo="Código de serviço">
                <Input id="contrato-codigo" value={form.codigoServico} onChange={texto("codigoServico")} inputMode="numeric" maxLength={5} />
              </Campo>
            </div>
            {form.regimes.map((regime, index) => (
              <div key={index} className="flex items-end gap-2">
                <Campo id={`contrato-servico-${index}`} rotulo="Serviço" className="flex-1">
                  <Input
                    id={`contrato-servico-${index}`}
                    value={regime.servico}
                    onChange={(event) => linha("regimes", index, { servico: event.target.value })}
                    maxLength={120}
                  />
                </Campo>
                <Campo id={`contrato-servico-regime-${index}`} rotulo="Regime" className="w-44 shrink-0">
                  <Escolha
                    id={`contrato-servico-regime-${index}`}
                    valor={regime.regime}
                    opcoes={REGIMES_COBRANCA}
                    rotulos={ROTULO_DO_REGIME}
                    onChange={(valor) => linha("regimes", index, { regime: valor })}
                    disabled={ocupado}
                  />
                </Campo>
                <Remover rotulo="Tirar serviço" onClick={() => tirar("regimes", index)} disabled={ocupado} />
              </div>
            ))}
            <Adicionar
              onClick={() => define("regimes", [...form.regimes, { servico: "", regime: form.regimePadrao }])}
              disabled={ocupado}
            >
              Regime por serviço
            </Adicionar>
            <div className="grid gap-4 sm:grid-cols-2">
              <Campo id="contrato-autorizacao" rotulo="Autorização de faturamento">
                <Escolha
                  id="contrato-autorizacao"
                  valor={form.autorizacao}
                  opcoes={TIPOS_AUTORIZACAO}
                  rotulos={ROTULO_DA_AUTORIZACAO}
                  onChange={(autorizacao) => define("autorizacao", autorizacao)}
                  disabled={ocupado}
                />
              </Campo>
              <Campo id="contrato-prazo-perda" rotulo="Prazo de perda (dias)">
                <Input id="contrato-prazo-perda" value={form.prazoPerdaDias} onChange={dias("prazoPerdaDias")} inputMode="numeric" maxLength={4} />
              </Campo>
            </div>
          </Grupo>

          <Grupo titulo="Pagamento">
            <Campo id="contrato-pagamento" rotulo="Regra">
              <Escolha
                id="contrato-pagamento"
                valor={form.pagamento}
                opcoes={TIPOS_PAGAMENTO}
                rotulos={ROTULO_DO_PAGAMENTO}
                onChange={(pagamento) => define("pagamento", pagamento)}
                disabled={ocupado}
              />
            </Campo>
            {form.pagamento === "faixas_do_dia_da_nf" ? (
              <>
                {form.faixas.map((faixa, index) => (
                  <div key={index} className="flex flex-wrap items-end gap-2">
                    <Campo id={`contrato-faixa-de-${index}`} rotulo="NF do dia" className="w-20">
                      <Input id={`contrato-faixa-de-${index}`} value={faixa.de} onChange={(event) => linha("faixas", index, { de: soDigitos(event.target.value, 2) })} inputMode="numeric" maxLength={2} />
                    </Campo>
                    <Campo id={`contrato-faixa-ate-${index}`} rotulo="ao dia" className="w-20">
                      <Input id={`contrato-faixa-ate-${index}`} value={faixa.ate} onChange={(event) => linha("faixas", index, { ate: soDigitos(event.target.value, 2) })} inputMode="numeric" maxLength={2} />
                    </Campo>
                    <Campo id={`contrato-faixa-dia-${index}`} rotulo="Paga dia" className="w-20">
                      <Input id={`contrato-faixa-dia-${index}`} value={faixa.dia} onChange={(event) => linha("faixas", index, { dia: soDigitos(event.target.value, 2) })} inputMode="numeric" maxLength={2} />
                    </Campo>
                    <Campo id={`contrato-faixa-mes-${index}`} rotulo="Mês" className="w-40">
                      <Escolha
                        id={`contrato-faixa-mes-${index}`}
                        valor={faixa.mes}
                        opcoes={MESES_PAGAMENTO}
                        rotulos={ROTULO_DO_MES}
                        onChange={(mes) => linha("faixas", index, { mes })}
                        disabled={ocupado}
                      />
                    </Campo>
                    <Remover rotulo="Tirar faixa" onClick={() => tirar("faixas", index)} disabled={ocupado} />
                  </div>
                ))}
                <Adicionar onClick={() => define("faixas", [...form.faixas, proximaFaixa(form.faixas)])} disabled={ocupado}>
                  Faixa
                </Adicionar>
              </>
            ) : null}
            {form.pagamento === "dias_apos_nf" ? (
              <Campo id="contrato-pagamento-dias" rotulo="Dias depois da NF" className="sm:w-48">
                <Input id="contrato-pagamento-dias" value={form.pagamentoDias} onChange={dias("pagamentoDias")} inputMode="numeric" maxLength={4} />
              </Campo>
            ) : null}
            {form.pagamento === "texto" ? (
              <Campo id="contrato-pagamento-texto" rotulo="Como paga">
                <Textarea id="contrato-pagamento-texto" value={form.pagamentoTexto} onChange={texto("pagamentoTexto")} maxLength={1000} />
              </Campo>
            ) : null}
          </Grupo>

          <Grupo titulo="Impostos" opcional forcar={forcados.has("impostos")}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Campo id="contrato-impostos" rotulo="No preço">
                <Escolha
                  id="contrato-impostos"
                  valor={form.impostosInclusos}
                  opcoes={IMPOSTOS}
                  rotulos={ROTULO_DOS_IMPOSTOS}
                  onChange={(valor) => define("impostosInclusos", valor)}
                  disabled={ocupado}
                  vazio="—"
                />
              </Campo>
              <Campo id="contrato-impostos-texto" rotulo="Impostos">
                <Input id="contrato-impostos-texto" value={form.impostosTexto} onChange={texto("impostosTexto")} maxLength={1000} />
              </Campo>
            </div>
          </Grupo>

          <Grupo titulo="Documentos" opcional forcar={forcados.has("documentos")}>
            {form.documentos.map((documento, index) => (
              <div key={index} className="flex flex-wrap items-end gap-2">
                <Campo id={`contrato-doc-nome-${index}`} rotulo="Nome" className="min-w-40 flex-1">
                  <Input
                    id={`contrato-doc-nome-${index}`}
                    value={documento.nome}
                    onChange={(event) => linha("documentos", index, { nome: event.target.value })}
                    maxLength={200}
                  />
                </Campo>
                <Campo id={`contrato-doc-ref-${index}`} rotulo="Referência" className="min-w-40 flex-1">
                  <Input
                    id={`contrato-doc-ref-${index}`}
                    value={documento.referencia}
                    onChange={(event) => linha("documentos", index, { referencia: event.target.value })}
                    maxLength={500}
                  />
                </Campo>
                <Remover rotulo="Tirar documento" onClick={() => tirar("documentos", index)} disabled={ocupado} />
              </div>
            ))}
            <Adicionar onClick={() => define("documentos", [...form.documentos, { nome: "", referencia: "" }])} disabled={ocupado}>
              Documento
            </Adicionar>
          </Grupo>

          <Rodape ocupado={ocupado} rotulo={editando ? "Salvar" : "Criar contrato"} andamento={editando ? "Salvando…" : "Criando o contrato…"} onCancelar={onCancelar} />
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Encerrar sai do select de Situação: a pessoa confirma o nome do contrato
 * antes da gravação. O status encerrado não se escolhe no meio do Editar.
 */
export function EncerrarContratoDialog({
  nome,
  ocupado,
  erro,
  onVoltar,
  onConfirmar,
}: {
  nome: string | null;
  ocupado: boolean;
  erro: string | null;
  onVoltar: () => void;
  onConfirmar: () => void;
}) {
  return (
    <Dialog open={nome !== null} ocupado={ocupado} onOpenChange={(aberto) => { if (!aberto) onVoltar(); }}>
      <DialogContent className="v3 max-w-md">
        <DialogHeader>
          <DialogTitle>Encerrar contrato</DialogTitle>
          {nome ? <DialogDescription>{nome}</DialogDescription> : null}
        </DialogHeader>
        <p className="text-sm font-semibold">
          {nome ? `${nome} sai da lista de vigentes.` : "O contrato sai da lista de vigentes."} Esta ação não apaga o histórico.
        </p>
        {erro ? (
          <p role="alert" className="text-sm font-bold text-destructive">
            {erro}
          </p>
        ) : null}
        <DialogFooter className="gap-2">
          <DialogCancelar onClick={onVoltar}>Voltar</DialogCancelar>
          <BotaoDeAcao
            variant="destructive"
            estado={ocupado ? "andamento" : "repouso"}
            bloqueado={ocupado}
            rotulo="Encerrar"
            andamento="Encerrando o contrato…"
            onClick={onConfirmar}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
