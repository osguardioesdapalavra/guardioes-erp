import Link from "next/link";
import { NoAccess } from "@/app/ui/no-access";
import { runAs, can } from "@/server/modules/access/context";
import { listAudit } from "@/server/modules/audit/audit";
import { orgMembers } from "@/server/db/schema";
import { requireTenant } from "@/server/web/session";

export const metadata = { title: "Auditoria" };

/** Áreas do sistema → tipos de registro da trilha. */
const AREAS: Record<string, { label: string; types: string[] }> = {
  producao: { label: "Produção", types: ["print_job", "pack_job", "printer", "print_profile", "production_order", "production_params"] },
  estoque: { label: "Catálogo e estoque", types: ["item", "catalog", "channel_sku", "stock_count", "stock_movement"] },
  pedidos: { label: "Pedidos e envios", types: ["order", "presale_lot", "shipping_settings", "site_sync", "shipment"] },
  compras: { label: "Compras", types: ["purchase", "supplier"] },
  financeiro: { label: "Financeiro", types: ["fin_entry", "fin_account", "partner_payout"] },
  influenciadores: { label: "Embaixadores", types: ["partner", "partner_settings", "partner_payout"] },
  clientes: { label: "Comercial e clientes", types: ["customer", "price_table", "consignment_point", "seller", "goal"] },
  acesso: { label: "Equipe e acesso", types: ["session", "user", "membership", "invitation", "role", "organization", "company", "unit"] },
};

const LABELS: Record<string, string> = {
  "org.created": "Criou a organização", "org.updated": "Alterou a organização",
  "company.created": "Cadastrou empresa", "company.updated": "Alterou empresa", "company.archived": "Arquivou empresa", "company.restored": "Reativou empresa",
  "unit.created": "Cadastrou unidade", "unit.archived": "Arquivou unidade", "unit.restored": "Reativou unidade",
  "team.invited": "Convidou", "team.invite_revoked": "Cancelou convite", "team.invite_accepted": "Aceitou convite",
  "team.role_changed": "Alterou papel", "team.member_suspended": "Suspendeu membro", "team.member_reactivated": "Reativou membro",
  "roles.permissions_changed": "Alterou permissões de papel",
  "auth.login": "Entrou no sistema", "auth.logout": "Saiu do sistema", "auth.password_changed": "Trocou a senha", "auth.password_reset": "Redefiniu a senha",
  "auth.session_revoked": "Encerrou uma sessão",
  "print_job.started": "Iniciou bandeja", "print_job.finished": "Finalizou bandeja", "print_job.recorded": "Lançou bandeja terminada",
  "print_job.adjusted": "Ajustou bandeja", "print_job.canceled": "Cancelou bandeja",
  "pack_job.recorded": "Embalou pacotes", "pack_job.canceled": "Cancelou embalagem",
  "printer.created": "Cadastrou impressora", "printer.updated": "Alterou impressora",
  "print_profile.saved": "Salvou ficha técnica", "print_profile.deleted": "Excluiu ficha técnica", "production.params": "Alterou parâmetros de produção",
  "production_order.created": "Emitiu OP", "production_order.cancelada": "Cancelou OP", "production_order.concluida": "Concluiu OP",
  "item.created": "Cadastrou item", "item.updated": "Alterou item", "item.components_set": "Alterou composição",
  "order.created": "Criou pedido", "order.imported": "Importou pedido do site", "order.paid": "Pagamento do pedido", "order.status": "Mudou status do pedido",
  "order.updated": "Alterou pedido", "order.canceled": "Cancelou pedido", "site_sync.auto": "Importação automática do site",
  "lot.created": "Criou lote", "lot.updated": "Alterou lote",
  "purchase.created": "Lançou compra", "purchase.imported": "Importou nota de compra", "purchase.posted": "Deu entrada na compra",
  "purchase.updated": "Alterou compra", "purchase.canceled": "Cancelou compra", "purchase.discarded": "Descartou compra",
  "supplier.created": "Cadastrou fornecedor", "supplier.updated": "Alterou fornecedor",
  "partner.adjustment": "Ajuste de Embaixador", "partner.ark": "Arca do Embaixador", "partner.settings": "Alterou regras dos repasses", "partner.tax": "Alterou dados fiscais do Embaixador",
  "consignment.shipped": "Enviou consignado", "consignment.settled": "Acertou consignado",
  "consignment.created": "Criou consignado", "consignment.restocked": "Repôs consignado",
  "customer.created": "Cadastrou cliente", "customer.updated": "Alterou cliente",
  "seller.created": "Cadastrou vendedor", "seller.updated": "Alterou vendedor", "seller.customers": "Mudou carteira de vendedor",
  "seller.commission.closed": "Fechou comissão de vendedor", "goal.created": "Criou meta", "goal.updated": "Alterou meta", "goal.ended": "Encerrou meta",
  "price_table.created": "Criou tabela de preço", "price_table.updated": "Alterou tabela de preço",
};

