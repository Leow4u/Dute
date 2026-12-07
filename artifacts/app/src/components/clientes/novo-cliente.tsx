import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { Building2, Check, ChevronDown } from "lucide-react";
import { MODULOS_CONTRATAVEIS, MODULO_ROTULO } from "@workspace/dominio";

import { BotaoDeAcao } from "@/components/ui/botao-de-acao";
import { Dialog, DialogCancelar, DialogContent, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  customerFormIssue,
  emptyCustomerForm,
  portalStatusFor,
  toggleContractedModule,
  type CustomerForm,
  type CustomerFormIssue,
} from "@/lib/customer-registry";
import {
  OPERATION_TEMPLATES,
  canonicalSkuPrefix,
  operationTemplate,
  packForCustomer,
  skuExample,
  skuPrefixProblem,
  suggestSkuPrefix,
  templateStatusLabel,
  type OperationTemplateKey,
} from "@/lib/operations";
import { Codigo } from "./partes";

type Props = {
  aberto: boolean;
  gravando: boolean;
  erro: string | null;
  comModulos: boolean;
  fechar: () => void;
  salvar: (form: CustomerForm, siglaEditada: boolean) => void;
};

const ids = {
  name: "c-name",
  code: "c-code",
  sku_prefix: "c-prefix",
  operation_template: "c-template",
  modules: "c-modules",
  primary_contact_email: "c-email",
} satisfies Record<CustomerFormIssue["field"], string>;

function Campo({
  id,
  rotulo,
  children,
  erro,
  ajuda,
  className,
}: {
  id: string;
  rotulo: string;
  children: ReactNode;
  erro?: string;
  ajuda?: string;
  className?: string;
}) {
  return (
    <div className={`min-w-0 space-y-1.5 ${className ?? ""}`}>
      <Label htmlFor={id}>{rotulo}</Label>
      {children}
      {erro ? (
        <p id={`${id}-erro`} role="alert" className="text-sm text-destructive">
          {erro}
        </p>
      ) : (
        ajuda && (
          <p id={`${id}-ajuda`} className="text-xs text-muted-foreground">
            {ajuda}
          </p>
        )
      )}
    </div>
  );
}

const resumo =
  "flex min-h-11 cursor-pointer list-none items-center gap-3 py-2 text-sm font-medium hover:text-primary-texto rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-foco [&::-webkit-details-marker]:hidden";
const seta =
  "ml-auto size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none";

