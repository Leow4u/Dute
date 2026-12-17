import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { conviteHtml } from "./convite-email-template.js";
import { linkMagicoConfiavel, perfilDoEmail } from "./convite-email.js";

describe("e-mail único do convite", () => {
  const link = "https://app.dutelog.com.br/convite?invite=0123456789abcdef0123456789abcdef&mode=signIn&oobCode=teste";

  it("é um convite só, com o botão, as 72 horas e o uso único", () => {
    const html = conviteHtml({ nome: "Maria", email: "maria.exemplo@demo-btg.com.br", link, perfil: "Cliente · DEMO-BTG" });
    assert.match(html, /Seu acesso ao Dute App está pronto/);
    assert.match(html, /Acessar e definir minha senha/);
    assert.match(html, /válido por 72 horas e de uso único/);
    assert.match(html, /Não vamos pedir para confirmar outro e-mail/);
    assert.match(html, /Cliente · DEMO-BTG/);
    assert.match(html, /portal do cliente DEMO-BTG/);
    assert.doesNotMatch(html, /Aceitar convite|confirmar seu e-mail|Já confirmei|segundo e-mail/i);
    assert.ok(html.includes(link.replaceAll("&", "&amp;")));
  });

  it("o link mágico tem de ser https e trazer o token", () => {
    const token = "0123456789abcdef0123456789abcdef";
    assert.equal(linkMagicoConfiavel(`https://app.dutelog.com.br/convite?invite=${token}&oobCode=1`, token), true);
    assert.equal(linkMagicoConfiavel("http://app.dutelog.com.br/convite?invite=" + token, token), false);
    assert.equal(linkMagicoConfiavel("https://evil.example/convite", token), false);
    assert.equal(perfilDoEmail("cliente", "DEMO-BTG"), "Cliente · DEMO-BTG");
    assert.equal(perfilDoEmail("wms", "Dutelog"), "Operação WMS");
  });
});