const FIELD: Record<string, string> = {
  maquina: "Máquina", unidade: "Unidade", data: "Data", pecas: "Peças", boas: "Boas", horas: "Horas", filamento: "Filamento",
  motivo_da_falha: "Motivo da falha", custo: "Custo (R$)", observacao: "Observação",
};

/** nomes legíveis para os campos mais comuns nos detalhes */
const KEY: Record<string, string> = {
  good: "boas", planned: "peças", hours: "horas", grams: "gramas", printer: "máquina", reason: "motivo", outcome: "resultado", total: "custo",
  filaments: "filamento", pieces: "peças", trays: "bandejas", name: "nome", qty: "quantidade", running: "estava imprimindo",
};
const OUT: Record<string, string> = { ok: "deu certo", parcial: "parte falhou", falha: "falhou tudo" };
const HIDE = new Set(["number", "item", "purpose"]);
const humanize = (a: string) => a.replace(/[._]/g, " ");
const show = (v: unknown): string => (v === null || v === undefined || v === "" ? "—" : Array.isArray(v) ? v.map(show).join(" · ")
  : typeof v === "object" ? JSON.stringify(v) : String(v));

function Details({ data }: { data: Record<string, unknown> }) {
  const { mudancas, motivo, ...rest } = data as { mudancas?: Record<string, { antes: unknown; depois: unknown }>; motivo?: string } & Record<string, unknown>;
  const keys = Object.keys(rest).filter((k) => !HIDE.has(k) && rest[k] !== null && rest[k] !== undefined && rest[k] !== "");
  const val = (k: string) => {
    const v = rest[k];
    if (k === "outcome" && typeof v === "string") return OUT[v] ?? v;
    if (k === "filaments" && Array.isArray(v)) return v.map((f: { sku?: string; grams?: string }) => `${f.sku}: ${Number(f.grams)} g`).join(" · ");
    return show(v);
  };
  return (
    <div className="small">
      {motivo && <div><b>Motivo:</b> {motivo}</div>}
      {mudancas && (Object.keys(mudancas).length === 0 ? <div className="muted">Nada mudou.</div> :
        <ul style={{ margin: "2px 0", paddingLeft: 16 }}>{Object.entries(mudancas).map(([k, c]) => (
          <li key={k}><b>{FIELD[k] ?? k}:</b> <span className="muted" style={{ textDecoration: "line-through" }}>{show(c.antes)}</span> → <b>{show(c.depois)}</b></li>))}</ul>)}
      {keys.length > 0 && <div className="muted" style={{ wordBreak: "break-word" }}>{keys.map((k) => `${KEY[k] ?? k}: ${val(k)}`).join(" · ")}</div>}
      {!motivo && !mudancas && keys.length === 0 && <span className="muted">—</span>}
    </div>
  );
}

type SP = { antes?: string; quem?: string; area?: string; de?: string; ate?: string; registro?: string };

