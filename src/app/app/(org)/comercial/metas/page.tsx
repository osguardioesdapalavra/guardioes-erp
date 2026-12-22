import { endGoalAction, saveGoalAction } from "@/app/actions/commercial";
import { fmtNum } from "@/app/ui/charts";
import { ActionForm, Submit } from "@/app/ui/forms";
import { Modal } from "@/app/ui/modal";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { todayIn } from "@/server/lib/dates";
import { formatBRL } from "@/server/lib/money";
import { listGoals, listSellers } from "@/server/modules/commercial/commercial";
import { METRICS, SCOPES, TIPOS } from "@/server/modules/commercial/metrics";
import { customerOptions, customerSegments } from "@/server/modules/customers/customers";
import { CHANNEL_FILTER_LABEL, CHANNEL_GROUPS } from "@/server/modules/sales/format";
import { requireTenant } from "@/server/web/session";
import { ComTabs, monthLabel } from "../tabs";
import { GoalForm } from "./goal-form";

export const metadata = { title: "Metas" };

export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "sales.read")) return <NoAccess />;
  const [gs, sl, cs, segs] = await Promise.all([listGoals(t), listSellers(t, { all: true }), customerOptions(t), customerSegments(t)]);
  const month = todayIn(t.timezone).slice(0, 7);
  const sellers = sl.map((x) => ({ value: x.s.id, label: x.s.name }));
  const channels = CHANNEL_GROUPS.flatMap((g) => g.channels.map((c) => ({ value: c, label: `${g.label} · ${CHANNEL_FILTER_LABEL[c]}` })));
  const customers = cs.filter((c) => c.defaultModality !== "venda" || c.segment).map((c) => ({ value: c.id, label: c.tradeName ? `${c.tradeName} (${c.name})` : c.name }));
  const refName = (scope: string, ref: string | null) => scope === "empresa" ? "Empresa toda"
    : scope === "vendedor" ? sellers.find((s) => s.value === ref)?.label ?? "vendedor"
    : scope === "cliente" ? cs.find((c) => c.id === ref)?.name ?? "cliente"
    : scope === "canal" ? CHANNEL_FILTER_LABEL[ref as keyof typeof CHANNEL_FILTER_LABEL] ?? ref
    : scope === "tipo" ? TIPOS[ref as keyof typeof TIPOS] ?? ref : ref;
  const val = (metric: keyof typeof METRICS, v: string) => METRICS[metric].money ? formatBRL(BigInt(Math.round(Number(v) * 100))) : fmtNum(Number(v));
  const active = gs.filter((g) => !g.toMonth || g.toMonth >= `${month}-01`);
  const old = gs.filter((g) => g.toMonth && g.toMonth < `${month}-01`);
  const manage = can(t, "sales.manage");
  const form = (g?: (typeof gs)[number]) => (
    <GoalForm action={saveGoalAction} month={month} sellers={sellers} channels={channels} customers={customers} segments={segs}
      initial={g ? { id: g.id, metric: g.metric, scope: g.scope, scopeRef: g.scopeRef ?? "", target: g.target.replace(".", ","), fromMonth: g.fromMonth.slice(0, 7),
        toMonth: g.toMonth?.slice(0, 7) ?? "", onDashboard: g.onDashboard, notes: g.notes ?? "" }
        : { metric: "pacotes", scope: "empresa", scopeRef: "", target: "", fromMonth: month, toMonth: "", onDashboard: gs.length === 0, notes: "" }} />
  );
  const table = (list: typeof gs, editable: boolean) => (
    <div className="table-wrap"><table>
      <thead><tr><th>Meta</th><th>De quem</th><th>Por mês</th><th>Vale</th><th /></tr></thead>
      <tbody>{list.map((g) => (
        <tr key={g.id}>
          <td><b>{METRICS[g.metric].label}</b>{g.onDashboard && <span className="badge info" style={{ marginLeft: 6 }}>no painel</span>}{g.notes && <div className="muted small">{g.notes}</div>}</td>
          <td>{SCOPES[g.scope]}{g.scope !== "empresa" && <div className="muted small">{refName(g.scope, g.scopeRef)}</div>}</td>
          <td className="money">{val(g.metric, g.target)}</td>
          <td className="small">{monthLabel(g.fromMonth.slice(0, 7))}{g.toMonth ? ` até ${monthLabel(g.toMonth.slice(0, 7))}` : " em diante"}</td>
          <td>{editable && manage && <div className="row" style={{ gap: 6 }}>
            <Modal trigger="Editar" triggerClass="btn btn-ghost btn-sm" title="Editar meta" size="md">{form(g)}</Modal>
            <ActionForm action={endGoalAction}><input type="hidden" name="id" value={g.id} /><Submit className="btn btn-ghost btn-sm">Encerrar</Submit></ActionForm>
          </div>}</td>
        </tr>
      ))}</tbody>
    </table></div>
  );
  return (
    <>
      <div className="page-head">
        <div><h1>Metas</h1><p>Escolha o que medir (pacotes, faturamento, pedidos, clientes) e de quem (empresa, vendedor, canal, ponto de venda, segmento). Vale todo mês até você mudar.</p></div>
        {manage && <Modal trigger="Nova meta" triggerClass="btn btn-accent" title="Nova meta" size="md">{form()}</Modal>}
      </div>
      <ComTabs on="metas" />
      <section className="card">
        <div className="card-head"><h2>Valendo</h2></div>
        {active.length === 0 ? <div className="empty"><h3>Nenhuma meta ainda</h3><p>Comece pela meta da empresa em pacotes por mês: ela aparece no topo do Painel.</p></div> : table(active, true)}
      </section>
      {old.length > 0 && <details className="card"><summary><b>Metas de meses passados</b> <span className="muted small">({old.length})</span></summary>{table(old, false)}</details>}
    </>
  );
}
