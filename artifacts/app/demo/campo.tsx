/* A OS do Campo na demonstração, com dados fictícios, para o smoke do celular medir a rolagem. */
import "../src/index.css";
import CampoLayout from "../src/components/layout/campo-layout";
import { CampoOsView } from "../src/pages/campo/os-view";
import { fichaDaLeitura } from "../src/lib/operacao/ficha-da-os";

const ITENS = Array.from({ length: 12 }, (_, indice) => ({
  id: `ln_${indice + 1}`,
  item: `Peça de demonstração ${indice + 1}`,
  unidade: "un",
  planejado: "4",
  executado: "0",
}));

const FICHA = fichaDaLeitura("90001-01", {
  status: "em_execucao",
  edicao: 1,
  demanda: "90001",
  customer_code: "DEMO",
  cliente_nome: "Cliente Demonstração",
  servicos: ["transporte"],
  janela: { data: "2026-12-04", inicio: "08:00", fim: "18:00" },
  locais: { origem: { endereco: "Galpão demonstração" }, destino: { endereco: "Sala demonstração" } },
  equipe: [{ colaborador_id: "col_demo", nome: "Pessoa Demonstração", papel: "lider", vinculo: "proprio", no_app: true, usuario_uid: "demo-dutelog" }],
  itens: ITENS,
  etapas: [{ etapa: "saida_patio", instante: "2026-12-04T11:00:00.000Z" }],
});

export default function DemoCampo() {
  if (!FICHA) return null;
  return (
    <CampoLayout>
      <CampoOsView
        estado="pronto"
        numero="90001-01"
        ficha={FICHA}
        uid="demo-dutelog"
        pendentes={[]}
        urls={{}}
        catalogo={[]}
        erroDasFotos={null}
        agora={() => new Date("2026-12-04T15:00:00.000Z")}
        onRegistrar={() => undefined}
        onFotos={() => undefined}
      />
    </CampoLayout>
  );
}
