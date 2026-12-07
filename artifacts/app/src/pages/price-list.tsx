import { FalhaDoClienteAtivo } from "@/components/layout/falha-do-cliente-ativo";
import { CarregandoNaRegiao } from "@/components/ui/carregando-na-regiao";
import { CABECALHO_DO_CLIENTE } from "@/lib/active-customer";
import { useActiveCustomer } from "@/lib/active-customer-context";
import { useId, useState, type CSSProperties } from "react";
import {
  useListPriceList,
  getListPriceListQueryKey,
  useCreatePriceListItem,
  useUpdatePriceListItem,
  useDeletePriceListItem,
  useGetBillingConfig,
  getGetBillingConfigQueryKey,
  useUpdateBillingConfig,
  type PriceListItem,
  type BillingOperationalPolicy,
} from "@workspace/api-client-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { collection, getDocs, query, where } from "firebase/firestore";
import { firestore } from "@/lib/firebase";
import { BotaoDeAcao } from "@/components/ui/botao-de-acao";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog, DialogCancelar, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Confirmacao } from "@/components/ui/confirmacao";
import { FalhaNaLeitura } from "@/components/ui/erro-na-leitura";
import { Esqueleto } from "@/components/ui/esqueleto";
import { LinhaDeEstado } from "@/components/ui/linha-de-estado";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useToast } from "@/hooks/use-toast";
import { useContagemLembrada } from "@/lib/carregando/contagem-lembrada";
import { useAcaoNaLinha } from "@/lib/carregando/use-acao-na-linha";
import { useChegada } from "@/lib/carregando/use-chegada";
import { useEspera } from "@/lib/carregando/use-espera";
import { useLeituraComFalha } from "@/lib/carregando/use-leitura-com-falha";
import { cn } from "@/lib/utils";
import { MoreHorizontal, Plus } from "lucide-react";
import { GRUPOS, AUTO_LABELS, FONTES_OPERACIONAIS, UNIDADES_MOBILIARIO, fmtBRL } from "@/lib/billing-format";
import { ROTULO_DO_COMERCIAL, fonteDoPreco, ligadoAoComercial, payloadDoItem } from "@/lib/preco-da-cobranca";

type FormState = {
  grupo: string;
  item: string;
  unidade: string;
  valor_unit: string;
  auto_source: string; // "" = manual
  lpu_item_id: string;
  ordem: string;
  ativo: boolean;
};

const EMPTY: FormState = { grupo: "armazenamento", item: "", unidade: "", valor_unit: "0", auto_source: "", lpu_item_id: "", ordem: "0", ativo: true };

// A tabela também pode ocupar uma coluna estreita num monitor grande.
const linhaDoPreco = "relative grid grid-cols-2 gap-x-3 gap-y-2 border-b border-border/40 px-4 py-3 last:border-0 @2xl:table-row @2xl:p-0";
const celulaDoPreco = "min-w-0 [overflow-wrap:anywhere] @2xl:table-cell @2xl:px-3 @2xl:py-3";
const rotuloNoCelular = "block text-xs font-medium text-muted-foreground @2xl:hidden";
const tituloDoPreco = "col-span-2 flex min-h-9 min-w-0 items-center pr-12 text-left @2xl:table-cell @2xl:px-5 @2xl:py-3";
const acoesDoPreco = "absolute right-3 top-2 text-right @2xl:static @2xl:table-cell @2xl:px-2 @2xl:py-2";

async function contractItems(customer: string) {
  if (!firestore) throw new Error("A tabela comercial está indisponível.");
  const tables = await getDocs(query(collection(firestore, "price_tables"), where("customer_code", "==", customer)));
  const items = new Map<string, string>();
  for (const table of tables.docs) {
    for (const [id, price] of Object.entries(table.data().precos ?? {})) {
      const row = price as { codigo?: string; descricao_cliente?: string };
      items.set(id, [row.codigo, row.descricao_cliente].filter(Boolean).join(" · ") || id);
    }
  }
  return [...items].sort((a, b) => a[1].localeCompare(b[1], "pt-BR"));
}

