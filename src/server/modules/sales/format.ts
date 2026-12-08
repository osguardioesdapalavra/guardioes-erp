/** Formatação e rótulos de pedidos (sem acesso a banco; usado nas telas e nos serviços). */

export const ORDER_STATUSES = ["aberto", "pago", "em_producao", "pronto", "enviado", "entregue", "cancelado"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const ORDER_KINDS = ["pre_venda", "pronta_entrega"] as const;
export type OrderKind = (typeof ORDER_KINDS)[number];
export const ORDER_CHANNELS = ["site", "mercado_livre", "amazon", "shopee", "tiktok", "ponto_venda", "revenda", "manual", "instagram", "whatsapp", "evento", "outro", "portal"] as const;
export type OrderChannel = (typeof ORDER_CHANNELS)[number];

export const STATUS_LABEL: Record<OrderStatus, string> = {
  aberto: "Aguardando pagamento", pago: "Pago", em_producao: "Em produção", pronto: "Separado para envio",
  enviado: "Enviado", entregue: "Entregue", cancelado: "Cancelado",
};
export const KIND_LABEL: Record<OrderKind, string> = { pre_venda: "Pré-venda", pronta_entrega: "Pronta entrega" };
export const CHANNEL_LABEL: Record<OrderChannel, string> = {
  site: "Site", mercado_livre: "Mercado Livre", amazon: "Amazon", shopee: "Shopee", tiktok: "TikTok Shop",
  ponto_venda: "Consignado (ponto de venda)", revenda: "Revenda (lojista)", manual: "Venda direta",
  instagram: "Instagram", whatsapp: "WhatsApp", evento: "Eventos e feiras", outro: "Outro", portal: "Portal do Lojista",
};

/**
 * Canais agrupados como o Daniel enxerga a venda (06/12):
 * digitais (site, Embaixador, marketplaces), direto com você e atacado/PDV.
 * "site_embaixador" não é canal gravado: é pedido do site com cupom de Embaixador (partner_id).
 */
export const CHANNEL_GROUPS = [
  { label: "Vendas digitais", channels: ["site", "site_embaixador", "mercado_livre", "amazon", "shopee", "tiktok"] },
  { label: "Venda direta", channels: ["manual", "whatsapp", "instagram", "evento"] },
  { label: "Atacado e PDV", channels: ["revenda", "portal", "ponto_venda"] },
  { label: "Outros", channels: ["outro"] },
] as const;
export type ChannelFilter = OrderChannel | "site_embaixador";
export const CHANNEL_FILTER_LABEL: Record<ChannelFilter, string> = { ...CHANNEL_LABEL, site_embaixador: "Site · Embaixador" };
export const DIGITAL_CHANNELS: OrderChannel[] = ["site", "mercado_livre", "amazon", "shopee", "tiktok"];
/** canal que aparece na tela: site com Embaixador vira "Site · Embaixador" */
export const channelLabel = (o: { channel: OrderChannel; partnerId?: string | null }) =>
  o.channel === "site" && o.partnerId ? "Site · Embaixador" : CHANNEL_LABEL[o.channel];

export const ORDER_MODALITIES = ["venda", "faturada", "consignacao", "cortesia"] as const;
export type OrderModality = (typeof ORDER_MODALITIES)[number];
export const MODALITY_LABEL: Record<OrderModality, string> = {
  venda: "Venda", faturada: "Faturada (a prazo)", consignacao: "Consignação", cortesia: "Cortesia",
};
export const MODALITY_HELP: Record<OrderModality, string> = {
  venda: "Cliente paga na compra: site, marketplaces, WhatsApp, Instagram, eventos e venda direta.",
  faturada: "Revendedor leva agora e paga no vencimento. Vira a receber no Financeiro.",
  consignacao: "A mercadoria fica no cliente e continua sua. No acerto, o que vendeu vira venda e a receber.",
  cortesia: "Brinde, doação ou permuta: R$ 0, sai do estoque e fica registrado o motivo.",
};

/** Situação como o Daniel lê, conforme a modalidade (o banco usa os mesmos status). */
export function statusLabel(status: OrderStatus, modality: OrderModality = "venda") {
  if (modality === "consignacao") {
    return ({ aberto: "Rascunho", pago: "Rascunho", em_producao: "Rascunho", pronto: "Rascunho",
      enviado: "Em consignação", entregue: "Encerrado", cancelado: "Cancelado" } as const)[status];
  }
  if ((modality === "faturada" || modality === "cortesia") && status === "pago") return "Confirmado";
  if (modality === "faturada" && status === "aberto") return "Rascunho";
  return STATUS_LABEL[status];
}

export const STATUS_TONE: Record<OrderStatus, string> = {
  aberto: "", pago: "info", em_producao: "info", pronto: "info", enviado: "warn", entregue: "ok", cancelado: "danger",
};

/** Cor da situação: pago azul, enviado (a caminho) amarelo, entregue verde. No consignado, "em consignação" fica azul. */
export function statusTone(status: OrderStatus, modality: OrderModality = "venda") {
  if (modality === "consignacao" && status === "enviado") return "info";
  return STATUS_TONE[status];
}

/** Pedido faturado confirmado sem nota registrada: "não faturado". */
export function awaitingInvoice(status: OrderStatus, modality: OrderModality, invoicedOn?: string | null) {
  return modality === "faturada" && !invoicedOn && status !== "aberto" && status !== "cancelado";
}

/** Pago/confirmado mas ainda não saiu: mostra "não enviado" em vermelho embaixo da situação. */
export function awaitingShipment(status: OrderStatus, modality: OrderModality = "venda") {
  return modality !== "consignacao" && (status === "pago" || status === "em_producao" || status === "pronto");
}

/** Próximos status permitidos a partir de cada status. */
export const FLOW: Record<OrderStatus, OrderStatus[]> = {
  aberto: ["pago", "cancelado"],
  pago: ["em_producao", "pronto", "cancelado"],
  em_producao: ["pronto", "cancelado"],
  pronto: ["enviado", "cancelado"],
  enviado: ["entregue"],
  entregue: [],
  cancelado: [],
};

/** Status que contam como venda confirmada (ocupam vaga no lote). */
export const PAID_STATUSES: OrderStatus[] = ["pago", "em_producao", "pronto", "enviado", "entregue"];

export function nextStatuses(status: OrderStatus, kind: OrderKind, modality: OrderModality = "venda"): OrderStatus[] {
  if (modality === "consignacao") return [];   // remessa, acerto e encerramento têm ações próprias
  if (modality === "faturada" && status === "aberto") return ["cancelado"];   // rascunho: confirmar tem ação própria
  return FLOW[status].filter((s) => s !== "em_producao" || kind === "pre_venda" || modality === "faturada");
}

export function formatOrderNumber(n: number) {
  return `P${String(n).padStart(5, "0")}`;
}

/** Formas de pagamento sugeridas (o campo aceita texto livre). */
export const PAYMENT_METHODS = ["pix", "cartão de crédito", "cartão de débito", "dinheiro", "boleto", "transferência",
  "Mercado Pago", "Mercado Livre", "Amazon", "Shopee", "TikTok Shop", "outro"] as const;

export const SETTLE_RULES = { mensal: "Fechamento mensal", quinzenal: "A cada 15 dias", visita: "A cada visita", outro: "Combinado caso a caso" } as const;
/** dias até o próximo acerto esperado, para o alerta de atraso */
export const SETTLE_DAYS: Record<keyof typeof SETTLE_RULES, number | null> = { mensal: 31, quinzenal: 16, visita: null, outro: null };
