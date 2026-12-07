import { useId, type ReactNode } from "react";

import { BotaoDeAcao, type EstadoDaAcao } from "@/components/ui/botao-de-acao";
import { Dialog, DialogCancelar, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { FormDoRegistro, PrevistoDoFormulario } from "@/lib/eventos/ficha";
import type { ValorDoPreco } from "@/lib/eventos/proposta";
import { CamposDoPreco } from "./campos-do-preco";

/**
 * Os diálogos da ficha da edição na Armazenagem (eventos, parte 8): o
 * registro e a correção de um momento, a entrega do pedido, o previsto, o
 * "Separar até", onde, a equipe e o momento das fotos. Com a gravação em
 * andamento, nada fecha o diálogo; a recusa do servidor fica nele, com a
 * frase dele, e o botão diz "Tentar de novo" depois de um resultado incerto
 * (pelo `rotulo`). Só rótulos e campos.
 */

export type BaseDoDialogo = {
  estado: EstadoDaAcao;
  erro: string | null;
  /** "Tentar de novo" depois de um resultado incerto. */
  rotulo?: string;
  onConfirmar: () => void;
  onFechar: () => void;
};

export type OpcaoDeMomento = { id: string; titulo: string };

function DialogoDaFicha({
  titulo,
  descricao,
  estado,
  erro,
  rotulo,
  rotuloPadrao,
  andamento,
  onConfirmar,
  onFechar,
  children,
}: BaseDoDialogo & { titulo: string; descricao?: string; rotuloPadrao: string; andamento: string; children?: ReactNode }) {
  return (
    <Dialog
      open
      ocupado={estado === "andamento"}
      onOpenChange={(aberto) => {
        if (!aberto) onFechar();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{titulo}</DialogTitle>
          {descricao ? <DialogDescription>{descricao}</DialogDescription> : null}
        </DialogHeader>
        {children ? <div className="flex flex-col gap-3">{children}</div> : null}
        {erro ? (
          <p role="alert" className="text-sm font-semibold text-destructive">
            {erro}
          </p>
        ) : null}
        <DialogFooter>
          <DialogCancelar>Voltar</DialogCancelar>
          <BotaoDeAcao estado={estado} rotulo={rotulo ?? rotuloPadrao} andamento={andamento} onClick={onConfirmar} />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Campo({ rotulo, children }: { rotulo: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{rotulo}</Label>
      {children(id)}
    </div>
  );
}

export function PrecoDialogo({ valor, onPreco, progresso, ...base }: BaseDoDialogo & { valor: ValorDoPreco; onPreco: (valor: ValorDoPreco) => void; progresso: number | null }) {
  const erroDoCampo = base.erro === "Informe o preço fechado" ? base.erro : null;
  return (
    <DialogoDaFicha {...base} erro={erroDoCampo ? null : base.erro} titulo="Preço fechado" rotuloPadrao="Fechar preço" andamento="Fechando preço…">
      <CamposDoPreco valor={valor} aoMudar={onPreco} ocupado={base.estado === "andamento"} erro={erroDoCampo} progresso={progresso} />
    </DialogoDaFicha>
  );
}

export function FecharEdicaoDialogo({ falta, ...base }: BaseDoDialogo & { falta: string | null }) {
  return <DialogoDaFicha {...base} titulo="Fechar a edição" descricao={falta ?? undefined} rotuloPadrao="Fechar edição" andamento="Fechando…" />;
}

function Texto({ rotulo, valor, onValor, tipo = "text", longo = false }: { rotulo: string; valor: string; onValor: (valor: string) => void; tipo?: string; longo?: boolean }) {
  return (
    <Campo rotulo={rotulo}>
      {(id) =>
        longo ? (
          <Textarea id={id} value={valor} onChange={(evento) => onValor(evento.target.value)} rows={3} />
        ) : (
          <Input id={id} type={tipo} value={valor} onChange={(evento) => onValor(evento.target.value)} />
        )
      }
    </Campo>
  );
}

function EscolhaDoMomento({ momentos, momentoId, onMomento }: { momentos: readonly OpcaoDeMomento[]; momentoId: string; onMomento: (id: string) => void }) {
  return (
    <Campo rotulo="Momento">
      {(id) => (
        <select
          id={id}
          value={momentoId}
          onChange={(evento) => onMomento(evento.target.value)}
          className="h-10 rounded-md border border-input bg-background px-3 text-base text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-foco max-md:min-h-11 md:text-sm"
        >
          {momentos.map((momento) => (
            <option key={momento.id} value={momento.id}>
              {momento.titulo}
            </option>
          ))}
        </select>
      )}
    </Campo>
  );
}

const TITULO_DO_MODO: Record<FormDoRegistro["modo"], string> = {
  registrar: "Registrar",
  registrar_fim: "Registrar fim",
  corrigir: "Corrigir",
  entrega: "Registrar a entrega",
};

/**
 * Registrar, registrar o fim ou corrigir um momento; na entrega do pedido,
 * quem levou, a placa e quem recebeu, sem a hora (ela vem do pedido). Pelo
 * "Registrar momento" do cabeçalho, a pessoa escolhe o momento antes.
 */
export function RegistroDialogo({
  momento,
  form,
  onForm,
  comFim,
  momentos,
  onMomento,
  ...base
}: BaseDoDialogo & {
  /** O nome do momento. */
  momento: string;
  /** O momento tem fim (o previsto com o "Até", o outro, ou o feito já com o fim): sem ele, o diálogo não pede o Fim. */
  comFim: boolean;
  form: FormDoRegistro;
  onForm: (form: FormDoRegistro) => void;
  /** Os momentos que se registram, quando a pessoa escolhe (o "Registrar momento"). */
  momentos?: readonly OpcaoDeMomento[];
  onMomento?: (id: string) => void;
}) {
  const muda = (campo: keyof FormDoRegistro) => (valor: string) => onForm({ ...form, [campo]: valor });
  const comHora = form.modo === "registrar" || (form.modo === "corrigir" && !form.soObservacao);
  return (
    <DialogoDaFicha {...base} titulo={TITULO_DO_MODO[form.modo]} descricao={momento} rotuloPadrao="Salvar" andamento="Salvando…">
      {momentos && onMomento ? <EscolhaDoMomento momentos={momentos} momentoId={form.momento_id} onMomento={onMomento} /> : null}
      {form.modo === "entrega" ? (
        <>
          <Texto rotulo="Quem levou" valor={form.quem_levou} onValor={muda("quem_levou")} />
          <Texto rotulo="Placa" valor={form.placa} onValor={muda("placa")} />
          <Texto rotulo="Quem recebeu" valor={form.quem_recebeu} onValor={muda("quem_recebeu")} />
        </>
      ) : null}
      {comHora ? <Texto rotulo="Início" tipo="datetime-local" valor={form.inicio} onValor={muda("inicio")} /> : null}
      {(comHora && comFim) || form.modo === "registrar_fim" ? <Texto rotulo="Fim" tipo="datetime-local" valor={form.fim} onValor={muda("fim")} /> : null}
      <Texto rotulo="Observação" valor={form.observacao} onValor={muda("observacao")} longo />
    </DialogoDaFicha>
  );
}

/** O previsto de um momento: a hora é opcional na tela; a da entrega no local, o servidor recusa sem ela. */
export function PrevistoDialogo({
  momento,
  comFim,
  previsto,
  onPrevisto,
  ...base
}: BaseDoDialogo & { momento: string; comFim: boolean; previsto: PrevistoDoFormulario; onPrevisto: (previsto: PrevistoDoFormulario) => void }) {
  const muda = (campo: keyof PrevistoDoFormulario) => (valor: string) => onPrevisto({ ...previsto, [campo]: valor });
  return (
    <DialogoDaFicha {...base} titulo="Editar o previsto" descricao={momento} rotuloPadrao="Salvar" andamento="Salvando…">
      <Texto rotulo="Data" tipo="date" valor={previsto.data} onValor={muda("data")} />
      <Texto rotulo="Hora" tipo="time" valor={previsto.hora} onValor={muda("hora")} />
      {comFim ? <Texto rotulo="Até" tipo="time" valor={previsto.ate} onValor={muda("ate")} /> : null}
      <Texto rotulo="Local" valor={previsto.local} onValor={muda("local")} />
      <Texto rotulo="Observação" valor={previsto.observacao} onValor={muda("observacao")} longo />
    </DialogoDaFicha>
  );
}

export function SepararAteDialogo({ separarAte, onSepararAte, ...base }: BaseDoDialogo & { separarAte: string; onSepararAte: (valor: string) => void }) {
  return (
    <DialogoDaFicha {...base} titulo="Separar até" rotuloPadrao="Salvar" andamento="Salvando…">
      <Texto rotulo="Separar até" tipo="date" valor={separarAte} onValor={onSepararAte} />
    </DialogoDaFicha>
  );
}

export type OndeDoFormulario = { local: string; endereco: string; contato: string; telefone: string };

export function OndeDialogo({ onde, onOnde, ...base }: BaseDoDialogo & { onde: OndeDoFormulario; onOnde: (onde: OndeDoFormulario) => void }) {
  const muda = (campo: keyof OndeDoFormulario) => (valor: string) => onOnde({ ...onde, [campo]: valor });
  return (
    <DialogoDaFicha {...base} titulo="Onde" rotuloPadrao="Salvar" andamento="Salvando…">
      <Texto rotulo="Local" valor={onde.local} onValor={muda("local")} />
      <Texto rotulo="Endereço" valor={onde.endereco} onValor={muda("endereco")} />
      <Texto rotulo="Contato" valor={onde.contato} onValor={muda("contato")} />
      <Texto rotulo="Telefone" tipo="tel" valor={onde.telefone} onValor={muda("telefone")} />
    </DialogoDaFicha>
  );
}

export type EquipeDoFormulario = { estoquistas: string; do_cliente: string; veiculo: string; contato_no_local: string; observacoes_dutelog: string };

export function EquipeDialogo({ equipe, onEquipe, ...base }: BaseDoDialogo & { equipe: EquipeDoFormulario; onEquipe: (equipe: EquipeDoFormulario) => void }) {
  const muda = (campo: keyof EquipeDoFormulario) => (valor: string) => onEquipe({ ...equipe, [campo]: valor });
  return (
    <DialogoDaFicha {...base} titulo="Equipe e veículo" rotuloPadrao="Salvar" andamento="Salvando…">
      <Texto rotulo="Estoquistas" valor={equipe.estoquistas} onValor={muda("estoquistas")} />
      <Texto rotulo="Do cliente" valor={equipe.do_cliente} onValor={muda("do_cliente")} />
      <Texto rotulo="Veículo" valor={equipe.veiculo} onValor={muda("veiculo")} />
      <Texto rotulo="Contato no local" valor={equipe.contato_no_local} onValor={muda("contato_no_local")} />
      <Texto rotulo="Observações da Dutelog" valor={equipe.observacoes_dutelog} onValor={muda("observacoes_dutelog")} longo />
    </DialogoDaFicha>
  );
}

/** As fotos escolhidas vão para um momento: a pessoa diz qual antes de subir. */
export function FotosDialogo({
  quantas,
  momentos,
  momentoId,
  onMomento,
  onEnviar,
  onFechar,
}: {
  quantas: number;
  momentos: readonly OpcaoDeMomento[];
  momentoId: string;
  onMomento: (id: string) => void;
  onEnviar: () => void;
  onFechar: () => void;
}) {
  return (
    <DialogoDaFicha
      titulo="Adicionar fotos"
      descricao={quantas === 1 ? "1 foto" : `${quantas} fotos`}
      estado="repouso"
      erro={null}
      rotuloPadrao="Enviar"
      andamento="Enviando…"
      onConfirmar={onEnviar}
      onFechar={onFechar}
    >
      <EscolhaDoMomento momentos={momentos} momentoId={momentoId} onMomento={onMomento} />
    </DialogoDaFicha>
  );
}
