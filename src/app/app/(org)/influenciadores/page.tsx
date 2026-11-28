import Link from "next/link";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { ddmm } from "@/server/lib/dates";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { housekeeping, MODELS, partnersOverview } from "@/server/modules/marketing/partners";
import { getSiteSync } from "@/server/modules/sales/site-import";
import { requireTenant } from "@/server/web/session";
import { CloseMonthDialog, SettingsDialog, SyncPartnersButton } from "./forms";
import { PartnerTabs } from "./tabs";

export const metadata = { title: "Influenciadores" };
const brl = (v: string | bigint) => formatBRL(typeof v === "bigint" ? v : parseMoney(v));
const pct = (v: string) => `${Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;

export default async function Page() {
  const t = await requireTenant();
  if (!can(t, "sales.read")) return <NoAccess />;
  const actor = { userId: t.userId, orgId: t.orgId, ip: t.ip };
  try { await housekeeping(actor); } catch { /* a tela abre mesmo assim */ }
  const [ov, sync] = await Promise.all([partnersOverview(actor), getSiteSync(actor)]);
  const fin = can(t, "finance.manage");
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(Date.UTC(Number(ov.today.slice(0, 4)), Number(ov.today.slice(5, 7)) - 2 - i, 1));
    const v = d.toISOString().slice(0, 7);
    return { value: v, label: d.toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" }) };
  });
  const tt = ov.totals;
  return (
    <>
      <div className="page-head">
        <div><h1>Influenciadores</h1>
          <p>Cada venda com o cupom do influenciador gera comissão. Ela fica a liberar por {ov.settings.releaseDays} dias depois do pagamento e é paga todo dia {ov.settings.payDay}, com conteúdos entregues e ajustes.</p></div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          {can(t, "sales.manage") && sync.configured && <SyncPartnersButton />}
          {fin && <SettingsDialog s={ov.settings} />}
          {fin && <CloseMonthDialog months={months} />}
        </div>
      </div>
      <PartnerTabs on="lista" />

      <section className="tiles cols-4" aria-label="Resumo">
        <div className="tile"><div className="label">A liberar</div><div className="value sm">{brl(tt.pending)}</div><div className="hint">dentro dos {ov.settings.releaseDays} dias do arrependimento</div></div>
        <div className="tile ok"><div className="label">Liberado para o próximo repasse</div><div className="value sm">{brl(tt.released)}</div>
          <div className="hint">comissões + conteúdos + ajustes · pagamento {ddmm(ov.nextPay)}</div></div>
        <Link href="/app/influenciadores/repasses" className={`tile ${tt.toPay > 0n ? "warn" : ""}`} style={{ textDecoration: "none" }}>
          <div className="label">Repasses a pagar</div><div className="value sm">{brl(tt.toPay)}</div><div className="hint">já no Contas a pagar</div></Link>
        <div className="tile"><div className="label">Vendas com cupom</div><div className="value sm">{tt.orders}</div><div className="hint">{tt.packs} pacotinho(s) · {brl(tt.paid)} já pagos</div></div>
      </section>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Influenciadores</h2><span className="muted small">cadastro e cupons vêm do painel do site</span></div>
        {ov.rows.length === 0 ? (
          <p className="muted">Nenhum influenciador ainda. Cadastre no painel do site (/parceiros/admin.html) e clique em “Importar do site”.</p>
        ) : (
          <div className="table-wrap"><table>
            <thead><tr><th>Influenciador</th><th>Cupom</th><th>Contrato</th><th className="num">Vendas</th><th className="num">Pacotinhos</th>
              <th className="num">Faturado <span className="sub">sem frete</span></th><th className="num">A liberar</th><th className="num">Liberado</th><th className="num">A pagar</th></tr></thead>
            <tbody>{ov.rows.map((r) => {
              const lib = parseMoney(r.released) + parseMoney(r.contents) + parseMoney(r.adjustments);
              return (
                <tr key={r.id} className={r.active ? "" : "struck"}>
                  <td><Link href={`/app/influenciadores/${r.id}`}><b>{r.name}</b></Link>{r.instagram && <span className="sub">@{r.instagram}</span>}
                    {!r.active && <span className="badge">pausado</span>}</td>
                  <td className="mono">{r.couponCode ?? "—"}<span className="sub">{pct(r.discountPct)} desc. · {pct(r.commissionPct)} com.</span></td>
                  <td>{MODELS[r.model] ?? r.model}<span className="sub">{r.taxDoc === "rpa" ? "RPA" : r.taxDoc === "nf" ? "NF (MEI)" : "documento a definir"}</span></td>
                  <td className="num">{r.orders}</td><td className="num">{r.packs}</td><td className="num">{brl(r.revenue)}</td>
                  <td className="num">{brl(r.pending)}</td><td className="num">{brl(lib)}</td><td className="num"><b>{brl(r.toPay)}</b></td>
                </tr>);
            })}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}
