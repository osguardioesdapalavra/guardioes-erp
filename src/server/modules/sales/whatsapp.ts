/**
 * Botão de WhatsApp com mensagem pronta (10/12/2026, fase 1 de "Mensagens ao cliente").
 * Os textos ficam TODOS aqui (TEMPLATES): a fase 2 transforma este objeto na tela de edição (erp.message_templates
 * guarda só o que for editado; o que não foi editado vem daqui).
 * Abre https://api.whatsapp.com/send?phone=55{número}&text={mensagem} (o wa.me estraga emojis no computador). Marketplaces (Mercado Livre, Amazon, Shopee, TikTok) não têm botão:
 * a regra deles proíbe contato fora da plataforma. Cancelado/estornado: sem botão.
 */

export const SITE = "https://osguardioesdapalavra.com.br";
export const LINKS = {
  album: `${SITE}/origem`,
  loja: `${SITE}/#kits`,
  avaliacao: "https://www.instagram.com/osguardioesdapalavra/",
  /** Correios: site dos Correios. Jadlog e outras: Melhor Rastreio (do Melhor Envio), que reconhece a transportadora pelo código. */
  rastreio: (code: string, carrier?: string | null) => isCorreios(code, carrier)
    ? `https://rastreamento.correios.com.br/app/index.php?objetos=${encodeURIComponent(code)}`
    : `https://www.melhorrastreio.com.br/app/${carrierSlug(carrier)}/${encodeURIComponent(code)}`,
};
export const PREVISAO_ENVIO = "até 3 dias úteis";

