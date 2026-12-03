import { FileText } from "lucide-react";
import { useState } from "react";
import { Link } from "wouter";

import { Button } from "@/components/ui/button";
import { FalhaNaSecao } from "@/components/ui/falha-na-secao";
import { LeituraPendenteNaRegiao } from "@/components/ui/leitura-pendente";
import { leituraPendente, type LeituraPendente } from "@/lib/carregando/leitura-pendente";
import { documentosDaEdicao, FOTOS_A_VISTA, gruposDeFotosDoPortal, precoDoPortal } from "@/lib/eventos/arquivos-do-portal";
import type { EdicaoView, PrecoView } from "@/lib/eventos/tipos";
import { usePrecoDaEdicaoDoCliente } from "@/lib/eventos/use-eventos";
import { useUrlsDasFotosComEstado, type UrlsDasFotos } from "@/lib/operacao/use-urls-das-fotos";

const CARTAO = "min-w-0 rounded-xl border border-border bg-card p-4 sm:p-5 print:break-inside-avoid";
const LINK = "rounded-sm font-semibold text-primary-texto underline underline-offset-2 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-foco";

function BlocoDoPreco({ preco, pendente, urls }: { preco: PrecoView | null; pendente?: LeituraPendente; urls: Record<string, string> }) {
  const { fechado, cobre, fechadoEm, valorDeclarado, proposta } = precoDoPortal(preco);
  return (
    <section className={CARTAO}>
      <h2 className="mb-3 text-base font-extrabold text-foreground">Preço fechado</h2>
      {pendente ? (
        <LeituraPendenteNaRegiao leitura={pendente} carregando="Carregando o preço…" falha="Não foi possível carregar o preço." semCartao />
      ) : (
        <>
          {fechado ? <p className="text-2xl font-bold tabular-nums">{fechado}</p> : <p className="text-sm text-muted-foreground">Sem preço fechado</p>}
          <dl className="mt-3 space-y-2 text-sm">
            {([["Cobre", cobre], ["Fechado em", fechadoEm], ["Valor declarado", valorDeclarado]] as const).map(([nome, valor]) => valor && (
              <div key={nome} className="flex flex-wrap justify-between gap-x-3"><dt className="text-muted-foreground">{nome}</dt><dd className="min-w-0 break-words font-semibold">{valor}</dd></div>
            ))}
            {proposta && <div className="flex flex-wrap justify-between gap-x-3"><dt className="text-muted-foreground">Proposta</dt><dd className="min-w-0 break-all">{urls[proposta.caminho]
              ? <a className={LINK} href={urls[proposta.caminho]} target="_blank" rel="noreferrer">{proposta.nome}</a>
              : proposta.nome}</dd></div>}
          </dl>
        </>
      )}
    </section>
  );
}

type DadosDosArquivos = { edicao: EdicaoView; preco: PrecoView | null; arquivos: UrlsDasFotos };

