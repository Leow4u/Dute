/**
 * HTML do aviso "Produtos novos disponíveis no estoque".
 * Mesmo esqueleto do convite (tabelas, CSS inline, logo no domínio do app),
 * com a lista aprovada em 11/12/2026. Arial no lugar de Noka e Outfit,
 * que o cliente de e-mail não carrega.
 */
import { escapar } from "./convite-email-template.js";

export type ItemDoEmailDeEstoque = {
  codigo: string;
  nome: string;
  atributos: string[];
  foto_url?: string;
  /** Quantidade recebida. Zero é falta da NF e não conta como disponível. */
  quantidade: number;
  esperado?: number;
  diferenca?: number;
  conferencia?: "ok" | "short" | "over";
  /** Nota da própria linha. A nota do recebimento chega em `nota`. */
  justificativa?: string;
};

export type DadosDoEmailDeEstoque = {
  itens: readonly ItemDoEmailDeEstoque[];
  chegada?: string;
  nf?: string;
  link?: string;
  /** Nota do recebimento inteiro. */
  nota?: string;
  /** Total previsto na NF. */
  previsto?: number;
};

const FOTO_HTTPS = /^https:\/\/[^\s"'<>]{1,2000}$/i;
const ORIGEM_HTTPS = /^https:\/\/[^\s"'<>]+$/i;
/** Quantos itens o e-mail lista. O que passar disso vira "E mais N produtos". */
export const ITENS_MOSTRADOS_NO_EMAIL = 10;

function formatar(valor: number): string {
  return valor.toLocaleString("pt-BR", { maximumSignificantDigits: 15 });
}

export function fotoHttpsDoAviso(valor: unknown): string {
  const url = typeof valor === "string" ? valor.trim() : "";
  return FOTO_HTTPS.test(url) ? url : "";
}

function unidades(total: number): { frase: string; uma: boolean } {
  const uma = total === 1;
  return { frase: uma ? "1 unidade" : `${formatar(total)} unidades`, uma };
}

function produtos(quantidade: number): string {
  return quantidade === 1 ? "1 produto" : `${quantidade} produtos`;
}

function seloRecebidas(quantidade: number): string {
  const recebidas = quantidade === 1 ? "recebida" : "recebidas";
  return `${formatar(quantidade)} ${recebidas}`;
}

export function itemComDiferenca(item: ItemDoEmailDeEstoque): boolean {
  if (item.conferencia === "short" || item.conferencia === "over") return true;
  if (typeof item.diferenca === "number" && item.diferenca !== 0) return true;
  return typeof item.esperado === "number" && item.quantidade !== item.esperado;
}

/** Falta parcial ou sobra: o produto chegou, mas não na quantidade da NF. O zerado fica de fora. */
export function itemChegouDiferente(item: ItemDoEmailDeEstoque): boolean {
  return item.quantidade > 0 && itemComDiferenca(item);
}

/** Nada do item chegou. Continua divergente na pílula, mas não é produto disponível. */
export function itemNaoChegou(item: ItemDoEmailDeEstoque): boolean {
  return item.quantidade === 0 && itemComDiferenca(item);
}

export function fraseDaDivergencia(quantidade: number): string {
  return quantidade === 1
    ? "1 produto chegou com quantidade diferente da NF."
    : `${quantidade} produtos chegaram com quantidade diferente da NF.`;
}

export function fraseQueNaoChegou(quantidade: number): string {
  return quantidade === 1
    ? "1 produto da NF não chegou."
    : `${quantidade} produtos da NF não chegaram.`;
}

/** Frases do topo, na ordem: o que não chegou, depois o que chegou em quantidade diferente. */
export function frasesDoTopo(itens: readonly ItemDoEmailDeEstoque[]): string[] {
  const ausentes = itens.filter(itemNaoChegou).length;
  const diferentes = itens.filter(itemChegouDiferente).length;
  return [
    ...(ausentes ? [fraseQueNaoChegou(ausentes)] : []),
    ...(diferentes ? [fraseDaDivergencia(diferentes)] : []),
  ];
}

/** Com uma diferença, a nota do recebimento fica no item. Com duas ou mais, fica uma vez no topo. */
export function justificativasDoEmail(itens: readonly ItemDoEmailDeEstoque[], nota?: string): { topo?: string; porItem: Array<string | undefined> } {
  const divergentes = itens.flatMap((item, indice) => itemComDiferenca(item) ? [indice] : []);
  const porItem: Array<string | undefined> = itens.map(() => undefined);
  const reserva = nota?.trim() ?? "";
  if (divergentes.length === 1) {
    const indice = divergentes[0]!;
    porItem[indice] = itens[indice]!.justificativa?.trim() || reserva || undefined;
    return { porItem };
  }
  if (divergentes.length >= 2) {
    for (const indice of divergentes) {
      const propria = itens[indice]!.justificativa?.trim();
      if (propria) porItem[indice] = propria;
    }
    return { topo: reserva || undefined, porItem };
  }
  return { porItem };
}

/** O preheader e a linha da chegada. Os números concordam com "unidade". */
export function textoDoEstoque(dados: DadosDoEmailDeEstoque): { preheader: string; contexto: string } {
  const total = dados.itens.reduce((soma, item) => soma + item.quantidade, 0);
  const { frase, uma } = unidades(total);
  const lista = produtos(dados.itens.filter((item) => item.quantidade > 0).length);
  const guardadas = uma ? "está guardada e disponível" : "estão guardadas e disponíveis";
  const aviso = frasesDoTopo(dados.itens).map((linha) => ` ${linha}`).join("");
  const preheader = `${frase} de ${lista} já ${guardadas} para pedido.${aviso}`;
  const verbo = uma ? "É" : "São";
  const disponiveis = uma ? "já disponível" : "já disponíveis";
  const resumo = `${verbo} ${frase} de ${lista}, ${disponiveis} para pedido.${aviso}`;
  const chegada = dados.chegada?.trim() ?? "";
  if (!chegada) return { preheader, contexto: resumo };
  const nf = dados.nf?.trim() ? ` (NF ${dados.nf.trim()})` : "";
  return { preheader, contexto: `A chegada ${chegada}${nf} foi guardada. ${resumo}` };
}

function miniatura(foto: string): string {
  if (!foto) {
    return `<table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr><td width="48" height="48" bgcolor="#f5f5f3" style="width:48px;height:48px;background-color:#f5f5f3;border-radius:10px;font-size:48px;line-height:48px;">&nbsp;</td></tr></table>`;
  }
  // A URL já é uma miniatura 96×96. 48×48 nos dois lados, sem object-fit.
  // O código e o nome estão ao lado: a foto não repete o texto para o leitor de tela.
  return `<table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr><td width="48" height="48" bgcolor="#f5f5f3" style="width:48px;height:48px;background-color:#f5f5f3;border-radius:10px;line-height:0;font-size:0;"><img src="${escapar(foto)}" width="48" height="48" alt="" style="display:block;width:48px;height:48px;border:0;border-radius:10px;"></td></tr></table>`;
}

function contextoHtml(dados: DadosDoEmailDeEstoque): string {
  const { contexto } = textoDoEstoque(dados);
  const chegada = dados.chegada?.trim() ?? "";
  if (!chegada) return escapar(contexto);
  const nfBruta = dados.nf?.trim() ?? "";
  const prefixo = `A chegada ${chegada}${nfBruta ? ` (NF ${nfBruta})` : ""}`;
  const resto = contexto.startsWith(prefixo) ? contexto.slice(prefixo.length) : "";
  const nf = nfBruta ? ` (NF ${escapar(nfBruta)})` : "";
  return `A chegada <strong style="color:#161616;">${escapar(chegada)}</strong>${nf}${escapar(resto)}`;
}

function linhaDoNome(item: ItemDoEmailDeEstoque): string {
  const atributos = item.atributos.map((atributo) => escapar(atributo)).filter(Boolean);
  if (!item.nome && !atributos.length) return "";
  const nome = item.nome ? escapar(item.nome) : "";
  const complemento = atributos.length
    ? `<span style="color:#5f6368;">${nome ? "&middot; " : ""}${atributos.join(" &middot; ")}</span>`
    : "";
  return `<p style="margin:0 0 8px;font-size:14px;line-height:20px;color:#161616;">${nome}${nome && complemento ? " " : ""}${complemento}</p>`;
}

function pilula(texto: string, tom: "bege" | "laranja"): string {
  const cores = tom === "laranja"
    ? { fundo: "#fff1e6", borda: "#f6c59b", texto: "#9a3f00" }
    : { fundo: "#f7f5ee", borda: "#eee5c8", texto: "#8b6c23" };
  return `<table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr><td bgcolor="${cores.fundo}" style="background-color:${cores.fundo};border:1px solid ${cores.borda};color:${cores.texto};border-radius:999px;padding:2px 10px;font-size:12px;line-height:18px;font-weight:bold;white-space:nowrap;">${escapar(texto)}</td></tr></table>`;
}

function textoDoSelo(item: ItemDoEmailDeEstoque): { texto: string; tom: "bege" | "laranja" } {
  if (!itemComDiferenca(item) || typeof item.esperado !== "number") return { texto: seloRecebidas(item.quantidade), tom: "bege" };
  const base = `${formatar(item.quantidade)} de ${formatar(item.esperado)} da NF`;
  const sobra = item.conferencia === "over" || (item.conferencia !== "short" && (item.diferenca ?? 0) > 0);
  return { texto: sobra ? `${base} (sobra)` : base, tom: "laranja" };
}

function justificativaHtml(texto: string | undefined, margem: string): string {
  if (!texto) return "";
  return `<p style="margin:${margem};font-size:12px;line-height:18px;color:#5f6368;"><strong style="font-weight:bold;">Justificativa da Dutelog:</strong> <em>${escapar(texto)}</em></p>`;
}

function faixaDeResumo(dados: DadosDoEmailDeEstoque): string {
  const divergentes = dados.itens.filter(itemComDiferenca).length;
  const recebidas = dados.itens.reduce((soma, item) => soma + item.quantidade, 0);
  const recebidasTexto = recebidas === 1 ? "1 unidade recebida" : `${formatar(recebidas)} unidades recebidas`;
  const rotulos: Array<{ texto: string; tom: "bege" | "laranja" }> = [];
  const temPrevisto = typeof dados.previsto === "number" || dados.itens.some((item) => typeof item.esperado === "number");
  if (divergentes > 0 && temPrevisto) {
    const previsto = typeof dados.previsto === "number"
      ? dados.previsto
      : dados.itens.reduce((soma, item) => soma + (item.esperado ?? 0), 0);
    rotulos.push({ texto: `${formatar(recebidas)} de ${formatar(previsto)} unidades da NF`, tom: "bege" });
    rotulos.push({
      texto: divergentes === 1 ? "1 produto com diferença" : `${divergentes} produtos com diferença`,
      tom: "laranja",
    });
  } else {
    rotulos.push({ texto: recebidasTexto, tom: "bege" });
    if (divergentes > 0) {
      rotulos.push({
        texto: divergentes === 1 ? "1 produto com diferença" : `${divergentes} produtos com diferença`,
        tom: "laranja",
      });
    }
  }
  const celulas = rotulos.map((rotulo) => `<td class="pilula" style="padding:0 8px 6px 0;" valign="top">${pilula(rotulo.texto, rotulo.tom)}</td>`).join("");
  return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 24px;"><tr>${celulas}</tr></table>`;
}

function linhaDoItem(item: ItemDoEmailDeEstoque, ultimo: boolean, nota?: string): string {
  const foto = fotoHttpsDoAviso(item.foto_url);
  const borda = ultimo ? "" : "border-bottom:1px solid #ecece8;";
  const selo = textoDoSelo(item);
  return `<tr><td style="padding:16px 0;${borda}">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>
<td width="48" valign="top" style="width:48px;padding-right:14px;">${miniatura(foto)}</td>
<td valign="top">
<p style="margin:0 0 3px;font-family:'Courier New',Courier,monospace;font-size:14px;line-height:20px;font-weight:bold;color:#161616;word-break:break-all;overflow-wrap:anywhere;">${escapar(item.codigo)}</p>
${linhaDoNome(item)}
${pilula(selo.texto, selo.tom)}
${justificativaHtml(nota, "6px 0 0")}
</td></tr></table></td></tr>`;
}

/** O HTML do aviso. Foto só entra com https; sem foto, o quadrado cinza. No máximo 10 itens. */
export function avisoEstoqueHtml(dados: DadosDoEmailDeEstoque, endereco: string): string {
  const base = endereco.trim().replace(/\/$/, "");
  const origem = ORIGEM_HTTPS.test(base) ? base : "";
  const caminho = dados.link?.startsWith("/") ? dados.link : "/portal/estoque";
  const link = origem ? escapar(`${origem}${caminho}`) : "";
  const logo = origem ? escapar(`${origem}/dutelog-logo.png`) : "";
  const { preheader } = textoDoEstoque(dados);
  const notas = justificativasDoEmail(dados.itens, dados.nota);
  const visiveis = dados.itens.slice(0, ITENS_MOSTRADOS_NO_EMAIL);
  const restantes = dados.itens.length - visiveis.length;
  const mais = restantes > 0
    ? `<p style="margin:16px 0 0;font-size:14px;line-height:22px;color:#515454;">E mais ${restantes} ${restantes === 1 ? "produto" : "produtos"}.</p>`
    : "";
  const botao = link
    ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 28px;"><tr><td class="btn" align="center" bgcolor="#e71c23" style="border-radius:6px;mso-padding-alt:15px 28px;"><a href="${link}" style="display:inline-block;padding:15px 28px;font-size:16px;line-height:22px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:6px;">Ver estoque</a></td></tr></table>
<p style="margin:0 0 8px;font-size:13px;line-height:21px;color:#515454;">O botão não abriu? Copie e cole este link no navegador:</p>
<p style="margin:0;font-size:12px;line-height:20px;word-break:break-all;overflow-wrap:anywhere;"><a href="${link}" style="color:#0054ce;text-decoration:underline;word-break:break-all;">${link}</a></p>`
    : "";
  const marca = logo
    ? `<img src="${logo}" width="200" alt="Dutelog Soluções Logísticas" style="display:block;width:200px;max-width:100%;height:auto;border:0;">`
    : `<p style="margin:0;font-size:20px;line-height:28px;font-weight:bold;color:#e71c23;">DUTELOG</p>`;
  return `<!doctype html>
<html lang="pt-BR" dir="ltr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Produtos novos disponíveis no estoque · Dutelog</title>
<style>@media only screen and (max-width:480px){.pad{padding:24px 20px !important;}.pad-h{padding:22px 20px !important;}.outer{padding:16px 8px !important;}.btn a{display:block !important;}.pilula{display:block !important;}}</style></head>
<body style="margin:0;padding:0;background-color:#f5f5f3;color:#161616;font-family:Arial,Helvetica,sans-serif;">
<div lang="pt-BR" dir="ltr">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${escapar(preheader)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f5f5f3;"><tr><td class="outer" align="center" style="padding:32px 16px;">
<!--[if mso]><table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;background-color:#ffffff;border:1px solid #e5e5e1;border-radius:12px;">
<tr><td class="pad-h" style="padding:28px 32px;border-bottom:1px solid #e5e5e1;">${marca}</td></tr>
<tr><td class="pad" style="padding:32px;">
<h1 style="margin:0 0 12px;font-size:26px;line-height:34px;font-weight:bold;letter-spacing:-0.5px;font-family:Arial,Helvetica,sans-serif;">Produtos novos disponíveis no estoque</h1>
<p style="margin:0 0 14px;font-size:16px;line-height:26px;color:#515454;">${contextoHtml(dados)}</p>
${justificativaHtml(notas.topo, "0 0 14px")}
${faixaDeResumo(dados)}
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-top:1px solid #ecece8;border-bottom:1px solid #ecece8;">
${visiveis.map((item, indice) => linhaDoItem(item, indice === visiveis.length - 1, notas.porItem[indice])).join("\n")}
</table>
${mais}
<p style="margin:24px 0 20px;font-size:15px;line-height:24px;color:#515454;">Consulte o saldo atual no estoque.</p>
${botao}
</td></tr>
<tr><td class="pad-h" style="padding:24px 32px;border-top:1px solid #e5e5e1;"><p style="margin:0 0 12px;font-size:12px;line-height:20px;color:#515454;">Você recebe este aviso porque ele está ligado no seu cadastro de contato no portal Dutelog.</p><p style="margin:0;font-size:12px;line-height:20px;color:#515454;">Dutelog Soluções Logísticas</p></td></tr>
</table><!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></div></body></html>`;
}
