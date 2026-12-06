import { useState, type FormEvent, type ReactNode } from "react";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BotaoDeAcao } from "@/components/ui/botao-de-acao";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { UFS } from "@/lib/comercial/clientes";
import {
  basesDaTarifa,
  finalidadesDaTarifa,
  formularioDaTarifa,
  novaFaixaDeFrete,
  tarifaDoFormulario,
  unidadesDaTarifa,
  type FaixaEditavel,
  type FormularioDaTarifa,
  type TabelaDeFrete,
  type TarifaDeFrete,
} from "@/lib/wms/tarifas-de-frete";

function Campo({
  id,
  rotulo,
  children,
}: {
  id: string;
  rotulo: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={id}>{rotulo}</Label>
      {children}
    </div>
  );
}

const selectClass =
  "h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm";

export function TarifaDeFreteDialog({
  tarifa,
  hoje,
  cliente,
  stocks,
  ocupado,
  erro,
  desatualizado,
  fechar,
  salvar,
  reler,
  restaurarFoco,
}: {
  tarifa?: TarifaDeFrete;
  hoje: string;
  cliente: string;
  stocks: TabelaDeFrete["stocks"];
  ocupado: boolean;
  erro: string | null;
  desatualizado: boolean;
  fechar: () => void;
  salvar: (tarifa: TarifaDeFrete) => void;
  reler: () => void;
  restaurarFoco: () => void;
}) {
  const [form, setForm] = useState(() => formularioDaTarifa(hoje, tarifa));
  const [problema, setProblema] = useState("");
  const { base, faixas } = form;
  const fixo = base === "fixed";
  const unidade = unidadesDaTarifa[base];

  function alterar<K extends keyof FormularioDaTarifa>(
    key: K,
    value: FormularioDaTarifa[K],
  ) {
    setProblema("");
    setForm((atual) => ({ ...atual, [key]: value }));
  }

  function alterarFaixa(
    chave: string,
    campo: "ate" | "fixo" | "unitario",
    valor: string,
  ) {
    alterar(
      "faixas",
      faixas.map((f) => (f.chave === chave ? { ...f, [campo]: valor } : f)),
    );
  }

  function gravar(event: FormEvent) {
    event.preventDefault();
    if (ocupado || desatualizado) return;
    try {
      salvar(tarifaDoFormulario(form));
    } catch (e) {
      setProblema(
        e instanceof Error ? e.message : "Confira os dados da tarifa.",
      );
    }
  }

  function valorDaFaixa(
    faixa: FaixaEditavel,
    campo: "fixo" | "unitario",
    label: string,
  ) {
    const id = `tarifa-${faixa.chave}-${campo}`;
    return (
      <Campo id={id} rotulo={label}>
        <Input
          id={id}
          inputMode="decimal"
          value={faixa[campo]}
          onChange={(e) => alterarFaixa(faixa.chave, campo, e.target.value)}
          placeholder="0,00"
        />
      </Campo>
    );
  }

  return (
    <Dialog
      open
      ocupado={ocupado}
      onOpenChange={(aberto) => {
        if (!aberto && !ocupado) fechar();
      }}
    >
      <DialogContent
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          restaurarFoco();
        }}
        className="max-h-[90dvh] max-w-2xl overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>
            {tarifa ? "Editar tarifa de frete" : "Nova tarifa de frete"}
          </DialogTitle>
          <DialogDescription>{cliente}</DialogDescription>
        </DialogHeader>
        <form onSubmit={gravar}>
          <fieldset disabled={ocupado} className="space-y-4">
            <Campo id="tarifa-nome" rotulo="Nome da tarifa">
              <Input
                id="tarifa-nome"
                autoFocus
                maxLength={100}
                required
                value={form.nome}
                onChange={(e) => alterar("nome", e.target.value)}
              />
            </Campo>
            <div className="grid min-w-0 gap-3 sm:grid-cols-2">
              <Campo id="tarifa-estoque" rotulo="Estoque">
                <select
                  className={selectClass}
                  id="tarifa-estoque"
                  value={form.estoque}
                  onChange={(e) => alterar("estoque", e.target.value)}
                >
                  <option value="">Todos os estoques</option>
                  {tarifa?.stock_id &&
                    !stocks.some(
                      (stock) => stock.stock_id === tarifa.stock_id,
                    ) && (
                      <option value={tarifa.stock_id}>
                        {tarifa.stock_id} (indisponível)
                      </option>
                    )}
                  {stocks.map((stock) => (
                    <option key={stock.stock_id} value={stock.stock_id}>
                      {stock.name}
                    </option>
                  ))}
                </select>
              </Campo>
              <Campo id="tarifa-finalidade" rotulo="Finalidade">
                <select
                  className={selectClass}
                  id="tarifa-finalidade"
                  value={form.finalidade}
                  onChange={(e) =>
                    alterar(
                      "finalidade",
                      e.target.value as TarifaDeFrete["purpose"],
                    )
                  }
                >
                  {Object.entries(finalidadesDaTarifa).map(([id, rotulo]) => (
                    <option key={id} value={id}>
                      {rotulo}
                    </option>
                  ))}
                </select>
              </Campo>
              <Campo id="tarifa-inicio" rotulo="Início da vigência">
                <Input
                  id="tarifa-inicio"
                  className="min-w-0"
                  type="date"
                  required
                  value={form.inicio}
                  onChange={(e) => alterar("inicio", e.target.value)}
                />
              </Campo>
              <Campo id="tarifa-fim" rotulo="Fim da vigência (opcional)">
                <Input
                  id="tarifa-fim"
                  className="min-w-0"
                  type="date"
                  min={form.inicio}
                  value={form.fim}
                  onChange={(e) => alterar("fim", e.target.value)}
                />
              </Campo>
            </div>
            <fieldset className="min-w-0 space-y-2">
              <legend className="font-semibold">Destino</legend>
              <Campo id="tarifa-uf" rotulo="Estado">
                <select
                  id="tarifa-uf"
                  className={selectClass}
                  value={form.uf}
                  onChange={(e) => alterar("uf", e.target.value)}
                >
                  <option value="">Todos os estados</option>
                  {UFS.map((uf) => (
                    <option key={uf}>{uf}</option>
                  ))}
                </select>
              </Campo>
              <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                <Campo id="tarifa-cep-de" rotulo="CEP inicial (opcional)">
                  <Input
                    id="tarifa-cep-de"
                    inputMode="numeric"
                    maxLength={9}
                    placeholder="00000-000"
                    value={form.cepDe}
                    onChange={(e) => alterar("cepDe", e.target.value)}
                  />
                </Campo>
                <Campo id="tarifa-cep-ate" rotulo="CEP final (opcional)">
                  <Input
                    id="tarifa-cep-ate"
                    inputMode="numeric"
                    maxLength={9}
                    placeholder="00000-000"
                    value={form.cepAte}
                    onChange={(e) => alterar("cepAte", e.target.value)}
                  />
                </Campo>
              </div>
            </fieldset>
            <Campo id="tarifa-base" rotulo="Como cobrar">
              <select
                className={selectClass}
                id="tarifa-base"
                value={base}
                onChange={(e) =>
                  alterar("base", e.target.value as TarifaDeFrete["basis"])
                }
              >
                {Object.entries(basesDaTarifa).map(([id, rotulo]) => (
                  <option key={id} value={id}>
                    {rotulo}
                  </option>
                ))}
              </select>
            </Campo>
            {fixo ? (
              valorDaFaixa(faixas[0], "fixo", "Valor por pedido (R$)")
            ) : (
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  O frete soma o valor fixo da faixa ao preço por {unidade}{" "}
                  multiplicado pela medida total. Deixe o último limite vazio
                  para cobrir qualquer medida superior.
                </p>
                {faixas.map((faixa, i) => (
                  <fieldset
                    key={faixa.chave}
                    className="min-w-0 space-y-3 rounded-lg border p-3"
                  >
                    <legend className="px-1 font-semibold">
                      Faixa {i + 1}
                    </legend>
                    <div className="grid min-w-0 gap-3 sm:grid-cols-3">
                      <Campo
                        id={`ate-${faixa.chave}`}
                        rotulo={`Até (${unidade})`}
                      >
                        <Input
                          id={`ate-${faixa.chave}`}
                          inputMode="decimal"
                          value={faixa.ate}
                          onChange={(e) =>
                            alterarFaixa(faixa.chave, "ate", e.target.value)
                          }
                          placeholder={
                            i === faixas.length - 1 ? "Sem limite" : undefined
                          }
                        />
                      </Campo>
                      {valorDaFaixa(faixa, "fixo", "Valor fixo (R$)")}
                      {valorDaFaixa(
                        faixa,
                        "unitario",
                        `Preço por ${unidade} (R$)`,
                      )}
                    </div>
                    {faixas.length > 1 && (
                      <Button
                        type="button"
                        variant="ghost"
                        aria-label={`Remover faixa ${i + 1}`}
                        onClick={() =>
                          alterar(
                            "faixas",
                            faixas.filter((f) => f.chave !== faixa.chave),
                          )
                        }
                      >
                        <X />
                        Remover faixa
                      </Button>
                    )}
                  </fieldset>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  disabled={faixas.length >= 60}
                  onClick={() =>
                    alterar("faixas", [...faixas, novaFaixaDeFrete()])
                  }
                >
                  <Plus />
                  Adicionar faixa
                </Button>
              </div>
            )}
          </fieldset>
          {(problema || erro) && (
            <p
              role="alert"
              className="my-3 text-sm font-medium text-destructive-soft-foreground"
            >
              {problema || erro}
            </p>
          )}
          <DialogFooter className="mt-5 flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={ocupado}
              onClick={fechar}
            >
              Cancelar
            </Button>
            {desatualizado ? (
              <Button type="button" onClick={reler}>
                Recarregar e descartar edição
              </Button>
            ) : (
              <BotaoDeAcao
                type="submit"
                estado={ocupado ? "andamento" : "repouso"}
                rotulo="Salvar tarifa"
                andamento="Salvando…"
              />
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