function Formulario({ gravando, erro, comModulos, fechar, salvar }: Omit<Props, "aberto">) {
  const [form, setForm] = useState(() => emptyCustomerForm(comModulos));
  const [siglaEditada, setSiglaEditada] = useState(false);
  const [problema, setProblema] = useState<CustomerFormIssue | null>(null);
  const adicionais = useRef<HTMLDetailsElement>(null);
  const template = operationTemplate(form.operation_template) ?? OPERATION_TEMPLATES[0];
  const pack = packForCustomer(form.code);
  const sku = skuPrefixProblem(form.sku_prefix) ? undefined : `SKU gerado: ${skuExample(form.sku_prefix)}`;

  function alterar(patch: Partial<CustomerForm>) {
    setForm((current) => ({ ...current, ...patch }));
    if (problema && problema.field in patch) setProblema(null);
  }
  function mensagem(field: CustomerFormIssue["field"]) {
    return problema?.field === field ? problema.message : undefined;
  }
  function atributos(field: CustomerFormIssue["field"], ajuda?: string) {
    const id = ids[field];
    return {
      id,
      "aria-invalid": mensagem(field) ? true : undefined,
      "aria-describedby": mensagem(field) ? `${id}-erro` : ajuda ? `${id}-ajuda` : undefined,
    };
  }
  function enviar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (gravando) return;
    const elemento = event.currentTarget;
    const email = elemento.querySelector<HTMLInputElement>("#c-email");
    const falha =
      customerFormIssue(form, "create", siglaEditada) ??
      (email?.validity.typeMismatch
        ? {
            field: "primary_contact_email" as const,
            message: "E-mail do contato inválido.",
          }
        : null);
    if (falha) {
      setProblema(falha);
      if (falha.field === "primary_contact_email" && adicionais.current) adicionais.current.open = true;
      elemento.querySelector<HTMLElement>(`#${ids[falha.field]}`)?.focus();
      return;
    }
    salvar(form, siglaEditada);
  }

  return (
    <>
      <form
        id="customer-form"
        noValidate
        autoComplete="off"
        onSubmit={enviar}
        className="min-h-0 overflow-y-auto overscroll-contain px-5 py-5 sm:px-7 sm:py-6 [&_[aria-invalid=true]]:border-destructive"
      >
        <div className="space-y-5">
          <section aria-labelledby="c-identificacao" className="space-y-3">
            <h3 id="c-identificacao" className="text-base font-semibold">
              Identificação
            </h3>
            <div className="grid gap-x-4 gap-y-3 min-[360px]:grid-cols-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1.15fr)_minmax(0,1fr)]">
              <Campo
                id="c-name"
                rotulo="Nome exibido"
                erro={mensagem("name")}
                className="min-[360px]:col-span-2 sm:col-span-1"
              >
                <Input
                  {...atributos("name")}
                  required
                  value={form.name}
                  onChange={(event) => {
                    const name = event.target.value;
                    alterar(siglaEditada ? { name } : { name, sku_prefix: suggestSkuPrefix(name) });
                  }}
                />
              </Campo>
              <Campo id="c-code" rotulo="Código operacional" erro={mensagem("code")}>
                <Input
                  {...atributos("code")}
                  required
                  value={form.code}
                  onChange={(event) => alterar({ code: event.target.value })}
                />
              </Campo>
              <Campo id="c-prefix" rotulo="Sigla do SKU" erro={mensagem("sku_prefix")} ajuda={sku}>
                <Input
                  {...atributos("sku_prefix", sku)}
                  required={form.modules.includes("wms")}
                  value={form.sku_prefix}
                  maxLength={6}
                  className="font-mono uppercase"
                  onChange={(event) => {
                    setSiglaEditada(true);
                    alterar({ sku_prefix: canonicalSkuPrefix(event.target.value) });
                  }}
                />
              </Campo>
            </div>
          </section>

          <section aria-labelledby="c-operacao" className="space-y-3 border-t border-border pt-5">
            <h3 id="c-operacao" className="text-base font-semibold">
              Operação e acesso
            </h3>
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] sm:gap-x-4">
              <Campo id="c-template" rotulo="Modelo de operação" erro={mensagem("operation_template")}>
                <Select
                  value={form.operation_template}
                  onValueChange={(key: OperationTemplateKey) =>
                    alterar({
                      operation_template: key,
                      portal_status: portalStatusFor(key, form.portal_status),
                    })
                  }
                >
                  <SelectTrigger {...atributos("operation_template")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {OPERATION_TEMPLATES.map((item) => (
                      <SelectItem key={item.key} value={item.key}>
                        {item.label}
                        {item.status === "building" ? " (em construção)" : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Campo>
              <Campo id="c-portal" rotulo="Portal do cliente">
                <Select
                  value={form.portal_status}
                  disabled={template.portal === null}
                  onValueChange={(value) => alterar({ portal_status: value === "inactive" ? "inactive" : "active" })}
                >
                  <SelectTrigger id="c-portal">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">Ativo</SelectItem>
                    <SelectItem value="inactive">Sem portal</SelectItem>
                  </SelectContent>
                </Select>
              </Campo>
            </div>
            {comModulos && (
              <fieldset className="min-w-0 space-y-2">
                <legend className="text-sm font-medium">Módulos contratados</legend>
                <div className="flex flex-wrap gap-2">
                  {MODULOS_CONTRATAVEIS.map((key, index) => {
                    const checked = form.modules.includes(key);
                    return (
                      <label
                        key={key}
                        className="relative cursor-pointer rounded-md focus-within:outline-hidden focus-within:ring-2 focus-within:ring-foco"
                      >
                        <input
                          {...(index === 0 ? atributos("modules") : {})}
                          type="checkbox"
                          className="peer sr-only"
                          checked={checked}
                          onChange={(event) =>
                            alterar({ modules: toggleContractedModule(form.modules, key, event.target.checked) })
                          }
                        />
                        <span className="inline-flex min-h-11 items-center gap-2 rounded-md border border-border px-2.5 text-sm peer-checked:border-foreground/30 peer-checked:bg-muted/50 peer-aria-invalid:border-destructive sm:px-3">
                          <span
                            aria-hidden="true"
                            className={
                              checked
                                ? "grid size-4 shrink-0 place-items-center rounded-sm bg-foreground text-background"
                                : "size-4 shrink-0 rounded-sm border border-muted-foreground"
                            }
                          >
                            {checked && <Check className="size-3.5 stroke-3" />}
                          </span>
                          {MODULO_ROTULO[key]}
                        </span>
                      </label>
                    );
                  })}
                </div>
                {mensagem("modules") && (
                  <p id="c-modules-erro" role="alert" className="text-sm text-destructive">
                    {mensagem("modules")}
                  </p>
                )}
              </fieldset>
            )}
          </section>

          <div className="divide-y divide-border border-y border-border">
            <details className="group">
              <summary className={resumo}>
                Detalhes do modelo
                <ChevronDown aria-hidden="true" className={seta} />
              </summary>
              <div className="mb-4 rounded-lg bg-muted/50 p-4 text-sm">
                <h4 className="font-semibold">O que o modelo {template.label} define</h4>
                <p className="mt-1 text-xs text-muted-foreground">{templateStatusLabel(template)}</p>
                <dl className="mt-4 space-y-2">
                  {template.defines.map((item) => (
                    <div key={item.label} className="grid gap-0.5 sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-4">
                      <dt className="text-muted-foreground">{item.label}</dt>
                      <dd>{item.value}</dd>
                    </div>
                  ))}
                  <div className="grid gap-0.5 border-t border-border pt-2 sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-4">
                    <dt className="text-muted-foreground">Pacote de código do cliente</dt>
                    <dd className="break-words">
                      {pack?.template === form.operation_template ? <Codigo>{pack.file}</Codigo> : "Nenhum"}
                    </dd>
                  </div>
                </dl>
              </div>
            </details>
            <details ref={adicionais} className="group">
              <summary className={resumo}>
                <span>Dados fiscais, contato e observações</span>
                <span className="text-xs font-normal text-muted-foreground">Opcional</span>
                <ChevronDown aria-hidden="true" className={seta} />
              </summary>
              <div className="grid gap-x-4 gap-y-3 pb-4 pt-2 sm:grid-cols-2">
                <Campo id="c-legal" rotulo="Razão social">
                  <Input
                    id="c-legal"
                    value={form.legal_name}
                    onChange={(event) => alterar({ legal_name: event.target.value })}
                  />
                </Campo>
                <Campo id="c-doc" rotulo="CNPJ">
                  <Input
                    id="c-doc"
                    value={form.document}
                    onChange={(event) => alterar({ document: event.target.value })}
                  />
                </Campo>
                <Campo id="c-contact" rotulo="Contato principal">
                  <Input
                    id="c-contact"
                    value={form.primary_contact_name}
                    onChange={(event) => alterar({ primary_contact_name: event.target.value })}
                  />
                </Campo>
                <Campo id="c-email" rotulo="E-mail do contato" erro={mensagem("primary_contact_email")}>
                  <Input
                    {...atributos("primary_contact_email")}
                    type="email"
                    value={form.primary_contact_email}
                    onChange={(event) => alterar({ primary_contact_email: event.target.value })}
                  />
                </Campo>
                <Campo id="c-notes" rotulo="Observações internas" className="sm:col-span-2">
                  <Textarea
                    id="c-notes"
                    value={form.notes}
                    onChange={(event) => alterar({ notes: event.target.value })}
                  />
                </Campo>
              </div>
            </details>
          </div>
        </div>
      </form>
      <DialogFooter className="flex-row flex-wrap justify-end gap-2 border-t border-border bg-card px-5 py-3 sm:space-x-0 sm:px-7 celular:static celular:mb-0 celular:pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {erro && (
          <p role="alert" className="w-full text-sm text-destructive">
            {erro}
          </p>
        )}
        <DialogCancelar onClick={fechar} />
        <BotaoDeAcao
          type="submit"
          form="customer-form"
          estado={gravando ? "andamento" : "repouso"}
          rotulo="Criar cliente"
          andamento="Criando…"
        />
      </DialogFooter>
    </>
  );
}

export function NovoCliente({ aberto, ...props }: Props) {
  const titulo = useRef<HTMLHeadingElement>(null);
  return (
    <Dialog
      open={aberto}
      ocupado={props.gravando}
      onOpenChange={(open) => {
        if (!open) props.fechar();
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className="grid max-h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] max-w-3xl grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-clip p-0 sm:max-h-[min(90dvh,52rem)]"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          titulo.current?.focus();
        }}
      >
        <header className="border-b border-border px-5 py-4 sm:px-7 sm:py-5">
          <DialogTitle
            ref={titulo}
            tabIndex={-1}
            className="flex items-center gap-3 text-2xl font-semibold tracking-tight"
          >
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted">
              <Building2 aria-hidden="true" className="size-5" />
            </span>
            Novo cliente
          </DialogTitle>
        </header>
        <Formulario {...props} />
      </DialogContent>
    </Dialog>
  );
}
