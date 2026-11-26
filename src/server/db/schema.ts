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
export const orderChannel = erp.enum("order_channel", ["site", "mercado_livre", "shopee", "tiktok", "ponto_venda", "manual", "instagram", "whatsapp", "evento", "outro"]);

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
export const productionStatus = erp.enum("production_status", ["lancado", "cancelado"]);

export const productionParams = erp.table("production_params", {
  orgId: uuid("org_id").primaryKey(),
  energyKwhPrice: numeric("energy_kwh_price", { precision: 18, scale: 6 }).notNull().default("0"),
  laborHourCost: numeric("labor_hour_cost", { precision: 14, scale: 2 }).notNull().default("0"),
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
}, (t) => [primaryKey({ columns: [t.orgId, t.itemId] })]);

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
};

export const printProfileFilaments = erp.table("print_profile_filaments", {
  orgId: uuid("org_id").notNull(),
  itemId: uuid("item_id").notNull(),
  filamentItemId: uuid("filament_item_id").notNull(),
  slot: smallint("slot").notNull(),
  grams: numeric("grams", { precision: 14, scale: 3 }).notNull(),
  color: text("color"),
  altFilamentItemId: uuid("alt_filament_item_id"),
}, (t) => [primaryKey({ columns: [t.orgId, t.itemId, t.filamentItemId] })]);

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
  production_params: productionParams, printers, print_profiles: printProfiles, print_jobs: printJobs, print_profile_filaments: printProfileFilaments, production_orders: productionOrders,
  pack_jobs: packJobs, pack_job_inputs: packJobInputs,
});

export const shippingSettings = erp.table("shipping_settings", {
  orgId: uuid("org_id").primaryKey(),
  envelopeItemId: uuid("envelope_item_id"),
  boxItemId: uuid("box_item_id"),
  envelopeMaxItems: integer("envelope_max_items").notNull().default(6),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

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

export const consignmentSettlements = erp.table("consignment_settlements", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull(),
  pointId: uuid("point_id").notNull(),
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
  fin_accounts: finAccounts, fin_entries: finEntries, consignment_points: consignmentPoints,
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
