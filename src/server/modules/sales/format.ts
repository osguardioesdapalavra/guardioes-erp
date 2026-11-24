/** Formatação e rótulos de pedidos (sem acesso a banco; usado nas telas e nos serviços). */

export const ORDER_STATUSES = ["aberto", "pago", "em_producao", "pronto", "enviado", "entregue", "cancelado"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const ORDER_KINDS = ["pre_venda", "pronta_entrega"] as const;
export type OrderKind = (typeof ORDER_KINDS)[number];
export const ORDER_CHANNELS = ["site", "mercado_livre", "shopee", "tiktok", "ponto_venda", "manual", "instagram", "whatsapp", "evento", "outro"] as const;
export type OrderChannel = (typeof ORDER_CHANNELS)[number];

export const STATUS_LABEL: Record<OrderStatus, string> = {
  aberto: "Aguardando pagamento", pago: "Pago", em_producao: "Em produção", pronto: "Separado para envio",
  enviado: "Enviado", entregue: "Entregue", cancelado: "Cancelado",
};
export const KIND_LABEL: Record<OrderKind, string> = { pre_venda: "Pré-venda", pronta_entrega: "Pronta entrega" };
export const CHANNEL_LABEL: Record<OrderChannel, string> = {
  site: "Site", mercado_livre: "Mercado Livre", shopee: "Shopee", tiktok: "TikTok Shop", ponto_venda: "Ponto de venda", manual: "Manual", instagram: "Instagram", whatsapp: "WhatsApp", evento: "Evento", outro: "Outro",
};

export const STATUS_TONE: Record<OrderStatus, string> = {
  aberto: "warn", pago: "info", em_producao: "info", pronto: "info", enviado: "ok", entregue: "ok", cancelado: "danger",
};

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

export function nextStatuses(status: OrderStatus, kind: OrderKind): OrderStatus[] {
  return FLOW[status].filter((s) => s !== "em_producao" || kind === "pre_venda");
}

export function formatOrderNumber(n: number) {
  return `P${String(n).padStart(5, "0")}`;
}

/** Formas de pagamento sugeridas (o campo aceita texto livre). */
export const PAYMENT_METHODS = ["pix", "cartão de crédito", "cartão de débito", "dinheiro", "boleto", "transferência",
  "Mercado Pago", "Mercado Livre", "Shopee", "TikTok Shop", "outro"] as const;

