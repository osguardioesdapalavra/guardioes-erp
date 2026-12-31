/**
 * Espelho tipado das tabelas criadas em db/migrations (fonte oficial do esquema).
 * O teste tests/integration/schema-drift.test.ts falha se os dois divergirem.
 */
import { sql } from "drizzle-orm";
import {
  bigint, boolean, char, customType, date, inet, integer, jsonb, numeric, pgSchema, primaryKey, smallint, text, timestamp, uuid,
} from "drizzle-orm/pg-core";

export const erp = pgSchema("erp");
const citext = customType<{ data: string }>({ dataType: () => "citext" });
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const taxRegime = erp.enum("tax_regime",
  ["nao_definido", "mei", "simples_nacional", "lucro_presumido", "lucro_real"]);
export const unitKind = erp.enum("unit_kind", ["fabrica", "deposito", "loja", "escritorio", "outro", "consignacao"]);
export const membershipStatus = erp.enum("membership_status", ["active", "suspended"]);

export const users = erp.table("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: citext("email").notNull(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  emailVerifiedAt: ts("email_verified_at"),
  mfaSecretEnc: text("mfa_secret_enc"),
  disabledAt: ts("disabled_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const sessions = erp.table("sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  tokenHash: text("token_hash").notNull(),
  activeOrgId: uuid("active_org_id"),
  ip: inet("ip"),
  userAgent: text("user_agent"),
  createdAt: ts("created_at").notNull().defaultNow(),
  lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
  expiresAt: ts("expires_at").notNull(),
  revokedAt: ts("revoked_at"),
});

export const passwordResets = erp.table("password_resets", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  tokenHash: text("token_hash").notNull(),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const authAttempts = erp.table("auth_attempts", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  email: citext("email"),
  ip: inet("ip"),
  success: boolean("success").notNull(),
  at: ts("at").notNull().defaultNow(),
});

export const organizations = erp.table("organizations", {
  id: uuid("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  timezone: text("timezone").notNull().default("America/Sao_Paulo"),
  currency: char("currency", { length: 3 }).notNull().default("BRL"),
  locale: text("locale").notNull().default("pt-BR"),
  createdBy: uuid("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  archivedAt: ts("archived_at"),
});

export const companies = erp.table("companies", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  legalName: text("legal_name").notNull(),
  tradeName: text("trade_name"),
  cnpj: char("cnpj", { length: 14 }),
  taxRegime: taxRegime("tax_regime").notNull().default("nao_definido"),
  stateReg: text("state_reg"),
  city: text("city"),
  uf: char("uf", { length: 2 }),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  archivedAt: ts("archived_at"),
  /** 0041: chave Pix para cobrança (pedido de venda e Portal do Lojista) */
  pixKey: text("pix_key"),
});

export const units = erp.table("units", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  companyId: uuid("company_id").notNull(),
  name: text("name").notNull(),
  kind: unitKind("kind").notNull().default("fabrica"),
  city: text("city"),
  uf: char("uf", { length: 2 }),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  archivedAt: ts("archived_at"),
});