export default function PriceList() {
  const customer = useActiveCustomer();
  if (customer.falhou) return <FalhaDoClienteAtivo />;
  if (customer.isLoading) return <CarregandoNaRegiao rotulo="Carregando o cliente…" continuaARota onTentar={() => void customer.tentar()} />;
  return <TabelaDoCliente key={customer.code} customer={customer.code} furniture={customer.active?.profile.template.key === "mobiliario"} />;
}

function TabelaDoCliente({ customer, furniture }: { customer: string; furniture: boolean }) {
  const request = { headers: { [CABECALHO_DO_CLIENTE]: customer } };
  const qc = useQueryClient();
  const { toast } = useToast();
  // A tabela e a cobrança só se afirmam depois de lidas: carregando não é
  // "Nenhum serviço", e a cobrança não salva antes de chegar
  // (docs/plataforma/diagnostico-carregamento.md, decisão 6 de 06/11/2026).
  const lista = useListPriceList({ request, query: { queryKey: [...getListPriceListQueryKey(), customer] } });
  const { data } = lista;
  const leituraDaConfig = useGetBillingConfig({ request, query: { queryKey: [...getGetBillingConfigQueryKey(), customer] } });
  const config = leituraDaConfig.data;
  // A falha sem nada lido fica na tela enquanto a pessoa tenta de novo (a cópia): o aviso não volta a "carregando"
  // nem sai com o foco no "Tentar de novo"; a releitura que falha com a tabela lida fica na linha de estado
  // (carregamento v2, parte 13d).
  const tabela = useLeituraComFalha(lista);
  const cobranca = useLeituraComFalha(leituraDaConfig);
  const lendoATabela = data === undefined && !tabela.isError;
  const lendoACobranca = config === undefined && !cobranca.isError;
  const idDaLinha = useId();
  // A cobrança tem a casa do estado dela, sob o título: "Carregando a cobrança…" aos 300 ms, a demora aos 10 s com
  // "Tentar de novo" e o foco que volta a ela quando o aviso da falha sai.
  const idDaCobranca = useId();
  // As linhas-fantasma e os blocos da cobrança entram aos 300 ms, quantas linhas a última leitura trouxe (de 1 a 5).
  const fantasmas = useEspera(lendoATabela);
  const fantasmasDaCobranca = useEspera(lendoACobranca);
  // Na chegada, as linhas reais entram no lugar das fantasmas por opacidade, subindo 4 px, em cascata (momento 2).
  const chegando = useChegada(lendoATabela);
  const contagem = useContagemLembrada("tabela-de-precos", customer, data ? { linhas: data.items?.length ?? 0 } : null);

  const create = useCreatePriceListItem({request});
  const update = useUpdatePriceListItem({request});
  const del = useDeletePriceListItem({request});
  const saveConfig = useUpdateBillingConfig({request});

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editId, setEditId] = useState<number | string | null>(null);
  // O item ligado ao Comercial (parte 7.3c) não edita o preço aqui.
  const [editLigado, setEditLigado] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY);
  const furnitureUnit = UNIDADES_MOBILIARIO[form.auto_source];
  const furnitureSource = !!furnitureUnit;
  const contract = useQuery({ queryKey: ["billing-contract-items", customer], queryFn: () => contractItems(customer), enabled: dialogOpen && furnitureSource });
  const [removing, setRemoving] = useState<PriceListItem | null>(null);
  // "Salvar cobrança" no relógio da ação (momento 3): "Salvando…" até o servidor responder; "Cobrança salva" pelo
  // menos 1 s e até a configuração voltar lida (os campos se refazem com ela); no erro, "Cobrança não salva" por 2 s.
  // Aos 70 s sem resposta, "Conferir" relê a configuração e nunca grava de novo.
  const acoes = useAcaoNaLinha<"cobranca">();

  // Config form
  const [rate, setRate] = useState("");
  const [nome, setNome] = useState("");
  const [email, setEmail] = useState("");
  const [policy, setPolicy] = useState<BillingOperationalPolicy>({sources: []});
  const [maxWeight, setMaxWeight] = useState("");
  // Os campos nascem com a configuração lida, no mesmo desenho em que ela chega: nem um quadro com eles vazios.
  const [configVista, setConfigVista] = useState<typeof config>(undefined);
  if (config && config !== configVista) {
    setConfigVista(config);
    setRate(String((config.ad_valorem_rate || 0) * 100));
    setNome(config.cliente_nome || "");
    setEmail(config.cliente_email || "");
    setMaxWeight(config.operational_policy?.max_supply_weight_kg == null ? "" : String(config.operational_policy.max_supply_weight_kg));
    setPolicy({sources: config.operational_policy?.sources ?? [], vigente_de: config.operational_policy?.vigente_de ?? null, vigente_ate: config.operational_policy?.vigente_ate ?? null});
  }

  const refetch = () => qc.invalidateQueries({ queryKey: getListPriceListQueryKey() });

  const openNew = () => { setEditId(null); setEditLigado(false); setForm(EMPTY); setDialogOpen(true); };
  const openEdit = (it: PriceListItem) => {
    setEditId(it._docId ?? it.id);
    setEditLigado(ligadoAoComercial(it as PriceListItem & { lpu_item_id?: unknown }));
    setForm({
      grupo: it.grupo,
      item: it.item,
      unidade: it.unidade || "",
      valor_unit: String(it.valor_unit),
      auto_source: it.auto_source || "",
      lpu_item_id: String((it as PriceListItem & { lpu_item_id?: string }).lpu_item_id || ""),
      ordem: String(it.ordem),
      ativo: it.ativo,
    });
    setDialogOpen(true);
  };

  const handleSubmit = () => {
    const payload = {
      grupo: form.grupo,
      item: form.item,
      unidade: furnitureUnit || form.unidade || undefined,
      valor_unit: Number(form.valor_unit || 0),
      auto_source: form.auto_source,
      ...(furnitureSource && { lpu_item_id: form.lpu_item_id }),
      ordem: Number(form.ordem || 0),
      ativo: form.ativo,
    };
    if (furnitureSource && !form.lpu_item_id) { toast({ title: "Selecione o item da LPU do contrato.", variant: "destructive" }); return; }
    if (!form.item.trim()) { toast({ title: "Informe o nome do serviço", variant: "destructive" }); return; }
    const onSuccess = () => { toast({ title: "Item salvo" }); setDialogOpen(false); refetch(); };
    const onError = () => toast({ title: "Erro ao salvar item", variant: "destructive" });
    if (editId != null) update.mutate({ id: editId, data: payloadDoItem(payload, editLigado) as typeof payload }, { onSuccess, onError });
    else create.mutate({ data: payload }, { onSuccess, onError });
  };

  const handleDelete = (id: number | string) => {
    del.mutate(
      { id },
      {
        onSuccess: () => { toast({ title: "Item removido" }); setRemoving(null); refetch(); },
        onError: () => toast({ title: "Erro ao remover item", variant: "destructive" }),
      },
    );
  };

  const handleSaveConfig = () => {
    if (policy.vigente_de && policy.vigente_ate && policy.vigente_de > policy.vigente_ate) {
      toast({title: "O fim da vigência precisa ser igual ou posterior ao início.", variant: "destructive"});
      return;
    }
    const weight = maxWeight.trim() ? Number(maxWeight) : null;
    if (weight !== null && (!Number.isFinite(weight) || weight <= 0)) {
      toast({title: "Informe um peso limite maior que zero.", variant:"destructive"});
      return;
    }
    const comPolitica = config?.operational_policy != null || policy.sources.length > 0;
    const dados = { ad_valorem_rate: Number(rate || 0) / 100, cliente_nome: nome, cliente_email: email,
      ...(comPolitica ? {operational_policy: {...policy, max_supply_weight_kg: weight}} : {}),
    };
    // A chamada é a de sempre; o segundo toque com a cobrança ocupada não grava de novo.
    void acoes.executar(
      "cobranca",
      "salvar",
      () =>
        saveConfig.mutateAsync({ data: dados }).then(
          () => toast({ title: "Configurações salvas" }),
          (erro: unknown) => {
            toast({ title: "Erro ao salvar configurações", variant: "destructive" });
            throw erro;
          },
        ),
      {
        releitura: () => qc.invalidateQueries({ queryKey: getGetBillingConfigQueryKey() }),
        conferir: async () => {
          const lida = (await leituraDaConfig.refetch()).data;
          return (
            lida !== undefined &&
            lida.ad_valorem_rate === dados.ad_valorem_rate &&
            (lida.cliente_nome || "") === dados.cliente_nome &&
            (lida.cliente_email || "") === dados.cliente_email &&
            (!comPolitica || (policy.sources.every(source => lida.operational_policy?.sources.includes(source)) &&
              lida.operational_policy?.sources.length === policy.sources.length &&
              (lida.operational_policy?.vigente_de ?? null) === policy.vigente_de &&
              (lida.operational_policy?.vigente_ate ?? null) === policy.vigente_ate &&
              (lida.operational_policy?.max_supply_weight_kg ?? null) === weight))
          );
        },
      },
    );
  };

  const items = data?.items ?? [];

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
      <section className="@container min-w-0 overflow-hidden rounded-lg border border-border bg-card">
        <div className="border-b border-border/60 px-5 py-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold">Serviços e valores</h2>
            <Button size="sm" className="min-h-11" onClick={openNew}>
              <Plus className="h-4 w-4" />
              Novo item
            </Button>
          </div>
          {/* A casa do estado da tabela, sob o título e na largura do cartão: "Carregando serviços…" na primeira
              leitura, com as linhas-fantasma no lugar dela; "Atualizado às" e a releitura que falha, sem apagar a
              tabela. No celular, o que não cabe passa à linha de baixo, sem cobrir o "Novo item". */}
          {/* A cópia da falha: a releitura automática da tabela que falhou não diz "Carregando" ao lado do aviso. */}
          <LinhaDeEstado id={idDaLinha} leitura={tabela} objeto="serviços" className="mt-1" />
        </div>
        {/* Lendo, a faixa do brilho anda além do corpo da tabela (o tbody não recorta): quem recorta é a caixa, sem abrir a
            rolagem lateral. */}
        <div className="min-w-0 overflow-hidden">
          <table role="table" aria-label="Serviços e valores" className="block w-full text-sm @2xl:table">
            <thead role="rowgroup" className="sr-only @2xl:not-sr-only">
              <tr role="row" className="border-b border-border/70 text-left text-xs uppercase tracking-wide text-foreground/50">
                <th scope="col" className="px-5 py-2.5 font-semibold">Serviço</th>
                <th scope="col" className="px-3 py-2.5 font-semibold">Grupo</th>
                <th scope="col" className="px-3 py-2.5 font-semibold">Unidade</th>
                <th scope="col" className="whitespace-nowrap px-3 py-2.5 text-right font-semibold">Valor unit.</th>
                <th scope="col" className="px-3 py-2.5 font-semibold">Quantidade</th>
                <th scope="col" className="w-12 px-2 py-2.5" aria-label="Ações" />
              </tr>
            </thead>
            <tbody role="rowgroup"
              // Um brilho por cartão (seção 5.2): o corpo das linhas-fantasma inteiro, nunca cada bloco.
              className={cn("block @2xl:table-row-group", lendoATabela && fantasmas.visivel && "carregando-com-brilho")}
              {...(lendoATabela ? { "aria-busy": true, "aria-describedby": idDaLinha } : {})}
              {...(chegando ? { "data-chegada": "" } : {})}
            >
              {tabela.isError && data === undefined ? (
                <tr role="row" className="block @2xl:table-row">
                  <td role="cell" colSpan={6} className="block p-3 @2xl:table-cell">
                    <FalhaNaLeitura leitura={lista} erro={tabela.error} mensagem="Não consegui carregar a tabela." focoAoSair={idDaLinha} />
                  </td>
                </tr>
              ) : data === undefined ? (
                // As linhas-fantasma da primeira leitura, com a altura da linha real; quem diz é a linha de estado.
                Array.from({ length: contagem.linhas("linhas") }, (_, ordem) => {
                  return (
                    <tr key={ordem} role="row" aria-hidden="true" data-fantasmas="" data-visivel={fantasmas.visivel ? "" : undefined} className={linhaDoPreco}>
                      <td className={tituloDoPreco}><Esqueleto forma="texto" className="w-36 max-w-full" /></td>
                      {["w-24", "w-14", "w-16", "w-16"].map((largura, i) => (
                        <td key={i} className={celulaDoPreco}><Esqueleto forma="texto" className={cn("my-2 max-w-full", largura)} /></td>
                      ))}
                      <td className={acoesDoPreco}><Esqueleto forma="bloco" className="size-10" /></td>
                    </tr>
                  );
                })
              ) : items.length === 0 ? (
                <tr role="row" className="block @2xl:table-row">
                  <td role="cell" colSpan={6} className="block px-5 py-6 text-sm text-muted-foreground @2xl:table-cell">
                    Nenhum serviço na tabela. Adicione o primeiro em "Novo item".
                  </td>
                </tr>
              ) : null}
              {items.map((it) => (
                <tr
                  key={it._docId ?? it.id}
                  role="row"
                  className={cn(linhaDoPreco, !it.ativo && "text-muted-foreground")}
                >
                  <th scope="row" role="rowheader" className={tituloDoPreco}>
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="min-w-0 font-medium text-foreground [overflow-wrap:anywhere]">{it.item}</span>
                      {!it.ativo ? <Badge variant="secondary">Inativo</Badge> : null}
                    </div>
                  </th>
                  <td role="cell" className={celulaDoPreco}>
                    <span aria-hidden="true" className={rotuloNoCelular}>Grupo</span>
                    {GRUPOS[it.grupo]?.label ?? it.grupo}
                  </td>
                  <td role="cell" className={cn(celulaDoPreco, "text-muted-foreground")}>
                    <span aria-hidden="true" className={rotuloNoCelular}>Unidade</span>
                    {it.unidade || "—"}
                  </td>
                  <td role="cell" className={cn(celulaDoPreco, "tabular-nums @2xl:text-right")}>
                    <span aria-hidden="true" className={rotuloNoCelular}>Valor unit.</span>
                    {(() => {
                      const fonte = fonteDoPreco(it as PriceListItem & { lpu_item_id?: unknown });
                      return fonte.tipo === "comercial" ? <span className="text-muted-foreground">{ROTULO_DO_COMERCIAL}</span> : fmtBRL(fonte.valor);
                    })()}
                  </td>
                  <td role="cell" className={celulaDoPreco}>
                    <span aria-hidden="true" className={rotuloNoCelular}>Quantidade</span>
                    {it.auto_source ? (
                      <Badge variant="default" className="max-w-full whitespace-normal [overflow-wrap:anywhere]">{AUTO_LABELS[it.auto_source] || it.auto_source}</Badge>
                    ) : (
                      <span className="text-muted-foreground">Manual</span>
                    )}
                  </td>
                  <td role="cell" className={acoesDoPreco}>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="size-11" aria-label={`Ações de ${it.item}`}>
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => openEdit(it)}>Editar</DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem className="text-destructive" onSelect={() => setRemoving(it)}>
                          Remover
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* A cobrança só se mostra lida: antes, os campos vazios e apagados pareciam uma taxa vazia, e um clique gravava
          a taxa 0. Lendo, o esqueleto dos campos e a seção ocupada; na falha, o aviso com "Tentar de novo". */}
      <section
        className="h-fit rounded-lg border border-border bg-card"
        aria-busy={lendoACobranca || undefined}
        aria-describedby={lendoACobranca ? idDaCobranca : undefined}
      >
        <div className="border-b border-border/60 px-5 py-3">
          <h2 className="text-sm font-semibold">Cobrança</h2>
          {/* A casa do estado da cobrança, que lê à parte da tabela: o leitor de tela e quem olha sabem que ela lê. */}
          <LinhaDeEstado id={idDaCobranca} leitura={cobranca} objeto="a cobrança" className="mt-1" />
        </div>
        {cobranca.isError && config === undefined ? (
          <div className="p-3">
            <FalhaNaLeitura
              className="sm:flex-col sm:items-start"
              leitura={leituraDaConfig}
              erro={cobranca.error}
              mensagem="Não consegui carregar a cobrança."
              focoAoSair={idDaCobranca}
            />
          </div>
        ) : config === undefined ? (
          <EsqueletoDaCobranca visivel={fantasmasDaCobranca.visivel} />
        ) : (
        <div className="space-y-4 p-5">
          <div className="space-y-1.5">
            <Label htmlFor="billing-rate">Taxa ad valorem (%)</Label>
            <Input id="billing-rate" type="number" step="0.001" value={rate} onChange={(e) => setRate(e.target.value)} />
            <p className="text-xs text-muted-foreground">Aplicada sobre o valor total do estoque.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="billing-name">Nome do cliente</Label>
            <Input id="billing-name" value={nome} onChange={(e) => setNome(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="billing-email">E-mail para envio da fatura</Label>
            <Input id="billing-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="cliente@empresa.com" />
          </div>
          <fieldset className="space-y-3">
            <legend className="text-sm font-medium">Fontes de apuração</legend>
            <p className="text-xs text-muted-foreground">Marque as fontes deste cliente e escolha a origem da quantidade em cada serviço.</p>
            {FONTES_OPERACIONAIS.map(source => (
              <label key={source} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={policy.sources.includes(source)}
                  onChange={e => setPolicy({...policy, sources: e.currentTarget.checked ? [...policy.sources, source] : policy.sources.filter(key => key !== source)})} />
                {AUTO_LABELS[source]}
              </label>
            ))}
            {policy.sources.length > 0 && <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))] gap-2">
              <div><Label htmlFor="billing-start">Vigente de</Label><Input id="billing-start" type="month" value={policy.vigente_de ?? ""} onChange={e => setPolicy({...policy, vigente_de: e.target.value || null})} /></div>
              <div><Label htmlFor="billing-end">Vigente até</Label><Input id="billing-end" type="month" value={policy.vigente_ate ?? ""} onChange={e => setPolicy({...policy, vigente_ate: e.target.value || null})} /></div>
            </div>}
            {policy.sources.some(source => source === "abastecimento_sp" || source === "abastecimento_rj") && <div>
              <Label htmlFor="billing-weight">Peso máximo por abastecimento (kg)</Label>
              <Input id="billing-weight" type="number" min="0.001" step="any" value={maxWeight} onChange={e => setMaxWeight(e.target.value)} />
            </div>}
          </fieldset>
          <BotaoDeAcao
            variant="outline"
            className="w-full"
            estado={acoes.estado("cobranca", "salvar")}
            rotulo="Salvar cobrança"
            andamento="Salvando…"
            sucesso="Cobrança salva"
            erro="Cobrança não salva"
            onClick={handleSaveConfig}
          />
        </div>
        )}
      </section>

      <Dialog open={dialogOpen} ocupado={create.isPending || update.isPending} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>{editId != null ? "Editar item" : "Novo item"}</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-4 py-2">
            <div className="space-y-1.5 col-span-2">
              <Label htmlFor="price-list-grupo">Grupo</Label>
              <Select value={form.grupo} onValueChange={(v) => setForm((s) => ({ ...s, grupo: v }))}>
                <SelectTrigger id="price-list-grupo"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(GRUPOS).map(([k, v]) => (
                    <SelectItem key={k} value={k}>{v.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5 col-span-2">
              <Label htmlFor="price-list-item">Serviço / Item</Label>
              <Input id="price-list-item" value={form.item} onChange={(e) => setForm((s) => ({ ...s, item: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="price-list-unidade">Unidade</Label>
              <Input id="price-list-unidade" readOnly={furnitureSource} value={furnitureUnit || form.unidade} onChange={(e) => setForm((s) => ({ ...s, unidade: e.target.value }))} placeholder="palete, caixa…" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="price-list-valor">Valor unitário (R$)</Label>
              {editLigado || furnitureSource ? (
                <Input id="price-list-valor" value={ROTULO_DO_COMERCIAL} readOnly disabled />
              ) : (
                <Input id="price-list-valor" type="number" step="0.0001" value={form.valor_unit} onChange={(e) => setForm((s) => ({ ...s, valor_unit: e.target.value }))} />
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="price-list-fonte">Origem da quantidade</Label>
              <Select value={form.auto_source || "manual"} onValueChange={(v) => setForm((s) => ({ ...s, auto_source: v === "manual" ? "" : v }))}>
                <SelectTrigger id="price-list-fonte" className="min-w-0 [&>span]:truncate"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="manual">Manual (digitada)</SelectItem>
                  <SelectItem value="ad_valorem">Ad Valorem (% estoque)</SelectItem>
                  <SelectItem value="mov_entrada_pecas">Entradas (peças)</SelectItem>
                  <SelectItem value="mov_saida_pecas">Saídas (peças)</SelectItem>
                  <SelectItem value="mov_count">Nº de movimentações</SelectItem>
                  {(furniture || furnitureSource) && Object.entries(AUTO_LABELS).filter(([source]) => source.startsWith("mobiliario_"))
                    .map(([source, label]) => <SelectItem key={source} value={source}>{label}</SelectItem>)}
                  {["recebimento_caixas", "inventario_pecas", "abastecimento_sp", "abastecimento_rj"].filter(source =>
                    source === form.auto_source || config?.operational_policy?.sources?.includes(source)
                  ).map(source => <SelectItem key={source} value={source}>{AUTO_LABELS[source]}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            {furnitureSource && <div className="space-y-1.5 col-span-2">
              <Label htmlFor="billing-contract-item">Item da LPU do contrato</Label>
              <Select value={form.lpu_item_id || undefined} onValueChange={v => setForm(s => ({ ...s, lpu_item_id: v }))}>
                <SelectTrigger id="billing-contract-item"><SelectValue placeholder={contract.isLoading ? "Carregando itens…" : "Selecione o item do contrato"} /></SelectTrigger>
                <SelectContent>{contract.data?.map(([id, label]) => <SelectItem key={id} value={id}>{label}</SelectItem>)}</SelectContent>
              </Select>
              {contract.isError && <FalhaNaLeitura mensagem="Não consegui carregar os itens da LPU." leitura={contract} />}
              {contract.isSuccess && !contract.data.length && <p className="text-xs text-muted-foreground">Cadastre os preços do cliente na tabela do contrato.</p>}
            </div>}
            <div className="space-y-1.5">
              <Label htmlFor="price-list-ordem">Ordem</Label>
              <Input id="price-list-ordem" type="number" value={form.ordem} onChange={(e) => setForm((s) => ({ ...s, ordem: e.target.value }))} />
            </div>
            <div className="flex items-center gap-2 col-span-2">
              <Switch id="price-list-ativo" checked={form.ativo} onCheckedChange={(v) => setForm((s) => ({ ...s, ativo: v }))} />
              <Label htmlFor="price-list-ativo">Ativo</Label>
            </div>
          </div>
          <DialogFooter>
            <DialogCancelar />
            <BotaoDeAcao estado={create.isPending || update.isPending ? "andamento" : "repouso"} rotulo="Salvar" andamento="Salvando…" onClick={handleSubmit} />
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Confirmacao
        aberta={removing !== null}
        ocupada={del.isPending}
        titulo={`Remover "${removing?.item ?? ""}"?`}
        descricao="Esta ação não pode ser desfeita."
        confirmar="Remover"
        confirmando="Removendo…"
        onConfirmar={() => { if (removing) handleDelete(removing._docId ?? removing.id); }}
        onFechar={() => setRemoving(null)}
      />
    </div>
  );
}

/**
 * A cobrança ainda lendo (carregamento v2, parte 13d): os rótulos reais e os
 * blocos no lugar dos campos e do botão, na altura deles, que entram aos 300
 * ms com o brilho. Nada é campo: fica fora da árvore de acessibilidade, e a
 * seção em volta diz que está ocupada.
 */
function EsqueletoDaCobranca({ visivel }: { visivel: boolean }) {
  const bloco = (largura: string) => (
    <span data-fantasmas="" data-visivel={visivel ? "" : undefined} className="block">
      <Esqueleto forma="bloco" className={cn("h-10", largura)} />
    </span>
  );
  // Um brilho no cartão da cobrança, nunca um por bloco (seção 5.2); o segundo cartão da tela, a 120 ms da tabela.
  return (
    <div
      className={cn("space-y-4 p-5", visivel && "carregando-com-brilho")}
      style={visivel ? ({ "--ordem": "1" } as CSSProperties) : undefined}
      aria-hidden="true"
    >
      <div className="space-y-1.5">
        <span className="text-sm font-medium leading-none">Taxa ad valorem (%)</span>
        {bloco("w-full")}
        <span className="block h-4" />
      </div>
      <div className="space-y-1.5">
        <span className="text-sm font-medium leading-none">Nome do cliente</span>
        {bloco("w-full")}
      </div>
      <div className="space-y-1.5">
        <span className="text-sm font-medium leading-none">E-mail para envio da fatura</span>
        {bloco("w-full")}
      </div>
      {bloco("w-full")}
    </div>
  );
}