export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const t = await requireTenant();
  if (!can(t, "audit.read")) return <NoAccess />;
  const sp = await searchParams;
  const before = sp.antes && /^\d+$/.test(sp.antes) ? Number(sp.antes) : undefined;
  const day = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
  const uuidOk = (v?: string) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : undefined);
  const quem = sp.quem === "sistema" ? "sistema" : uuidOk(sp.quem);
  const area = sp.area && AREAS[sp.area] ? sp.area : undefined;
  const filters = { actorUserId: quem, entityTypes: area ? AREAS[area].types : undefined, entityId: sp.registro?.slice(0, 64) || undefined,
    from: day(sp.de), to: day(sp.ate), tz: t.timezone };
  const { rows, nextCursor, members } = await runAs(t, "audit.read", async (tx) => {
    const page = await listAudit(tx, { before, limit: 50, ...filters });
    const people = await tx.select({ id: orgMembers.userId, name: orgMembers.name }).from(orgMembers);
    return { ...page, members: people };
  });
  const names = new Map(members.map((p) => [p.id, p.name]));
  const fmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "medium", timeZone: t.timezone });
  const qs = (extra: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ quem, area, de: filters.from, ate: filters.to, registro: filters.entityId, ...extra })) if (v) p.set(k, v);
    const s = p.toString();
    return `/app/auditoria${s ? `?${s}` : ""}`;
  };
  const filtered = !!(quem || area || filters.from || filters.to || filters.entityId);
  return (
    <>
      <div className="crumbs"><Link href="/app/configuracoes">Configurações</Link> / Auditoria</div>
      <div className="page-head">
        <div>
          <h1>Auditoria</h1>
          <p>Registro permanente de quem fez o quê e quando, com o antes → depois dos ajustes. Ninguém consegue alterar ou apagar estas linhas.</p>
        </div>
      </div>

      <form method="get" action="/app/auditoria" className="card" style={{ marginBottom: 14 }} aria-label="Filtros">
        <div className="grid grid-4" style={{ alignItems: "end" }}>
          <div className="field"><label htmlFor="f-quem">Quem</label>
            <select id="f-quem" name="quem" defaultValue={quem ?? ""}>
              <option value="">Todos</option>
              {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              <option value="sistema">Sistema (automático)</option>
            </select></div>
          <div className="field"><label htmlFor="f-area">Área</label>
            <select id="f-area" name="area" defaultValue={area ?? ""}>
              <option value="">Todas</option>
              {Object.entries(AREAS).map(([k, a]) => <option key={k} value={k}>{a.label}</option>)}
            </select></div>
          <div className="field"><label htmlFor="f-de">De</label><input id="f-de" type="date" name="de" defaultValue={filters.from ?? ""} /></div>
          <div className="field"><label htmlFor="f-ate">Até</label><input id="f-ate" type="date" name="ate" defaultValue={filters.to ?? ""} /></div>
        </div>
        {filters.entityId && <input type="hidden" name="registro" value={filters.entityId} />}
        <div className="row" style={{ gap: 8 }}>
          <button className="btn btn-primary btn-sm" type="submit">Filtrar</button>
          {filtered && <Link className="btn btn-ghost btn-sm" href="/app/auditoria">Limpar</Link>}
          {filters.entityId && <span className="badge info">histórico de um registro</span>}
        </div>
      </form>

      {rows.length === 0 ? <div className="empty"><p>Nenhum registro {filtered ? "com esses filtros" : "ainda"}.</p></div> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Quando</th><th>Quem</th><th>O quê</th><th>Detalhes</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="small" style={{ whiteSpace: "nowrap" }}>{fmt.format(r.at)}</td>
                  <td>{r.actorUserId ? names.get(r.actorUserId) ?? "Ex-membro" : "Sistema"}</td>
                  <td><b>{LABELS[r.action] ?? humanize(r.action)}</b>
                    {typeof r.data.number === "number" && <span className="sub">#{r.data.number}{r.data.item ? ` · ${show(r.data.item)}` : ""}</span>}
                    {r.entityId && <span className="sub"><Link href={qs({ registro: r.entityId, antes: undefined })}>ver histórico</Link></span>}</td>
                  <td><Details data={r.data} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="row" style={{ marginTop: 14 }}>
        {before && <Link className="btn btn-ghost btn-sm" href={qs({})}>Mais recentes</Link>}
        {nextCursor && <Link className="btn btn-ghost btn-sm" href={qs({ antes: String(nextCursor) })}>Mais antigos</Link>}
      </div>
    </>
  );
}
