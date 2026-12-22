import Link from "next/link";
import { fmtNum } from "@/app/ui/charts";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { carteira, LEVEL_A, LEVEL_B, LOST_DAYS, RISK_DAYS, SITUATIONS, type Situation } from "@/server/modules/commercial/carteira";
import { requireTenant } from "@/server/web/session";
import { ComTabs } from "../tabs";

export const metadata = { title: "Carteira de lojistas" };

const br = (d: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : "—");
const FILTERS: { key: "todos" | Situation; label: string }[] = [
  { key: "todos", label: "Todos" }, { key: "recomprar", label: "Recomprar agora" }, { key: "risco", label: "Em risco" },
  { key: "perdido", label: "Pararam" }, { key: "nunca", label: "Nunca compraram" }, { key: "consignado", label: "Consignado" }, { key: "em_dia", label: "Em dia" },
];

export default async function Page({ searchParams }: { searchParams: Promise<{ ver?: string }> }) {
  const t = await requireTenant();
  if (!can(t, "sales.read")) return <NoAccess />;
  const sp = await searchParams;
  const { list, summary: s } = await carteira(t);
  const ver = (FILTERS.some((f) => f.key === sp.ver) ? sp.ver : "todos") as (typeof FILTERS)[number]["key"];
  const rows = ver === "todos" ? list : list.filter((l) => l.situation === ver);
  const withLevel = s.levels.A + s.levels.B + s.levels.C;
  return (
    <>
      <div className="page-head">
        <div><h1>Carteira de lojistas</h1>
          <p>Quem está comprando, quem deve recomprar e quem está sumindo. Nível pela média de pacotes por mês nos últimos 90 dias
            (A: {LEVEL_A}+, B: {LEVEL_B} a {LEVEL_A - 1}, C: menos de {LEVEL_B}). Ativo = comprou nos últimos {LOST_DAYS} dias.</p></div>
      </div>
      <ComTabs on="carteira" />

      <section className="grid grid-4" aria-label="Resumo da carteira">
        <div className="stat"><div className="label">Lojistas ativos</div><div className="value">{fmtNum(s.active)}</div>
          <div className="hint">{s.activeGoal !== null ? `meta do mês: ${fmtNum(s.activeGoal)}` : "sem meta de carteira neste mês"} · {s.total} cadastrados</div></div>
        <div className="stat"><div className="label">Nível A (TOP)</div><div className="value">{s.pctA}%</div>
          <div className="hint">{s.levels.A} A · {s.levels.B} B · {s.levels.C} C {withLevel ? "" : "(sem compras ainda)"} · plano: 20% A</div></div>
        <div className="stat"><div className="label">Recomprar agora</div><div className="value">{s.recomprar}</div>
          <div className="hint">compra prevista em até 7 dias ou atrasada</div></div>
        <div className="stat"><div className="label">Em risco · pararam</div><div className="value">{s.risco} · {s.perdido}</div>
          <div className="hint">{RISK_DAYS} a {LOST_DAYS} dias · mais de {LOST_DAYS} dias sem comprar</div></div>
      </section>
      <p className="muted small" style={{ marginTop: 8 }}>
        Novos lojistas no mês: <b>{s.novosMes}</b>{s.novosGoal !== null ? ` de ${fmtNum(s.novosGoal)} da meta` : ""}
        {s.nunca ? ` · ${s.nunca} cadastrado(s) que nunca compraram` : ""}{s.consignado ? ` · ${s.consignado} com consignado na loja` : ""}.
      </p>

      <nav className="tabs" aria-label="Filtrar carteira" style={{ margin: "16px 0 12px" }}>
        {FILTERS.map((f) => {
          const n = f.key === "todos" ? list.length : list.filter((l) => l.situation === f.key).length;
          return <Link key={f.key} href={f.key === "todos" ? "/app/comercial/carteira" : `/app/comercial/carteira?ver=${f.key}`}
            className={ver === f.key ? "on" : ""} aria-current={ver === f.key ? "page" : undefined}>{f.label} ({n})</Link>;
        })}
      </nav>

      <section className="card">
        {rows.length === 0 ? (
          <div className="empty"><h3>{list.length ? "Ninguém nesta situação" : "Nenhum lojista cadastrado ainda"}</h3>
            <p>{list.length ? "Ótimo sinal." : "Lojistas aparecem aqui quando o cliente é marcado como Lojista em Clientes, ou faz um pedido de revenda, consignado ou pelo portal."}</p></div>
        ) : (
          <div className="table-wrap"><table>
            <thead><tr><th>Lojista</th><th>Situação</th><th>Nível</th><th>Pacotes/mês</th><th>Última compra</th><th>Próxima prevista</th><th></th></tr></thead>
            <tbody>{rows.map((l) => (
              <tr key={l.id}>
                <td><Link href={`/app/clientes/${l.id}`}><b>{l.name}</b></Link>
                  <div className="muted small">{[l.city && `${l.city}${l.uf ? `/${l.uf}` : ""}`, l.segment, l.seller].filter(Boolean).join(" · ") || "—"}</div></td>
                <td><span className={`badge ${SITUATIONS[l.situation].badge}`}>{SITUATIONS[l.situation].label}</span>
                  {l.situation === "consignado" && <div className="muted small">{l.consign} pacotes na loja</div>}</td>
                <td>{l.level ? <b>{l.level}</b> : <span className="muted">—</span>}</td>
                <td>{l.orders ? fmtNum(l.perMonth) : "—"}{l.orders ? <div className="muted small">{l.orders} pedido(s)</div> : null}</td>
                <td>{br(l.last)}{l.since !== null && <div className="muted small">há {l.since} dia(s)</div>}</td>
                <td>{br(l.nextOn)}{l.orders > 1 && <div className="muted small">compra a cada ~{l.gap} dias</div>}</td>
                <td>{l.wa ? <a className="btn btn-sm btn-whats" href={l.wa} target="_blank" rel="noopener noreferrer">WhatsApp</a>
                  : <span className="muted small">sem WhatsApp no cadastro</span>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
      <p className="muted small" style={{ marginTop: 8 }}>A mensagem abre pronta no WhatsApp para você revisar antes de enviar. Conta a venda confirmada, como no Comercial: consignado entra no acerto.</p>
    </>
  );
}
