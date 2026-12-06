import Link from "next/link";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { ddmm } from "@/server/lib/dates";
import { formatBRL, parseMoney } from "@/server/lib/money";
import { ARK_STATUS, envoyNo, envoyTitle, housekeeping, MODELS, partnersOverview } from "@/server/modules/marketing/partners";
import { getSiteSync } from "@/server/modules/sales/site-import";
import { requireTenant } from "@/server/web/session";
import { CloseMonthDialog, EnvoyDialog, SettingsDialog, SyncPartnersButton } from "./forms";
import { PartnerTabs } from "./tabs";

export const metadata = { title: "Embaixadores da Palavra" };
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
        <div><h1><span aria-hidden>👑</span> Embaixadores da Palavra</h1>
          <p className="versiculo">“Somos embaixadores de Cristo.”<cite>2 Coríntios 5:20</cite></p>
          <p>Cada família alcançada com o cupom do Embaixador gera comissão. Ela fica a liberar por {ov.settings.releaseDays} dias depois do pagamento e é paga todo dia {ov.settings.payDay}, com conteúdos entregues e ajustes.</p></div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          {can(t, "sales.manage") && sync.configured && <EnvoyDialog nextNumber={Math.max(0, ...ov.rows.map((r) => r.number ?? 0)) + 1} />}
          {can(t, "sales.manage") && sync.configured && <SyncPartnersButton />}
          {fin && <SettingsDialog s={ov.settings} />}
          {fin && <CloseMonthDialog months={months} />}
        </div>
      </div>
      <PartnerTabs on="lista" />

      <section className="tiles cols-4" aria-label="Resumo">
        <div className="tile"><div className="label">A liberar</div><div className="value sm">{brl(tt.pending)}</div><div className="hint">dentro dos {ov.settings.releaseDays} dias do arrependimento</div></div>
        <div className="tile ok"><div className="label">Liberado para o próximo repasse</div><div className="value sm a-receber">{brl(tt.released)}</div>
          <div className="hint">comissões + conteúdos + ajustes · pagamento {ddmm(ov.nextPay)}</div></div>
        <Link href="/app/influenciadores/repasses" className={`tile ${tt.toPay > 0n ? "warn" : ""}`} style={{ textDecoration: "none" }}>
          <div className="label">Repasses a pagar</div><div className="value sm">{brl(tt.toPay)}</div><div className="hint">já no Contas a pagar</div></Link>
        <div className="tile"><div className="label">Frutos da missão</div><div className="value sm">{tt.orders}</div><div className="hint">venda(s) · {tt.packs} pacotinho(s) · {brl(tt.paid)} já pagos</div></div>
      </section>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h2>Embaixadores</h2><span className="muted small">convocação, cadastro e cupons feitos aqui vão para o site na hora</span></div>
        {ov.rows.length === 0 ? (
          <p className="muted">Nenhum Embaixador ainda. Clique em “Convocar Embaixador”.</p>
        ) : (
          <div className="table-wrap"><table>
            <thead><tr><th>Embaixador</th><th>Cupom</th><th>Missão</th><th>Arca</th><th className="num">Frutos <span className="sub">vendas</span></th><th className="num">Pacotinhos</th>
              <th className="num">Faturado <span className="sub">sem frete</span></th><th className="num">A liberar</th><th className="num">Liberado</th><th className="num">A pagar</th></tr></thead>
            <tbody>{ov.rows.map((r) => {
              const lib = parseMoney(r.released) + parseMoney(r.contents) + parseMoney(r.adjustments);
              return (
                <tr key={r.id} className={r.active ? "" : "struck"}>
                  <td><div className="envoy-name">{r.number && <span className="envoy-no sm" aria-hidden>{String(r.number).padStart(2, "0")}</span>}
                    <span className="who"><Link href={`/app/influenciadores/${r.id}`}><b>{envoyNo(r.number) ? `${envoyNo(r.number)} · ` : ""}{r.name}</b></Link>
                      <span className="small"><span className="selo-emb">{envoyTitle(r.gender)} da Palavra</span>{r.instagram && <span className="muted"> @{r.instagram}</span>}</span>
                      {!r.active && <span className="badge">missão pausada</span>}</span></div></td>
                  <td className="mono">{r.couponCode ?? "—"}<span className="sub">{pct(r.discountPct)} desc. · {pct(r.commissionPct)} com.</span></td>
                  <td>{MODELS[r.model] ?? r.model}<span className="sub">{r.taxDoc === "rpa" ? "RPA" : r.taxDoc === "nf" ? "NF (MEI)" : "documento a definir"}</span></td>
                  <td><span className={`badge ${r.arkStatus === "entregue" ? "ok" : r.arkStatus === "enviada" ? "info" : r.arkStatus === "preparando" ? "warn" : ""}`}>{ARK_STATUS[r.arkStatus]}</span></td>
                  <td className="num">{r.orders}</td><td className="num">{r.packs}</td><td className="num">{brl(r.revenue)}</td>
                  <td className="num">{brl(r.pending)}</td><td className="num a-receber">{brl(lib)}</td><td className="num"><b>{brl(r.toPay)}</b></td>
                </tr>);
            })}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}