export const roles = erp.table("roles", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  key: text("key").notNull(),
  name: text("name").notNull(),
  description: text("description"),
  permissions: text("permissions").array().notNull().default(sql`'{}'`),
  isSystem: boolean("is_system").notNull().default(false),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const memberships = erp.table("memberships", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  userId: uuid("user_id").notNull(),
  roleId: uuid("role_id").notNull(),
  status: membershipStatus("status").notNull().default("active"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const invitations = erp.table("invitations", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  email: citext("email").notNull(),
  roleId: uuid("role_id").notNull(),
  tokenHash: text("token_hash").notNull(),
  invitedBy: uuid("invited_by").notNull(),
  expiresAt: ts("expires_at").notNull(),
  acceptedAt: ts("accepted_at"),
  acceptedBy: uuid("accepted_by"),
  revokedAt: ts("revoked_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const auditLog = erp.table("audit_log", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  orgId: uuid("org_id"),
  actorUserId: uuid("actor_user_id"),
  action: text("action").notNull(),
  entityType: text("entity_type"),
  entityId: text("entity_id"),
  data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
  ip: inet("ip"),
  at: ts("at").notNull().defaultNow(),
});

export const idempotencyKeys = erp.table("idempotency_keys", {
  orgId: uuid("org_id").notNull(),
  key: text("key").notNull(),
  scope: text("scope").notNull(),
  requestHash: text("request_hash").notNull(),
  response: jsonb("response"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const orgMembers = erp.view("org_members", {
  membershipId: uuid("membership_id").notNull(),
  orgId: uuid("org_id").notNull(),
  userId: uuid("user_id").notNull(),
  status: membershipStatus("status").notNull(),
  createdAt: ts("created_at").notNull(),
  roleId: uuid("role_id").notNull(),
  roleKey: text("role_key").notNull(),
  roleName: text("role_name").notNull(),
  name: text("name").notNull(),
  email: citext("email").notNull(),
}).existing();

export const tables: Record<string, Parameters<typeof import("drizzle-orm/pg-core").getTableConfig>[0]> = {
  users, sessions, password_resets: passwordResets, auth_attempts: authAttempts,
  organizations, companies, units, roles, memberships, invitations,
  audit_log: auditLog, idempotency_keys: idempotencyKeys,
};

// ------------------------------------------------------------ 0003 catálogo e estoque

export const itemKind = erp.enum("item_kind", ["produto", "kit", "materia_prima", "embalagem", "componente"]);
export const stockUnit = erp.enum("stock_unit", ["un", "g", "kg", "m", "ml"]);
export const movementKind = erp.enum("movement_kind",
  ["entrada", "saida", "ajuste", "transferencia", "inventario", "consumo_reserva"]);
export const reservationStatus = erp.enum("reservation_status", ["ativa", "consumida", "liberada"]);

export const items = erp.table("items", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  sku: text("sku").notNull(),
  name: text("name").notNull(),
  description: text("description"),
  kind: itemKind("kind").notNull(),
  unit: stockUnit("unit").notNull().default("un"),
  category: text("category"),
  brand: text("brand"),
  attributes: jsonb("attributes").$type<Record<string, unknown>>().notNull().default({}),
  sellable: boolean("sellable").notNull().default(false),
  stockTracked: boolean("stock_tracked").notNull().default(true),
  price: numeric("price", { precision: 14, scale: 2 }),
  costRef: numeric("cost_ref", { precision: 18, scale: 6 }),
  avgCost: numeric("avg_cost", { precision: 18, scale: 6 }),
  avgCostAt: ts("avg_cost_at"),
  minStock: numeric("min_stock", { precision: 14, scale: 3 }),
  ncm: char("ncm", { length: 8 }),
  gtin: text("gtin"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  archivedAt: ts("archived_at"),
  /** 0041: Portal do Lojista */
  portalVisible: boolean("portal_visible").notNull().default(false),
  portalBlurb: text("portal_blurb"),
  suggestedRetail: numeric("suggested_retail", { precision: 14, scale: 2 }),
});

export const itemComponents = erp.table("item_components", {
  orgId: uuid("org_id").notNull(),
  parentId: uuid("parent_id").notNull(),
  componentId: uuid("component_id").notNull(),
  qty: numeric("qty", { precision: 14, scale: 3 }).notNull(),
}, (t) => [primaryKey({ columns: [t.orgId, t.parentId, t.componentId] })]);

export const stockBalances = erp.table("stock_balances", {
  orgId: uuid("org_id").notNull(),
  itemId: uuid("item_id").notNull(),
  unitId: uuid("unit_id").notNull(),
  onHand: numeric("on_hand", { precision: 14, scale: 3 }).notNull().default("0"),
  reserved: numeric("reserved", { precision: 14, scale: 3 }).notNull().default("0"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.orgId, t.itemId, t.unitId] })]);

export const stockMovements = erp.table("stock_movements", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  orgId: uuid("org_id").notNull(),
  itemId: uuid("item_id").notNull(),
  unitId: uuid("unit_id").notNull(),
  kind: movementKind("kind").notNull(),
  qty: numeric("qty", { precision: 14, scale: 3 }).notNull(),
  balanceAfter: numeric("balance_after", { precision: 14, scale: 3 }).notNull(),
  unitCost: numeric("unit_cost", { precision: 18, scale: 6 }),
  totalValue: numeric("total_value", { precision: 14, scale: 2 }),
  reason: text("reason").notNull(),
  refType: text("ref_type"),
  refId: text("ref_id"),
  transferId: uuid("transfer_id"),
  actorUserId: uuid("actor_user_id"),
  at: ts("at").notNull().defaultNow(),
});

export const stockReservations = erp.table("stock_reservations", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  itemId: uuid("item_id").notNull(),
  unitId: uuid("unit_id").notNull(),
  qty: numeric("qty", { precision: 14, scale: 3 }).notNull(),
  status: reservationStatus("status").notNull().default("ativa"),
  refType: text("ref_type").notNull(),
  refId: text("ref_id").notNull(),
  createdBy: uuid("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
  closedAt: ts("closed_at"),
});

Object.assign(tables, {
  items, item_components: itemComponents, stock_balances: stockBalances,
  stock_movements: stockMovements, stock_reservations: stockReservations,
});

// ---------------------------------------------------------------- pedidos (0005)
export const orderStatus = erp.enum("order_status", ["aberto", "pago", "em_producao", "pronto", "enviado", "entregue", "cancelado"]);
export const orderKind = erp.enum("order_kind", ["pre_venda", "pronta_entrega"]);
export const orderChannel = erp.enum("order_channel", ["site", "mercado_livre", "amazon", "shopee", "tiktok", "ponto_venda", "revenda", "manual", "instagram", "whatsapp", "evento", "outro", "portal"]);
export const orderModality = erp.enum("order_modality", ["venda", "faturada", "consignacao", "cortesia"]);

export const orgCounters = erp.table("org_counters", {
  orgId: uuid("org_id").notNull(),
  key: text("key").notNull(),
  value: bigint("value", { mode: "number" }).notNull().default(0),
}, (t) => [primaryKey({ columns: [t.orgId, t.key] })]);

export const presaleLots = erp.table("presale_lots", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  name: text("name").notNull(),
  capacity: integer("capacity").notNull(),
  opensOn: date("opens_on"),
  closesOn: date("closes_on"),
  shipsOn: date("ships_on"),
  closedAt: ts("closed_at"),
  notes: text("notes"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export type ShippingAddress = {
  cep?: string; logradouro?: string; numero?: string; complemento?: string; bairro?: string; cidade?: string; uf?: string;
};

export const orders = erp.table("orders", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  number: bigint("number", { mode: "number" }).notNull(),
  kind: orderKind("kind").notNull(),
  channel: orderChannel("channel").notNull().default("manual"),
  status: orderStatus("status").notNull().default("aberto"),
  lotId: uuid("lot_id"),
  unitId: uuid("unit_id").notNull(),
  customerName: text("customer_name").notNull(),
  customerEmail: citext("customer_email"),
  customerPhone: text("customer_phone"),
  customerDoc: text("customer_doc"),
  shippingAddress: jsonb("shipping_address").$type<ShippingAddress>().notNull().default({}),
  subtotal: numeric("subtotal", { precision: 14, scale: 2 }).notNull(),
  discount: numeric("discount", { precision: 14, scale: 2 }).notNull().default("0"),
  shipping: numeric("shipping", { precision: 14, scale: 2 }).notNull().default("0"),
  total: numeric("total", { precision: 14, scale: 2 }).notNull(),
  paymentMethod: text("payment_method"),
  paymentRef: text("payment_ref"),
  paidAt: ts("paid_at"),
  externalRef: text("external_ref"),
  /** número da plaquinha do Lote Fundador (0044) */
  plateNo: integer("plate_no"),
  trackingCode: text("tracking_code"),
  shippedAt: ts("shipped_at"),
  deliveredAt: ts("delivered_at"),
  canceledAt: ts("canceled_at"),
  cancelReason: text("cancel_reason"),
  notes: text("notes"),
  createdBy: uuid("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  priceDetail: jsonb("price_detail").$type<Record<string, unknown>>(),
  paymentDueOn: date("payment_due_on"),
  couponCode: text("coupon_code"),
  partnerId: uuid("partner_id"),
  refundedAt: ts("refunded_at"),
  /** 0032: modalidade, cliente do cadastro, pedido consignado de onde veio a venda do acerto */
  modality: orderModality("modality").notNull().default("venda"),
  customerId: uuid("customer_id"),
  parentOrderId: uuid("parent_order_id"),
  /** 0033: vendedor (herda o responsável pelo cliente quando não informado) */
  sellerId: uuid("seller_id"),
  /** 0039: nota fiscal (emitida no Asaas): número e data; o vencimento sai daqui */
  invoiceNumber: text("invoice_number"),
  invoicedOn: date("invoiced_on"),
});

export const orderItems = erp.table("order_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  orderId: uuid("order_id").notNull(),
  itemId: uuid("item_id").notNull(),
  description: text("description").notNull(),
  qty: integer("qty").notNull(),
  unitPrice: numeric("unit_price", { precision: 14, scale: 2 }).notNull(),
  total: numeric("total", { precision: 14, scale: 2 }).notNull(),
  /** 0040: bonificação (R$ 0, fora da meta) e o valor de referência para a nota de bonificação */
  bonus: boolean("bonus").notNull().default(false),
  refPrice: numeric("ref_price", { precision: 14, scale: 2 }),
});

export const orderEvents = erp.table("order_events", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  orgId: uuid("org_id").notNull(),
  orderId: uuid("order_id").notNull(),
  fromStatus: orderStatus("from_status"),
  toStatus: orderStatus("to_status").notNull(),
  note: text("note"),
  actorUserId: uuid("actor_user_id"),
  at: ts("at").notNull().defaultNow(),
});

Object.assign(tables, {
  org_counters: orgCounters, presale_lots: presaleLots, orders, order_items: orderItems, order_events: orderEvents,
});

// ---------------------------------------------------------------- compras e custo médio (0006)
export const purchaseStatus = erp.enum("purchase_status", ["rascunho", "lancada", "cancelada"]);

export const suppliers = erp.table("suppliers", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  name: text("name").notNull(),
  doc: text("doc"),
  email: citext("email"),
  phone: text("phone"),
  notes: text("notes"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  archivedAt: ts("archived_at"),
});

export const purchases = erp.table("purchases", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  supplierId: uuid("supplier_id").notNull(),
  unitId: uuid("unit_id").notNull(),
  status: purchaseStatus("status").notNull().default("rascunho"),
  source: text("source").notNull().default("manual"),
  number: text("number"),
  series: text("series"),
  issuedOn: date("issued_on"),
  accessKey: text("access_key"),
  productsTotal: numeric("products_total", { precision: 14, scale: 2 }).notNull().default("0"),
  freight: numeric("freight", { precision: 14, scale: 2 }).notNull().default("0"),
  insurance: numeric("insurance", { precision: 14, scale: 2 }).notNull().default("0"),
  otherCosts: numeric("other_costs", { precision: 14, scale: 2 }).notNull().default("0"),
  discount: numeric("discount", { precision: 14, scale: 2 }).notNull().default("0"),
  total: numeric("total", { precision: 14, scale: 2 }).notNull().default("0"),
  installments: jsonb("installments").$type<{ n: string; dueOn: string; amount: string }[]>(),
  paymentHint: text("payment_hint"),
  notes: text("notes"),
  createdBy: uuid("created_by"),
  postedAt: ts("posted_at"),
  postedBy: uuid("posted_by"),
  canceledAt: ts("canceled_at"),
  canceledBy: uuid("canceled_by"),
  cancelReason: text("cancel_reason"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const purchaseItems = erp.table("purchase_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  purchaseId: uuid("purchase_id").notNull(),
  lineNo: integer("line_no").notNull(),
  treatment: text("treatment").notNull().default("estoque"),
  itemId: uuid("item_id"),
  supplierCode: text("supplier_code"),
  description: text("description").notNull(),
  ncm: text("ncm"),
  purchaseUnit: text("purchase_unit"),
  qty: numeric("qty", { precision: 14, scale: 4 }).notNull(),
  factor: numeric("factor", { precision: 14, scale: 6 }).notNull().default("1"),
  unitPrice: numeric("unit_price", { precision: 18, scale: 6 }).notNull(),
  lineTotal: numeric("line_total", { precision: 14, scale: 2 }).notNull(),
  freightShare: numeric("freight_share", { precision: 14, scale: 2 }).notNull().default("0"),
  insuranceShare: numeric("insurance_share", { precision: 14, scale: 2 }).notNull().default("0"),
  otherShare: numeric("other_share", { precision: 14, scale: 2 }).notNull().default("0"),
  discountShare: numeric("discount_share", { precision: 14, scale: 2 }).notNull().default("0"),
  landedTotal: numeric("landed_total", { precision: 14, scale: 2 }).notNull().default("0"),
  stockQty: numeric("stock_qty", { precision: 14, scale: 3 }).notNull(),
  landedUnitCost: numeric("landed_unit_cost", { precision: 18, scale: 6 }).notNull().default("0"),
});

export const purchaseFreightDocs = erp.table("purchase_freight_docs", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  purchaseId: uuid("purchase_id").notNull(),
  cteKey: text("cte_key").notNull(),
  carrier: text("carrier"),
  value: numeric("value", { precision: 14, scale: 2 }).notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const supplierItemCodes = erp.table("supplier_item_codes", {
  orgId: uuid("org_id").notNull(),
  supplierId: uuid("supplier_id").notNull(),
  supplierCode: text("supplier_code").notNull(),
  itemId: uuid("item_id").notNull(),
  factor: numeric("factor", { precision: 14, scale: 6 }).notNull().default("1"),
  purchaseUnit: text("purchase_unit"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.orgId, t.supplierId, t.supplierCode] })]);

Object.assign(tables, {
  suppliers, purchases, purchase_items: purchaseItems, purchase_freight_docs: purchaseFreightDocs, supplier_item_codes: supplierItemCodes,
});

// ---------------------------------------------------------------- produção (0007)
export const productionStatus = erp.enum("production_status", ["lancado", "cancelado", "imprimindo"]);

export const productionParams = erp.table("production_params", {
  orgId: uuid("org_id").primaryKey(),
  energyKwhPrice: numeric("energy_kwh_price", { precision: 18, scale: 6 }).notNull().default("0"),
  laborHourCost: numeric("labor_hour_cost", { precision: 14, scale: 2 }).notNull().default("0"),
  laborSalary: numeric("labor_salary", { precision: 14, scale: 2 }),
  laborChargesPct: numeric("labor_charges_pct", { precision: 6, scale: 2 }).notNull().default("36.4"),
  laborHoursMonth: numeric("labor_hours_month", { precision: 6, scale: 1 }).notNull().default("176"),
  cleanMinutes: numeric("clean_minutes", { precision: 6, scale: 2 }).notNull().default("2"),
  packMinutes: numeric("pack_minutes", { precision: 6, scale: 2 }).notNull().default("1"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const printers = erp.table("printers", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  unitId: uuid("unit_id").notNull(),
  name: text("name").notNull(),
  model: text("model"),
  purchasePrice: numeric("purchase_price", { precision: 14, scale: 2 }).notNull().default("0"),
  lifeHours: integer("life_hours").notNull(),
  powerWatts: integer("power_watts").notNull().default(0),
  maintenancePerHour: numeric("maintenance_per_hour", { precision: 18, scale: 6 }).notNull().default("0"),
  notes: text("notes"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  archivedAt: ts("archived_at"),
});

export const printProfiles = erp.table("print_profiles", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  itemId: uuid("item_id").notNull(),
  filamentItemId: uuid("filament_item_id"),
  printerId: uuid("printer_id"),
  unitsPerTray: integer("units_per_tray").notNull(),
  trayGrams: numeric("tray_grams", { precision: 14, scale: 3 }).notNull(),
  trayHours: numeric("tray_hours", { precision: 10, scale: 3 }).notNull(),
  usualGood: integer("usual_good"),
  notes: text("notes"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  /** a ficha que o PCP usa quando a peça tem fichas em mais de uma máquina */
  isDefault: boolean("is_default").notNull().default(true),
});

export const productionOrders = erp.table("production_orders", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  number: integer("number").notNull(),
  itemId: uuid("item_id").notNull(),
  printerId: uuid("printer_id"),
  trays: integer("trays").notNull(),
  unitsPerTray: integer("units_per_tray").notNull(),
  qtyPlanned: integer("qty_planned").notNull(),
  dueOn: date("due_on"),
  status: text("status").notNull().default("aberta"),
  snapshot: jsonb("snapshot").$type<OpSnapshot>().notNull().default({} as OpSnapshot),
  notes: text("notes"),
  createdBy: uuid("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
  closedAt: ts("closed_at"),
});

/** A ficha como estava quando a OP foi emitida. */
export type OpSnapshot = {
  itemSku: string; itemName: string; printerName: string | null; trayHours: string; trayGrams: string; usualGood: number | null; notes: string | null;
  colors: { slot: number; filamentItemId: string; sku: string; name: string; color: string | null; grams: string;
    alt?: { filamentItemId: string; sku: string; name: string } | null }[];
  /** nasceu sozinha ao iniciar/lançar uma bandeja sem OP: vale por aquela bandeja e fecha quando ela sai da máquina */
  auto?: boolean;
};

export const printProfileFilaments = erp.table("print_profile_filaments", {
  orgId: uuid("org_id").notNull(),
  profileId: uuid("profile_id").notNull(),
  itemId: uuid("item_id").notNull(),
  filamentItemId: uuid("filament_item_id").notNull(),
  slot: smallint("slot").notNull(),
  grams: numeric("grams", { precision: 14, scale: 3 }).notNull(),
  color: text("color"),
  altFilamentItemId: uuid("alt_filament_item_id"),
}, (t) => [primaryKey({ columns: [t.profileId, t.filamentItemId] })]);

/** 0051: caixas de 15 montadas (contagem global e contínua). */
export const boxAssemblies = erp.table("box_assemblies", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  firstNo: integer("first_no").notNull(),
  boxCount: integer("box_count").notNull(),
  orderId: uuid("order_id"),
  customerName: text("customer_name"),
  plan: jsonb("plan").notNull(),
  notes: text("notes"),
  createdBy: uuid("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
  canceledAt: ts("canceled_at"),
});

export const printJobs = erp.table("print_jobs", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  number: bigint("number", { mode: "number" }).notNull(),
  status: productionStatus("status").notNull().default("lancado"),
  printerId: uuid("printer_id").notNull(),
  itemId: uuid("item_id"),
  filamentItemId: uuid("filament_item_id").notNull(),
  unitId: uuid("unit_id").notNull(),
  printedOn: date("printed_on").notNull(),
  hours: numeric("hours", { precision: 10, scale: 3 }).notNull(),
  grams: numeric("grams", { precision: 14, scale: 3 }).notNull(),
  planned: integer("planned").notNull(),
  good: integer("good").notNull(),
  hourlyCost: numeric("hourly_cost", { precision: 18, scale: 6 }).notNull(),
  filamentUnitCost: numeric("filament_unit_cost", { precision: 18, scale: 6 }).notNull(),
  filamentCost: numeric("filament_cost", { precision: 14, scale: 2 }).notNull(),
  machineCost: numeric("machine_cost", { precision: 14, scale: 2 }).notNull(),
  totalCost: numeric("total_cost", { precision: 14, scale: 2 }).notNull(),
  unitCost: numeric("unit_cost", { precision: 18, scale: 6 }),
  purpose: text("purpose").notNull().default("producao"),
  testLabel: text("test_label"),
  notes: text("notes"),
  createdBy: uuid("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
  canceledAt: ts("canceled_at"),
  canceledBy: uuid("canceled_by"),
  cancelReason: text("cancel_reason"),
  productionOrderId: uuid("production_order_id"),
  startedAt: ts("started_at"),
  finishedAt: ts("finished_at"),
  plannedHours: numeric("planned_hours", { precision: 10, scale: 3 }),
  plannedGrams: numeric("planned_grams", { precision: 14, scale: 3 }),
  plan: jsonb("plan").$type<{ filaments: { itemId: string; grams: string }[] }>(),
  outcome: text("outcome"),
  failureReason: text("failure_reason"),
});

export const packJobs = erp.table("pack_jobs", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  number: bigint("number", { mode: "number" }).notNull(),
  status: productionStatus("status").notNull().default("lancado"),
  outputItemId: uuid("output_item_id").notNull(),
  unitId: uuid("unit_id").notNull(),
  packedOn: date("packed_on").notNull(),
  qty: integer("qty").notNull(),
  minutes: numeric("minutes", { precision: 10, scale: 2 }),
  laborCost: numeric("labor_cost", { precision: 14, scale: 2 }).notNull().default("0"),
  materialsCost: numeric("materials_cost", { precision: 14, scale: 2 }).notNull(),
  totalCost: numeric("total_cost", { precision: 14, scale: 2 }).notNull(),
  unitCost: numeric("unit_cost", { precision: 18, scale: 6 }).notNull(),
  notes: text("notes"),
  createdBy: uuid("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
  canceledAt: ts("canceled_at"),
  canceledBy: uuid("canceled_by"),
  cancelReason: text("cancel_reason"),
});

export const packJobInputs = erp.table("pack_job_inputs", {
  orgId: uuid("org_id").notNull(),
  packJobId: uuid("pack_job_id").notNull(),
  itemId: uuid("item_id").notNull(),
  qty: numeric("qty", { precision: 14, scale: 3 }).notNull(),
  unitCost: numeric("unit_cost", { precision: 18, scale: 6 }).notNull(),
  total: numeric("total", { precision: 14, scale: 2 }).notNull(),
}, (t) => [primaryKey({ columns: [t.orgId, t.packJobId, t.itemId] })]);

Object.assign(tables, {
  production_params: productionParams, printers, print_profiles: printProfiles, print_jobs: printJobs, box_assemblies: boxAssemblies, print_profile_filaments: printProfileFilaments, production_orders: productionOrders,
  pack_jobs: packJobs, pack_job_inputs: packJobInputs,
});

export const shippingSettings = erp.table("shipping_settings", {
  orgId: uuid("org_id").primaryKey(),
  envelopeItemId: uuid("envelope_item_id"),
  boxItemId: uuid("box_item_id"),
  envelopeMaxItems: integer("envelope_max_items").notNull().default(6),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  /** remetente da etiqueta (0025) */
  sender: jsonb("sender").$type<SenderInfo>().notNull().default({}),
  /** embalagens de envio por quantidade de pacotes (0025) */
  boxes: jsonb("boxes").$type<ShipBox[]>().notNull().default([]),
  /** e-mail ao cliente quando o pedido é enviado (0026) */
  notifyCustomer: boolean("notify_customer").notNull().default(false),
});

export type SenderInfo = { name?: string; document?: string; stateRegister?: string; phone?: string; email?: string;
  cep?: string; logradouro?: string; numero?: string; complemento?: string; bairro?: string; cidade?: string; uf?: string };
export type ShipBox = { name: string; maxPacks: number; width: number; length: number; height: number; weightG: number };
export type ShipPackage = { width: number; length: number; height: number; weightG: number; box?: string };

Object.assign(tables, { shipping_settings: shippingSettings });

export const siteSync = erp.table("site_sync", {
  orgId: uuid("org_id").primaryKey(),
  autoImport: boolean("auto_import").notNull().default(false),
  lastRunAt: ts("last_run_at"),
  lastResult: jsonb("last_result").$type<Record<string, unknown>>(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

Object.assign(tables, { site_sync: siteSync });

export const channelSkus = erp.table("channel_skus", {
  orgId: uuid("org_id").notNull(),
  channel: orderChannel("channel").notNull(),
  externalSku: text("external_sku").notNull(),
  itemId: uuid("item_id").notNull(),
  title: text("title"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.orgId, t.channel, t.externalSku] })]);

Object.assign(tables, { channel_skus: channelSkus });

export const finDirection = erp.enum("fin_direction", ["receber", "pagar"]);
export const finStatus = erp.enum("fin_status", ["aberto", "liquidado", "cancelado"]);

export const finAccounts = erp.table("fin_accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  name: text("name").notNull(),
  kind: text("kind").notNull().default("banco"),
  openingBalance: numeric("opening_balance", { precision: 14, scale: 2 }).notNull().default("0"),
  openingOn: date("opening_on"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  archivedAt: ts("archived_at"),
  /** cartão de crédito (0048): kind = 'cartao' */
  cardLimit: numeric("card_limit", { precision: 14, scale: 2 }),
  closingDay: smallint("closing_day"),
  dueDay: smallint("due_day"),
  payAccountId: uuid("pay_account_id"),
  cardOwner: text("card_owner"),
  brand: text("brand"),
});

export const finEntries = erp.table("fin_entries", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  direction: finDirection("direction").notNull(),
  status: finStatus("status").notNull().default("aberto"),
  description: text("description").notNull(),
  category: text("category").notNull(),
  counterparty: text("counterparty"),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  fee: numeric("fee", { precision: 14, scale: 2 }).notNull().default("0"),
  dueOn: date("due_on").notNull(),
  settledOn: date("settled_on"),
  accountId: uuid("account_id"),
  orderId: uuid("order_id"),
  purchaseId: uuid("purchase_id"),
  notes: text("notes"),
  createdBy: uuid("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  canceledAt: ts("canceled_at"),
  autoSettle: boolean("auto_settle").notNull().default(false),
  paymentMethod: text("payment_method"),
  paymentDetail: text("payment_detail"),
  transferId: uuid("transfer_id"),
  partnerPayoutId: uuid("partner_payout_id"),
  /** etiqueta de envio que gerou a despesa de frete (0026) */
  shipmentId: uuid("shipment_id"),
  /** Arca do Embaixador que gerou a despesa de marketing (0027) */
  partnerArkId: uuid("partner_ark_id"),
  sellerCommissionId: uuid("seller_commission_id"),
  /** fatura do cartão em que a compra (ou o pagamento) cai: data de vencimento da fatura (0048) */
  cardDueOn: date("card_due_on"),
});

export const consignmentPoints = erp.table("consignment_points", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  name: text("name").notNull(),
  contactName: text("contact_name"),
  phone: text("phone"),
  email: citext("email"),
  doc: text("doc"),
  city: text("city"),
  uf: char("uf", { length: 2 }),
  address: text("address"),
  /** endereço em partes (0031) */
  cep: text("cep"),
  street: text("street"),
  number: text("number"),
  complement: text("complement"),
  district: text("district"),
  unitId: uuid("unit_id").notNull(),
  unitPrice: numeric("unit_price", { precision: 14, scale: 2 }).notNull(),
  suggestedPrice: numeric("suggested_price", { precision: 14, scale: 2 }),
  settleRule: text("settle_rule").notNull().default("mensal"),
  paymentDays: integer("payment_days").notNull().default(0),
  notes: text("notes"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  archivedAt: ts("archived_at"),
});

/** 0050: ligação, WhatsApp ou visita ao cliente, com anotação e próximo contato. */
export const customerContacts = erp.table("customer_contacts", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  orgId: uuid("org_id").notNull(),
  customerId: uuid("customer_id").notNull(),
  kind: text("kind").notNull(),
  contactedOn: date("contacted_on").notNull(),
  note: text("note"),
  nextOn: date("next_on"),
  actorUserId: uuid("actor_user_id"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const consignmentSettlements = erp.table("consignment_settlements", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  pointId: uuid("point_id"),
  /** 0032: o acerto pertence ao pedido consignado */
  consignmentOrderId: uuid("consignment_order_id"),
  settledOn: date("settled_on").notNull(),
  orderId: uuid("order_id"),
  total: numeric("total", { precision: 14, scale: 2 }).notNull().default("0"),
  notes: text("notes"),
  createdBy: uuid("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const consignmentSettlementLines = erp.table("consignment_settlement_lines", {
  orgId: uuid("org_id").notNull(),
  settlementId: uuid("settlement_id").notNull(),
  itemId: uuid("item_id").notNull(),
  beforeQty: numeric("before_qty", { precision: 14, scale: 3 }).notNull(),
  countedQty: numeric("counted_qty", { precision: 14, scale: 3 }).notNull(),
  returnedQty: numeric("returned_qty", { precision: 14, scale: 3 }).notNull().default("0"),
  soldQty: numeric("sold_qty", { precision: 14, scale: 3 }).notNull(),
  restockQty: numeric("restock_qty", { precision: 14, scale: 3 }).notNull().default("0"),
  unitPrice: numeric("unit_price", { precision: 14, scale: 2 }).notNull(),
  total: numeric("total", { precision: 14, scale: 2 }).notNull(),
}, (t) => [primaryKey({ columns: [t.orgId, t.settlementId, t.itemId] })]);

Object.assign(tables, {
  fin_accounts: finAccounts, fin_entries: finEntries, consignment_points: consignmentPoints, customer_contacts: customerContacts,
  consignment_settlements: consignmentSettlements, consignment_settlement_lines: consignmentSettlementLines,
});

export const printJobFilaments = erp.table("print_job_filaments", {
  orgId: uuid("org_id").notNull(),
  jobId: uuid("job_id").notNull(),
  filamentItemId: uuid("filament_item_id").notNull(),
  grams: numeric("grams", { precision: 14, scale: 3 }).notNull(),
  unitCost: numeric("unit_cost", { precision: 14, scale: 6 }).notNull(),
  cost: numeric("cost", { precision: 14, scale: 2 }).notNull(),
}, (t) => [primaryKey({ columns: [t.orgId, t.jobId, t.filamentItemId] })]);

Object.assign(tables, { print_job_filaments: printJobFilaments });

// ------------------------------------------------------------------ influenciadores (0020)
export const partners = erp.table("partners", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  externalId: text("external_id"),
  name: text("name").notNull(),
  instagram: text("instagram"),
  whatsapp: text("whatsapp"),
  email: citext("email"),
  pixKey: text("pix_key"),
  city: text("city"),
  notes: text("notes"),
  model: text("model").notNull().default("comissao"),
  discountPct: numeric("discount_pct", { precision: 5, scale: 2 }).notNull().default("10"),
  commissionPct: numeric("commission_pct", { precision: 5, scale: 2 }).notNull().default("10"),
  couponCode: text("coupon_code"),
  oldCoupons: text("old_coupons").array().notNull().default(sql`'{}'`),
  active: boolean("active").notNull().default(true),
  taxDoc: text("tax_doc"),
  taxId: text("tax_id"),
  legalName: text("legal_name"),
  siteCreatedAt: ts("site_created_at"),
  syncedAt: ts("synced_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  /** Embaixador da Palavra (0027): número sequencial e gênero vêm do site */
  number: integer("number"),
  gender: text("gender").notNull().default("o"),
  /** Arca do Embaixador: kit enviado; custo vira despesa de marketing do mês do envio */
  arkStatus: text("ark_status").notNull().default("preparando"),
  arkSentOn: date("ark_sent_on"),
  arkTracking: text("ark_tracking"),
  arkCost: numeric("ark_cost", { precision: 10, scale: 2 }),
  arkNotes: text("ark_notes"),
  /** token do Painel do Embaixador, cifrado (secretbox) — 0028 */
  panelToken: text("panel_token"),
  /** endereço para a Arca (0031; só no ERP, o site guarda a cidade) */
  addrUf: char("addr_uf", { length: 2 }),
  addrCep: text("addr_cep"),
  addrStreet: text("addr_street"),
  addrNumber: text("addr_number"),
  addrComplement: text("addr_complement"),
  addrDistrict: text("addr_district"),
});

export const coupons = erp.table("coupons", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  code: text("code").notNull(),
  kind: text("kind").notNull(),
  value: numeric("value", { precision: 10, scale: 2 }).notNull().default("0"),
  includesFreight: boolean("includes_freight").notNull().default(false),
  /** 0042: % de desconto no frete (soma com o desconto no produto); 100 = frete grátis */
  freightPct: numeric("freight_pct", { precision: 5, scale: 2 }).notNull().default("0"),
  kits: text("kits").array().notNull().default(sql`'{}'`),
  combinable: boolean("combinable").notNull().default(true),
  totalLimit: integer("total_limit"),
  perCustomer: text("per_customer"),
  startsAt: ts("starts_at"),
  endsAt: ts("ends_at"),
  minAmount: numeric("min_amount", { precision: 10, scale: 2 }),
  maxDiscount: numeric("max_discount", { precision: 10, scale: 2 }),
  notes: text("notes"),
  active: boolean("active").notNull().default(true),
  partnerId: uuid("partner_id"),
  syncedAt: ts("synced_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const partnerSettings = erp.table("partner_settings", {
  orgId: uuid("org_id").primaryKey(),
  minPayout: numeric("min_payout", { precision: 10, scale: 2 }).notNull().default("20"),
  releaseDays: smallint("release_days").notNull().default(7),
  payDay: smallint("pay_day").notNull().default(10),
  rpaInssPct: numeric("rpa_inss_pct", { precision: 5, scale: 2 }).notNull().default("0"),
  rpaIrrfPct: numeric("rpa_irrf_pct", { precision: 5, scale: 2 }).notNull().default("0"),
  rpaIssPct: numeric("rpa_iss_pct", { precision: 5, scale: 2 }).notNull().default("0"),
  roiDaysFeed: smallint("roi_days_feed").notNull().default(7),
  roiDaysStories: smallint("roi_days_stories").notNull().default(2),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  /** também recebem o resumo do fechamento (0030) */
  reportEmails: text("report_emails").array().notNull().default(sql`'{}'`),
});

export const partnerPayouts = erp.table("partner_payouts", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  number: integer("number").notNull(),
  partnerId: uuid("partner_id").notNull(),
  refMonth: date("ref_month").notNull(),
  dueOn: date("due_on").notNull(),
  commissionAmount: numeric("commission_amount", { precision: 12, scale: 2 }).notNull().default("0"),
  contentsAmount: numeric("contents_amount", { precision: 12, scale: 2 }).notNull().default("0"),
  adjustmentsAmount: numeric("adjustments_amount", { precision: 12, scale: 2 }).notNull().default("0"),
  gross: numeric("gross", { precision: 12, scale: 2 }).notNull(),
  inss: numeric("inss", { precision: 12, scale: 2 }).notNull().default("0"),
  irrf: numeric("irrf", { precision: 12, scale: 2 }).notNull().default("0"),
  iss: numeric("iss", { precision: 12, scale: 2 }).notNull().default("0"),
  net: numeric("net", { precision: 12, scale: 2 }).notNull(),
  taxDoc: text("tax_doc"),
  docNumber: text("doc_number"),
  status: text("status").notNull().default("aberto"),
  paidOn: date("paid_on"),
  notes: text("notes"),
  /** pagamento lançado no site (Recebimentos do Painel do Embaixador) — 0029 */
  sitePaymentId: text("site_payment_id"),
  siteSyncedAt: ts("site_synced_at"),
  createdBy: uuid("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const partnerCommissions = erp.table("partner_commissions", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  partnerId: uuid("partner_id").notNull(),
  orderId: uuid("order_id").notNull(),
  couponCode: text("coupon_code"),
  base: numeric("base", { precision: 12, scale: 2 }).notNull(),
  pct: numeric("pct", { precision: 5, scale: 2 }).notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  paidAt: ts("paid_at").notNull(),
  releasesOn: date("releases_on").notNull(),
  status: text("status").notNull().default("ativa"),
  canceledAt: ts("canceled_at"),
  cancelReason: text("cancel_reason"),
  payoutId: uuid("payout_id"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const partnerContents = erp.table("partner_contents", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  partnerId: uuid("partner_id").notNull(),
  externalId: text("external_id"),
  kind: text("kind").notNull(),
  contentDate: date("content_date").notNull(),
  value: numeric("value", { precision: 12, scale: 2 }).notNull().default("0"),
  link: text("link"),
  notes: text("notes"),
  status: text("status").notNull(),
  deliveredOn: date("delivered_on"),
  paidOnSite: boolean("paid_on_site").notNull().default(false),
  reach: integer("reach"),
  views: integer("views"),
  payoutId: uuid("payout_id"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const partnerAdjustments = erp.table("partner_adjustments", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  partnerId: uuid("partner_id").notNull(),
  kind: text("kind").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  adjDate: date("adj_date").notNull(),
  description: text("description").notNull(),
  commissionId: uuid("commission_id"),
  contentId: uuid("content_id"),
  externalId: text("external_id"),
  payoutId: uuid("payout_id"),
  createdBy: uuid("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const attachments = erp.table("attachments", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: uuid("entity_id").notNull(),
  kind: text("kind").notNull(),
  fileName: text("file_name").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  sha256: text("sha256").notNull(),
  data: bytea("data").notNull(),
  createdBy: uuid("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

Object.assign(tables, {
  partners, coupons, partner_settings: partnerSettings, partner_payouts: partnerPayouts, partner_commissions: partnerCommissions,
  partner_contents: partnerContents, partner_adjustments: partnerAdjustments, attachments,
});

/** Integrações por empresa (0024). Tokens cifrados com AES-256-GCM (src/server/lib/secretbox.ts). */
export const integrations = erp.table("integrations", {
  orgId: uuid("org_id").notNull(),
  provider: text("provider").$type<"melhorenvio">().notNull(),
  env: text("env").$type<"producao" | "sandbox">().notNull(),
  accessTokenEnc: text("access_token_enc").notNull(),
  refreshTokenEnc: text("refresh_token_enc"),
  expiresAt: ts("expires_at"),
  account: jsonb("account").$type<{ name?: string; email?: string; document?: string; companies?: { id: string; name: string; document?: string | null }[] }>().notNull().default({}),
  connectedBy: uuid("connected_by"),
  connectedAt: ts("connected_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.orgId, t.provider] })]);

Object.assign(tables, { integrations });

/** Etiquetas compradas (0025). Uma "gerada" por pedido; canceladas ficam no histórico. */
export const shipments = erp.table("shipments", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  orderId: uuid("order_id").notNull(),
  provider: text("provider").$type<"melhorenvio">().notNull().default("melhorenvio"),
  externalId: text("external_id").notNull(),
  protocol: text("protocol"),
  serviceId: integer("service_id").notNull(),
  carrier: text("carrier").notNull(),
  service: text("service").notNull(),
  price: numeric("price", { precision: 12, scale: 2 }).notNull(),
  deliveryDays: smallint("delivery_days"),
  package: jsonb("package").$type<ShipPackage>().notNull(),
  status: text("status").$type<"gerada" | "cancelada">().notNull().default("gerada"),
  tracking: text("tracking"),
  createdBy: uuid("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
  canceledAt: ts("canceled_at"),
  cancelReason: text("cancel_reason"),
  meStatus: text("me_status"),
  postedAt: ts("posted_at"),
  deliveredAt: ts("delivered_at"),
  syncedAt: ts("synced_at"),
});

Object.assign(tables, { shipments });

// ---------------------------------------------------------------- clientes e tabelas de preço (0032)
export type PriceTier = { minQty: number; price: string };
export const priceTables = erp.table("price_tables", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  name: text("name").notNull(),
  mode: text("mode").$type<"catalogo" | "faixas">().notNull().default("faixas"),
  tiers: jsonb("tiers").$type<PriceTier[]>().notNull().default([]),
  isDefault: boolean("is_default").notNull().default(false),
  notes: text("notes"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  archivedAt: ts("archived_at"),
});

export const customers = erp.table("customers", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  person: text("person").$type<"pf" | "pj">().notNull().default("pf"),
  name: text("name").notNull(),
  tradeName: text("trade_name"),
  doc: text("doc"),
  ie: text("ie"),
  ieStatus: text("ie_status").$type<"contribuinte" | "isento" | "nao_contribuinte">().notNull().default("nao_contribuinte"),
  segment: text("segment"),
  originChannel: text("origin_channel"),
  contactName: text("contact_name"),
  phone: text("phone"),
  whatsapp: text("whatsapp"),
  email: citext("email"),
  cep: text("cep"),
  street: text("street"),
  number: text("number"),
  complement: text("complement"),
  district: text("district"),
  city: text("city"),
  uf: char("uf", { length: 2 }),
  ibge: text("ibge"),
  priceTableId: uuid("price_table_id"),
  defaultModality: text("default_modality").$type<"venda" | "faturada" | "consignacao">().notNull().default("venda"),
  paymentDays: integer("payment_days").notNull().default(0),
  settleRule: text("settle_rule").notNull().default("mensal"),
  consignPrice: numeric("consign_price", { precision: 14, scale: 2 }),
  suggestedPrice: numeric("suggested_price", { precision: 14, scale: 2 }),
  consignUnitId: uuid("consign_unit_id"),
  sellerId: uuid("seller_id"),
  /** 0041: Portal do Lojista. Faturado e Consignado são crédito: só o Daniel libera. */
  portalEnabled: boolean("portal_enabled").notNull().default(false),
  creditApproved: boolean("credit_approved").notNull().default(false),
  consignApproved: boolean("consign_approved").notNull().default(false),
  minOrderPacks: integer("min_order_packs").notNull().default(30),
  creditLimit: numeric("credit_limit", { precision: 14, scale: 2 }),
  portalPdv: boolean("portal_pdv").notNull().default(false),
  /** 0045: loja revendedora (lojista). Marca sozinho com portal, faturado/consignado ou pedido de revenda. */
  reseller: boolean("reseller").notNull().default(false),
  /** 0057: CRM. Etapa de quem ainda não comprou (prospect); quem já comprou é medido pelos pedidos. */
  crmStage: text("crm_stage").$type<"lista" | "contato" | "amostra" | "negociando" | "perdido">(),
  crmLostReason: text("crm_lost_reason"),
  notes: text("notes"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  archivedAt: ts("archived_at"),
});

// ---------------------------------------------------------------- comercial (0033)
export const sellers = erp.table("sellers", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  name: text("name").notNull(),
  kind: text("kind").$type<"interno" | "externo">().notNull().default("interno"),
  userId: uuid("user_id"),
  email: citext("email"),
  phone: text("phone"),
  doc: text("doc"),
  region: text("region"),
  commissionPct: numeric("commission_pct", { precision: 5, scale: 2 }).notNull().default("0"),
  commissionTiers: jsonb("commission_tiers").$type<{ fromPacks: number; pct: string }[]>().notNull().default([]),
  pixKey: text("pix_key"),
  notes: text("notes"),
  active: boolean("active").notNull().default(true),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const goals = erp.table("goals", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  metric: text("metric").$type<"pacotes" | "faturamento" | "pedidos" | "clientes_ativos" | "clientes_novos" | "ticket_medio" | "carteira_ativa">().notNull(),
  scope: text("scope").$type<"empresa" | "vendedor" | "canal" | "cliente" | "segmento" | "tipo">().notNull().default("empresa"),
  scopeRef: text("scope_ref"),
  target: numeric("target", { precision: 14, scale: 2 }).notNull(),
  fromMonth: date("from_month", { mode: "string" }).notNull(),
  toMonth: date("to_month", { mode: "string" }),
  onDashboard: boolean("on_dashboard").notNull().default(false),
  notes: text("notes"),
  createdBy: uuid("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const sellerCommissions = erp.table("seller_commissions", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  sellerId: uuid("seller_id").notNull(),
  refMonth: date("ref_month", { mode: "string" }).notNull(),
  orders: integer("orders").notNull().default(0),
  base: numeric("base", { precision: 14, scale: 2 }).notNull(),
  pct: numeric("pct", { precision: 5, scale: 2 }).notNull(),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  status: text("status").$type<"fechada" | "cancelada">().notNull().default("fechada"),
  createdBy: uuid("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

Object.assign(tables, { price_tables: priceTables, customers, sellers, goals, seller_commissions: sellerCommissions });

// ---------------------------------------------------------------- funcionários, atalhos e avisos (0034)
export const employees = erp.table("employees", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  name: text("name").notNull(),
  jobTitle: text("job_title"),
  department: text("department"),
  doc: text("doc"),
  phone: text("phone"),
  email: citext("email"),
  hiredOn: date("hired_on", { mode: "string" }),
  leftOn: date("left_on", { mode: "string" }),
  status: text("status").$type<"ativo" | "afastado" | "desligado">().notNull().default("ativo"),
  userId: uuid("user_id"),
  sellerId: uuid("seller_id"),
  notes: text("notes"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const userPrefs = erp.table("user_prefs", {
  orgId: uuid("org_id").notNull(),
  userId: uuid("user_id").notNull(),
  shortcuts: text("shortcuts").array().notNull().default([]),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const noticeReads = erp.table("notice_reads", {
  orgId: uuid("org_id").notNull(),
  userId: uuid("user_id").notNull(),
  noticeKey: text("notice_key").notNull(),
  readAt: ts("read_at").notNull().defaultNow(),
});

Object.assign(tables, { employees, user_prefs: userPrefs, notice_reads: noticeReads });

export const pricingScenarios = erp.table("pricing_scenarios", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  name: text("name").notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
  isMain: boolean("is_main").notNull().default(false),
  createdBy: uuid("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  archivedAt: ts("archived_at"),
});
Object.assign(tables, { pricing_scenarios: pricingScenarios });

export const orderDocuments = erp.table("order_documents", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  orderId: uuid("order_id").notNull(),
  settlementId: uuid("settlement_id"),
  kind: text("kind").$type<"pedido" | "termo" | "romaneio" | "acerto">().notNull(),
  token: text("token").notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
  sentTo: citext("sent_to"),
  sentAt: ts("sent_at"),
  viewedAt: ts("viewed_at"),
  acceptedAt: ts("accepted_at"),
  acceptedName: text("accepted_name"),
  acceptedDoc: text("accepted_doc"),
  acceptedIp: text("accepted_ip"),
  acceptedUa: text("accepted_ua"),
  supersededAt: ts("superseded_at"),
  createdBy: uuid("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
});
Object.assign(tables, { order_documents: orderDocuments });

export const businessSegments = erp.table("business_segments", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  name: text("name").notNull(),
  icon: text("icon"),
  sort: integer("sort").notNull().default(0),
  active: boolean("active").notNull().default(true),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const resellerApplications = erp.table("reseller_applications", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  cnpj: char("cnpj", { length: 14 }).notNull(),
  legalName: text("legal_name").notNull(),
  tradeName: text("trade_name"),
  address: jsonb("address").$type<Record<string, string>>().notNull().default({}),
  cnpjStatus: text("cnpj_status"),
  segment: text("segment").notNull(),
  stores: text("stores").$type<"1" | "2-5" | "6-20" | "20+">().notNull(),
  cities: text("cities"),
  contactName: text("contact_name").notNull(),
  contactRole: text("contact_role"),
  whatsapp: text("whatsapp").notNull(),
  email: citext("email").notNull(),
  ie: text("ie"),
  ieStatus: text("ie_status").$type<"contribuinte" | "isento" | "nao_contribuinte">().notNull(),
  wants: text("wants").array().notNull().default(sql`'{}'`),
  volume: text("volume"),
  heardFrom: text("heard_from"),
  privacyAt: ts("privacy_at").notNull(),
  marketingOptIn: boolean("marketing_opt_in").notNull().default(false),
  status: text("status").$type<"novo" | "em_analise" | "aprovado" | "recusado">().notNull().default("novo"),
  decidedBy: uuid("decided_by"),
  decidedAt: ts("decided_at"),
  decisionNote: text("decision_note"),
  customerId: uuid("customer_id"),
  ip: text("ip"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const portalUsers = erp.table("portal_users", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  customerId: uuid("customer_id").notNull(),
  email: citext("email").notNull(),
  name: text("name").notNull(),
  passwordHash: text("password_hash"),
  status: text("status").$type<"ativo" | "bloqueado">().notNull().default("ativo"),
  lastLoginAt: ts("last_login_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const portalSessions = erp.table("portal_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  portalUserId: uuid("portal_user_id").notNull(),
  tokenHash: text("token_hash").notNull(),
  expiresAt: ts("expires_at").notNull(),
  revokedAt: ts("revoked_at"),
  ip: text("ip"),
  userAgent: text("user_agent"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const portalTokens = erp.table("portal_tokens", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  portalUserId: uuid("portal_user_id").notNull(),
  kind: text("kind").$type<"criar" | "redefinir">().notNull(),
  tokenHash: text("token_hash").notNull(),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
});
Object.assign(tables, { business_segments: businessSegments, reseller_applications: resellerApplications, portal_users: portalUsers,
  portal_sessions: portalSessions, portal_tokens: portalTokens });

// ---------------------------------------------------------------- 0043 recuperar vendas

export const siteCheckouts = erp.table("site_checkouts", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  externalRef: text("external_ref").notNull(),
  kit: text("kit").notNull(),
  kitName: text("kit_name"),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull().default("0"),
  couponCode: text("coupon_code"),
  customerName: text("customer_name"),
  email: citext("email"),
  phone: text("phone"),
  doc: text("doc"),
  address: jsonb("address").$type<Record<string, string | undefined>>(),
  groupKey: text("group_key"),
  mpStatus: text("mp_status"),
  siteStatus: text("site_status"),
  payState: text("pay_state").$type<"aguardando" | "abandonado" | "recusado" | "pago" | "recuperado" | "cancelado" | "substituido">().notNull(),
  replacedBy: text("replaced_by"),
  createdOnSite: ts("created_on_site").notNull(),
  paidAt: ts("paid_at"),
  orderId: uuid("order_id"),
  contactedAt: ts("contacted_at"),
  contactedBy: uuid("contacted_by"),
  contactResult: text("contact_result").$type<"vai_pagar" | "desistiu" | "sem_resposta">(),
  contactNote: text("contact_note"),
  whatsAt: ts("whats_at"),
  anonymizedAt: ts("anonymized_at"),
  archivedAt: ts("archived_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const messageTemplates = erp.table("message_templates", {
  orgId: uuid("org_id").notNull(),
  key: text("key").notNull(),
  body: text("body").notNull(),
  updatedBy: uuid("updated_by"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const recoverySeen = erp.table("recovery_seen", {
  orgId: uuid("org_id").notNull(),
  userId: uuid("user_id").notNull(),
  seenAt: ts("seen_at").notNull().defaultNow(),
});

Object.assign(tables, { site_checkouts: siteCheckouts, message_templates: messageTemplates, recovery_seen: recoverySeen });

// ---------------------------------------------------------------- 0044 painel único

export const siteOutbox = erp.table("site_outbox", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  externalRef: text("external_ref").notNull(),
  orderId: uuid("order_id"),
  action: text("action").$type<"enviado" | "reabrir" | "nota" | "arquivar" | "desarquivar">().notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
  status: text("status").$type<"pendente" | "enviado" | "substituido">().notNull().default("pendente"),
  attempts: integer("attempts").notNull().default(0),
  lastError: text("last_error"),
  nextTryAt: ts("next_try_at").notNull().defaultNow(),
  createdBy: uuid("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
  sentAt: ts("sent_at"),
});

export const listSeen = erp.table("list_seen", {
  orgId: uuid("org_id").notNull(),
  userId: uuid("user_id").notNull(),
  list: text("list").notNull(),
  seenAt: ts("seen_at").notNull().defaultNow(),
});

export const siteChecks = erp.table("site_checks", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  checkedAt: ts("checked_at").notNull().defaultNow(),
  ok: boolean("ok").notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
});

Object.assign(tables, { site_outbox: siteOutbox, list_seen: listSeen, site_checks: siteChecks });

// ---------------------------------------------------------------- 0046 painel Coleção Origem

export const siteMetricsCache = erp.table("site_metrics_cache", {
  orgId: uuid("org_id").notNull(),
  key: text("key").notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
  fetchedAt: ts("fetched_at").notNull().defaultNow(),
});

Object.assign(tables, { site_metrics_cache: siteMetricsCache });

/** Asaas (só leitura): cobranças/boletos espelhados do Asaas e ligados ao a receber. */
export const asaasPayments = erp.table("asaas_payments", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  asaasId: text("asaas_id").notNull(),
  asaasCustomer: text("asaas_customer"),
  customerName: text("customer_name"),
  customerDoc: text("customer_doc"),
  value: numeric("value", { precision: 14, scale: 2 }).notNull(),
  netValue: numeric("net_value", { precision: 14, scale: 2 }),
  status: text("status").notNull(),
  billingType: text("billing_type"),
  dueDate: date("due_date"),
  paymentDate: date("payment_date"),
  description: text("description"),
  externalReference: text("external_reference"),
  invoiceUrl: text("invoice_url"),
  deleted: boolean("deleted").notNull().default(false),
  finEntryId: uuid("fin_entry_id"),
  linkKind: text("link_kind").$type<"auto" | "manual">(),
  settledByErp: boolean("settled_by_erp").notNull().default(false),
  syncedAt: ts("synced_at").notNull().defaultNow(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const asaasSync = erp.table("asaas_sync", {
  orgId: uuid("org_id").primaryKey(),
  syncedAt: ts("synced_at"),
  balance: numeric("balance", { precision: 14, scale: 2 }),
  error: text("error"),
});
Object.assign(tables, { asaas_payments: asaasPayments, asaas_sync: asaasSync });

/** Notas fiscais de venda (XML do Base), ligadas ao pedido. */
export const salesInvoices = erp.table("sales_invoices", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  accessKey: char("access_key", { length: 44 }).notNull(),
  number: integer("number").notNull(),
  series: text("series"),
  issuedOn: date("issued_on").notNull(),
  destDoc: text("dest_doc"),
  destName: text("dest_name"),
  total: numeric("total", { precision: 14, scale: 2 }).notNull(),
  canceled: boolean("canceled").notNull().default(false),
  orderId: uuid("order_id"),
  linkKind: text("link_kind").$type<"auto" | "manual">(),
  noOrder: boolean("no_order").notNull().default(false),
  xml: text("xml").notNull(),
  createdBy: uuid("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
});
Object.assign(tables, { sales_invoices: salesInvoices });

/** Extrato do Asaas (só leitura): tarifas fora das cobranças viram despesa; o resto fica para conferir. */
export const asaasTransactions = erp.table("asaas_transactions", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  asaasId: text("asaas_id").notNull(),
  happenedOn: date("happened_on").notNull(),
  type: text("type").notNull(),
  value: numeric("value", { precision: 14, scale: 2 }).notNull(),
  description: text("description"),
  paymentRef: text("payment_ref"),
  handling: text("handling").$type<"tarifa" | "cobranca" | "conferir">().notNull(),
  finEntryId: uuid("fin_entry_id"),
  createdAt: ts("created_at").notNull().defaultNow(),
});
Object.assign(tables, { asaas_transactions: asaasTransactions });

/** 0057: CRM. Visita/contato com o resultado e a contagem de pacotinhos no balcão (dá o giro real). */
export const crmVisits = erp.table("crm_visits", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  customerId: uuid("customer_id").notNull(),
  userId: uuid("user_id"),
  sellerId: uuid("seller_id"),
  happenedAt: ts("happened_at").notNull().defaultNow(),
  channel: text("channel").$type<"visita" | "whatsapp" | "ligacao">().notNull().default("visita"),
  result: text("result").$type<"pediu" | "vai_pedir" | "sem_interesse" | "ausente" | "relacionamento">().notNull(),
  packsLeft: integer("packs_left"),
  note: text("note"),
  photoId: uuid("photo_id"),
  createdAt: ts("created_at").notNull().defaultNow(),
});
/** 0057: CRM. Próxima ação combinada com o ponto. */
export const crmTasks = erp.table("crm_tasks", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  customerId: uuid("customer_id").notNull(),
  title: text("title").notNull(),
  dueOn: date("due_on").notNull(),
  status: text("status").$type<"aberta" | "feita" | "cancelada">().notNull().default("aberta"),
  visitId: uuid("visit_id"),
  createdBy: uuid("created_by"),
  doneBy: uuid("done_by"),
  doneAt: ts("done_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
});
Object.assign(tables, { crm_visits: crmVisits, crm_tasks: crmTasks });