function FotosEDocumentos({ edicao, preco, arquivos, fotosResolvidas, precoPendente }: DadosDosArquivos & { fotosResolvidas?: UrlsDasFotos; precoPendente: boolean }) {
  const grupos = gruposDeFotosDoPortal(edicao);
  const documentos = documentosDaEdicao(edicao, preco);
  const [expandidos, setExpandidos] = useState<string[]>([]);
  function alternar(id: string) {
    setExpandidos((abertos) => abertos.includes(id) ? abertos.filter((grupo) => grupo !== id) : [...abertos, id]);
  }
  const visiveis = (id: string, fotos: EdicaoView["fotos"]) => expandidos.includes(id) ? fotos : fotos.slice(0, FOTOS_A_VISTA);
  const caminhos = fotosResolvidas ? [] : grupos.flatMap((grupo) => visiveis(grupo.id, grupo.fotos).map((foto) => foto.caminho));
  const leituraDasFotos = useUrlsDasFotosComEstado(caminhos);
  const imagens = fotosResolvidas ?? leituraDasFotos;
  // Durante uma nova tentativa o Storage mantém as URLs anteriores na tela.
  // Uma imagem quebrada volta a montar quando a nova leitura chega, mesmo se a URL for igual.
  const [quebradas, setQuebradas] = useState<{ urls: UrlsDasFotos["urls"]; caminhos: Set<string> } | null>(null);
  const falhasDasFotos = new Set(imagens.falharam);
  if (quebradas?.urls === imagens.urls) {
    for (const caminho of quebradas.caminhos) falhasDasFotos.add(caminho);
  }
  function imagemFalhou(caminho: string) {
    setQuebradas((antes) => ({
      urls: imagens.urls,
      caminhos: new Set(antes?.urls === imagens.urls ? antes.caminhos : []).add(caminho),
    }));
  }
  const falhaNosDocumentos = documentos.some((doc) => doc.caminho && arquivos.falharam.includes(doc.caminho));
  return (
    <>
      <section className={CARTAO}>
        <h2 className="mb-3 text-base font-extrabold text-foreground">Fotos</h2>
        {grupos.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma foto registrada.</p>}
        <div className="space-y-4">
          {grupos.map((grupo) => {
            const expandido = expandidos.includes(grupo.id);
            const total = grupo.fotos.length;
            return (
              <div key={grupo.id}>
                <h3 className="mb-2 text-sm font-semibold">{[grupo.nome, grupo.dia, `${total} ${total === 1 ? "foto" : "fotos"}`].filter(Boolean).join(" · ")}</h3>
                <ul className={expandido ? "grid grid-cols-2 gap-2 sm:grid-cols-3" : "flex flex-wrap gap-2"}>
                  {visiveis(grupo.id, grupo.fotos).map((foto, index) => {
                    const url = imagens.urls[foto.caminho];
                    const alt = foto.legenda || `Foto ${index + 1} de ${grupo.nome}`;
                    return (
                      <li key={foto.id} className={expandido ? "min-w-0" : "w-[4.5rem]"}>
                        <div className="aspect-[4/3] overflow-hidden rounded-md bg-muted">
                          {url && !falhasDasFotos.has(foto.caminho)
                            ? <a href={url} target="_blank" rel="noreferrer" className="block h-full focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-foco">
                                <img alt={alt} src={url} loading="lazy" className="h-full w-full object-cover" onError={() => imagemFalhou(foto.caminho)} />
                              </a>
                            : <span className="flex h-full items-center justify-center px-1 text-center text-xs text-muted-foreground">{falhasDasFotos.has(foto.caminho) ? "Não carregou" : null}</span>}
                        </div>
                      </li>
                    );
                  })}
                </ul>
                {total >= FOTOS_A_VISTA && <Button type="button" variant="link" size="sm" className="no-print mt-1 px-0" aria-expanded={expandido} onClick={() => alternar(grupo.id)}>{expandido ? "Recolher fotos" : `Ver as ${total} fotos`}</Button>}
              </div>
            );
          })}
        </div>
        {falhasDasFotos.size > 0 && <FalhaNaSecao
          mensagem={falhasDasFotos.size === 1 ? "Uma imagem não carregou." : `${falhasDasFotos.size} imagens não carregaram.`}
          tentando={imagens.tentando}
          onTentar={imagens.tentar}
        />}
      </section>
      <section className={CARTAO}>
        <h2 className="mb-3 text-base font-extrabold text-foreground">Documentos</h2>
        {documentos.length === 0 && !precoPendente && <p className="text-sm text-muted-foreground">Nenhum documento registrado.</p>}
        <ul className="divide-y divide-border">
          {documentos.map((doc) => (
            <li key={doc.chave} className="flex items-center gap-3 py-2.5 text-sm">
              <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0 flex-1"><span className="break-words font-semibold">{doc.titulo}</span>{doc.detalhe && <p className="break-words text-xs text-muted-foreground">{doc.detalhe}</p>}</div>
              {doc.href ? <Link href={doc.href} className={LINK} aria-label={`Abrir ${doc.titulo}`}>Abrir</Link>
                : doc.caminho && arquivos.urls[doc.caminho] && <a href={arquivos.urls[doc.caminho]} target="_blank" rel="noreferrer" className={LINK} aria-label={`Abrir ${doc.titulo}`}>Abrir</a>}
            </li>
          ))}
        </ul>
        {falhaNosDocumentos && <FalhaNaSecao mensagem="Não foi possível abrir todos os arquivos." tentando={arquivos.tentando} onTentar={arquivos.tentar} />}
      </section>
    </>
  );
}

export function conteudoDaEdicaoRegistrada(edicao: EdicaoView, preco: PrecoView | null, arquivos: UrlsDasFotos, fotosResolvidas?: UrlsDasFotos, pendente?: LeituraPendente) {
  const { fechado, cobre } = precoDoPortal(preco);
  return {
    cartaoDoPreco: fechado && (
      <div className={CARTAO}><p className="text-sm font-semibold text-muted-foreground">Preço fechado</p><p className="mt-1 text-2xl font-extrabold tracking-tight tabular-nums">{fechado}</p>{cobre && <p className="mt-1 break-words text-xs font-semibold text-muted-foreground">{cobre}</p>}</div>
    ),
    blocoDoPreco: <BlocoDoPreco preco={preco} pendente={pendente} urls={arquivos.urls} />,
    fotosEDocumentos: <FotosEDocumentos key={edicao.id} edicao={edicao} preco={preco} arquivos={arquivos} fotosResolvidas={fotosResolvidas} precoPendente={Boolean(pendente)} />,
  };
}

export function useConteudoDaEdicaoRegistrada(edicao: EdicaoView | null | undefined, customerCode: string | null | undefined) {
  const autorizada = edicao && customerCode && edicao.customer_code === customerCode && edicao.status !== "rascunho" ? edicao : null;
  const leitura = usePrecoDaEdicaoDoCliente(customerCode, autorizada?.id);
  const preco = leitura.erro ? null : leitura.itens?.[0] ?? null;
  const documentos = autorizada ? documentosDaEdicao(autorizada, preco) : [];
  const caminhos = documentos.flatMap((doc) => doc.caminho ? [doc.caminho] : []);
  const arquivos = useUrlsDasFotosComEstado(caminhos);
  if (!autorizada) return {};
  return conteudoDaEdicaoRegistrada(autorizada, preco, arquivos, undefined, leituraPendente(leitura));
}
