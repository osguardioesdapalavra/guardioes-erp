import Link from "next/link";
import { countBatchAction } from "@/app/actions/inventory";
import { ActionForm, Field, Submit } from "@/app/ui/forms";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { formatQty } from "@/server/lib/qty";
import { countSheet, unitOptions } from "@/server/modules/inventory/inventory";
import { requireTenant } from "@/server/web/session";

export const metadata = { title: "Contagem de estoque" };

const KIND: Record<string, string> = { produto: "Peças e pacotes", materia_prima: "Matéria-prima (filamento)", embalagem: "Embalagens", componente: "Componentes", kit: "Kits" };
const costLabel = (c: string | null) => (c ? Number(c).toLocaleString("pt-BR", { maximumFractionDigits: 6 }) : "");

/** Inventário de abertura (ou contagem do mês): todos os itens numa tela, um botão. */
export default async function Page({ searchParams }: { searchParams: Promise<{ u?: string }> }) {
  const t = await requireTenant();
  if (!can(t, "inventory.adjust")) return <NoAccess />;
  const us = (await unitOptions(t)).filter((u) => u.kind !== "consignacao");
  const sp = await searchParams;
  const unit = us.find((u) => u.id === sp.u) ?? us[0];
  if (!unit) return <div className="empty"><h3>Cadastre uma unidade antes</h3></div>;
  const rows = await countSheet(t, unit.id);
  const groups = [...new Set(rows.map((r) => r.kind))];
  return (
    <>
      <div className="crumbs"><Link href="/app/estoque">Estoque</Link> / Contagem</div>
      <div className="page-head"><div><h1>Contagem de estoque</h1>
        <p>Conte o que tem na prateleira e digite. O sistema lança só a diferença. Deixe em branco o que não contou.</p></div></div>
      {us.length > 1 && <div className="row" style={{ gap: 8, marginBottom: 12 }}>{us.map((u) => (
        <Link key={u.id} className={`btn btn-sm ${u.id === unit.id ? "btn-primary" : "btn-ghost"}`} href={`/app/estoque/contagem?u=${u.id}`}>{u.name}</Link>))}</div>}
      <ActionForm action={countBatchAction} resetOnOk>
        <input type="hidden" name="unitId" value={unit.id} />
        {groups.map((g) => (
          <section className="card" key={g}>
            <div className="card-head"><h2>{KIND[g] ?? g}</h2></div>
            <div className="table-wrap"><table>
              <thead><tr><th>Item</th><th>No sistema</th><th>Contado</th><th>Custo unitário (R$)</th></tr></thead>
              <tbody>{rows.filter((r) => r.kind === g).map((r) => (
                <tr key={r.id}>
                  <td><input type="hidden" name="itemId" value={r.id} /><span className="mono">{r.sku}</span> · {r.name}</td>
                  <td>{formatQty(r.onHand, r.unit)}</td>
                  <td><input name={`counted_${r.id}`} inputMode="decimal" placeholder={r.unit === "g" ? "gramas" : "qtd"} aria-label={`Contado de ${r.sku}`} style={{ width: 110 }} /></td>
                  <td><input name={`cost_${r.id}`} inputMode="decimal" defaultValue={costLabel(r.avg ?? r.ref)} aria-label={`Custo de ${r.sku}`} style={{ width: 120 }} />
                    {r.unit === "g" && <span className="sub">por grama</span>}</td>
                </tr>))}</tbody>
            </table></div>
          </section>
        ))}
        <section className="card">
          <Field name="reason" label="Motivo" required defaultValue="Inventário de abertura" />
          <p className="muted small">Se contou mais do que o sistema tem, a diferença entra com o custo da linha. Se contou menos, sai pelo custo médio. Tudo vai junto: se um item der erro, nada é lançado.</p>
          <div><Submit pendingText="Lançando…">Lançar contagem</Submit></div>
        </section>
      </ActionForm>
    </>
  );
}