/** Transportadora no endereço do Melhor Rastreio (ex.: https://www.melhorrastreio.com.br/app/jadlog/644421411). */
export function carrierSlug(carrier?: string | null) {
  const c = String(carrier ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (!c || c.includes("jadlog")) return "jadlog";
  return c.split(/[^a-z0-9]+/).filter(Boolean)[0] ?? "jadlog";
}

/** É dos Correios? Pela transportadora da etiqueta; sem etiqueta, pelo formato do código (AA123456789BR). */
export function isCorreios(code: string, carrier?: string | null) {
  if (carrier) return /correios/i.test(carrier);
  return /^[A-Z]{2}\d{9}[A-Z]{2}$/i.test(code.trim());
}

export type TemplateKey =
  | "confirmado" | "separado" | "enviado" | "chegou" | "avaliacao" | "recompra" | "nao_pagou" | "pagamento_recusado"
  | "lojista_recebido" | "lojista_enviado" | "lojista_chegou";

/** *asteriscos* = negrito no WhatsApp. Variáveis: {primeiro_nome} {pedido} {kit} {rastreio} {link_rastreio} {previsao_envio} {link_album} {link_loja} {link_avaliacao} */
export const TEMPLATES: Record<TemplateKey, { label: string; body: string }> = {
  confirmado: { label: "Pedido confirmado", body:
`Oi, {primeiro_nome}! Aqui é o Daniel, dos Guardiões da Palavra 😊
Recebemos o seu pedido *{pedido}* ({kit}) e ficamos muito felizes! 🙌
Ele será postado em {previsao_envio} e eu te aviso em cada etapa.
Que esses Guardiões levem boas conversas sobre a Palavra para a sua casa. Deus abençoe a sua família! 💛` },
  separado: { label: "Separado / em preparação", body:
`{primeiro_nome}, passando para contar: o seu pedido *{pedido}* já está separado e sendo preparado com todo o cuidado 📦✨
Assim que ele sair para envio, te mando o código de rastreio.` },
  enviado: { label: "Enviado", body:
`Boa notícia, {primeiro_nome}! 🚚 Os seus Guardiões já estão a caminho.
Código de rastreio: *{rastreio}*
Acompanhe aqui: {link_rastreio}
Qualquer coisa, é só me chamar por aqui 🙏` },
  chegou: { label: "Chegou?", body:
`{primeiro_nome}, os Guardiões chegaram? 😍

Sabia que eles têm um *álbum digital*? Lá você marca quem saiu, acompanha quantos faltam pra completar os 15 e desbloqueia a história e a missão de cada Guardião! 🛡️📖

É só escanear o QR da ficha ou entrar aqui: {link_album}

E me conta: quem saiu pra vocês? Se puder, manda uma foto, eu adoro ver! 📸` },
  avaliacao: { label: "Pedir avaliação", body:
`Oi, {primeiro_nome}! Espero que a família esteja curtindo os Guardiões 😊
Posso te pedir um favor? Sua opinião ajuda muito outras famílias a conhecerem o projeto: {link_avaliacao}
Obrigado de coração! 💛` },
  recompra: { label: "Recompra", body:
`Oi, {primeiro_nome}! Já são quantos Guardiões na coleção aí? 👀
Faltam alguns para completar os 15! Se quiser continuar a aventura, é por aqui: {link_loja}` },
  nao_pagou: { label: "Iniciou e não pagou", body:
`Oi, {primeiro_nome}! Aqui é o Daniel, dos Guardiões da Palavra 😊
Percebi que você começou um pedido ({kit}), mas ele ficou aguardando pagamento. Ficou alguma dúvida? Se quiser, te ajudo a concluir por aqui.` },
  pagamento_recusado: { label: "Problema no pagamento", body:
`Oi, {primeiro_nome}! Vi que o pagamento do seu pedido *{pedido}* não foi aprovado. Acontece bastante com cartão, fica tranquilo(a) 🙂
Se quiser, dá para pagar por *Pix* em poucos segundos. Posso te ajudar?` },
  lojista_recebido: { label: "Lojista · Pedido recebido", body:
`Olá, {primeiro_nome}! Aqui é o Daniel, dos Guardiões da Palavra. Recebemos o pedido *{pedido}* da sua loja. Vou separar tudo e te aviso quando for despachado. Obrigado pela parceria! 🙏` },
  lojista_enviado: { label: "Lojista · Enviado", body:
`Olá, {primeiro_nome}! O pedido *{pedido}* da sua loja foi despachado 🚚 Rastreio: *{rastreio}* ({link_rastreio}). Qualquer coisa, estou à disposição.` },
  lojista_chegou: { label: "Lojista · Chegou?", body:
`Olá, {primeiro_nome}! O pedido *{pedido}* chegou certinho? Se precisar de material de divulgação ou de reposição, é só me chamar. Boas vendas! 💛` },
};

/** Em Recuperar vendas, depois do "Iniciou e não pagou": o link do site com o kit e o cupom (o do Mercado Pago expira). */
export const RECOVERY_LINK_LINE = "Se quiser fazer de novo, é por aqui: {link}";

const MARKETPLACES = new Set(["mercado_livre", "amazon", "shopee", "tiktok"]);
const LOJISTA_CHANNELS = new Set(["portal", "revenda", "ponto_venda"]);

/** Só números; tira o 55 da frente se já vier; vale com DDD + número (10 ou 11 dígitos). */
export function normalizePhone(raw: unknown): string | null {
  let d = String(raw ?? "").replace(/\D/g, "");
  if (d.length >= 12 && d.startsWith("55")) d = d.slice(2);
  if (d.length === 11 || d.length === 10) return d;
  return null;
}

/** "FABIANE SILVA" → "Fabiane" */
export function firstName(name: string | null | undefined) {
  const w = String(name ?? "").trim().split(/\s+/)[0] ?? "";
  return w ? w.charAt(0).toLocaleUpperCase("pt-BR") + w.slice(1).toLocaleLowerCase("pt-BR") : "";
}

export type WhatsOrder = {
  status: string; channel: string; modality: string; refundedAt?: Date | string | null;
  customerName: string | null; phone: unknown; reseller?: boolean | null;
};

export type WhatsPlan =
  | { show: false }
  | { show: true; phone: string | null; options: TemplateKey[]; lojista: boolean };

/** Que mensagens o pedido oferece (a primeira é a padrão). */
export function whatsPlan(o: WhatsOrder): WhatsPlan {
  if (MARKETPLACES.has(o.channel)) return { show: false };
  if (o.status === "cancelado" || o.refundedAt) return { show: false };
  const lojista = o.modality === "consignacao" || LOJISTA_CHANNELS.has(o.channel) || !!o.reseller;
  let options: TemplateKey[];
  if (lojista) {
    options = o.status === "enviado" ? ["lojista_enviado", "lojista_chegou"] : o.status === "entregue" ? ["lojista_chegou"] : ["lojista_recebido"];
  } else {
    options = o.status === "aberto" ? ["nao_pagou"]
      : o.status === "pago" ? ["confirmado", "separado"]
      : o.status === "em_producao" || o.status === "pronto" ? ["separado", "confirmado"]
      : o.status === "enviado" ? ["enviado", "chegou"]
      : o.status === "entregue" ? ["chegou", "avaliacao", "recompra"] : [];
  }
  if (!options.length) return { show: false };
  return { show: true, phone: normalizePhone(o.phone), options, lojista };
}

export type MessageVars = { customerName: string | null; pedido: string; kit?: string | null; rastreio?: string | null; carrier?: string | null; link?: string | null };

export function renderMessage(body: string, v: MessageVars) {
  const r = (v.rastreio ?? "").trim();
  const map: Record<string, string> = {
    primeiro_nome: firstName(v.customerName) || "tudo bem", pedido: v.pedido, kit: v.kit ?? "",
    rastreio: r || "(em breve)", link_rastreio: r ? LINKS.rastreio(r, v.carrier) : "", previsao_envio: PREVISAO_ENVIO,
    link_album: LINKS.album, link_loja: LINKS.loja, link_avaliacao: LINKS.avaliacao, link: v.link ?? LINKS.loja,
  };
  return body.replace(/\{(\w+)\}/g, (m, k) => map[k] ?? m);
}

/** api.whatsapp.com e não wa.me: o redirecionamento do wa.me estraga os emojis (aparecem como �) no WhatsApp do computador. */
export const waLink = (phone: string, text: string) => `https://api.whatsapp.com/send?phone=55${phone}&text=${encodeURIComponent(text)}`;
