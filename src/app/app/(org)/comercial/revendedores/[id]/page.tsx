import Link from "next/link";
import { approveApplicationAction, rejectApplicationAction, reviewApplicationAction } from "@/app/actions/portal";
import { ActionForm, Field, SelectField, Submit } from "@/app/ui/forms";
import { NoAccess } from "@/app/ui/no-access";
import { can } from "@/server/modules/access/context";
import { applicationDetail } from "@/server/modules/portal/portal";
import { requireTenant } from "@/server/web/session";

export const metadata = { title: "Revendedor" };

const STATUS: Record<string, [string, string]> = { novo: ["Novo", "warn"], em_analise: ["Em análise", "info"], aprovado: ["Aprovado", "ok"], recusado: ["Recusado", "danger"] };
const WANTS: Record<string, string> = { pix: "Pix", faturado: "Faturado (boleto)", consignado: "Consignado", pdv: "Expositor / display" };
const IE: Record<string, string> = { contribuinte: "Contribuinte", isento: "Isento", nao_contribuinte: "Não contribuinte" };
const fmtCnpj = (d: string) => d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
const fmtPhone = (d: string) => d.replace(/^(\d{2})(\d{4,5})(\d{4})$/, "($1) $2-$3");
const fmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const t = await requireTenant();
  if (!can(t, "crm.read")) return <NoAccess />;
  const { id } = await params;
  const { app: a, existing, tables } = await applicationDetail(t, id);
  const ad = a.address as Record<string, string>;
  const open = a.status === "novo" || a.status === "em_analise";
  const manage = can(t, "crm.manage") && open;
  const rows: [string, React.ReactNode][] = [
    ["Razão social", a.legalName], ["Nome fantasia", a.tradeName ?? "—"],
    ["CNPJ", <>{fmtCnpj(a.cnpj)} {a.cnpjStatus && <span className={`badge ${/ativa/i.test(a.cnpjStatus) ? "ok" : "danger"}`}>{a.cnpjStatus}</span>}</>],
    ["Inscrição estadual", a.ie ? `${a.ie} · ${IE[a.ieStatus]}` : IE[a.ieStatus]],
    ["Endereço", [ad.logradouro, ad.numero, ad.complemento, ad.bairro, [ad.cidade, ad.uf].filter(Boolean).join("/"), ad.cep].filter(Boolean).join(", ") || "—"],
    ["Tipo de negócio", `${a.segment} · ${a.stores === "1" ? "1 loja" : `${a.stores} lojas`}`],
    ...(a.cities ? [["Cidades", a.cities] as [string, string]] : []),
    ["Contato", `${a.contactName}${a.contactRole ? ` (${a.contactRole})` : ""}`],
    ["WhatsApp", <a key="w" href={`https://wa.me/55${a.whatsapp}`} target="_blank" rel="noreferrer">{fmtPhone(a.whatsapp)}</a>],
    ["E-mail", <a key="e" href={`mailto:${a.email}`}>{a.email}</a>],
    ["Quer comprar", a.wants.map((w) => WANTS[w] ?? w).join(", ") || "—"],
    ...(a.volume ? [["Volume estimado", a.volume] as [string, string]] : []),
    ...(a.heardFrom ? [["Como conheceu", a.heardFrom] as [string, string]] : []),
    ["Recebido", `${fmt.format(new Date(a.createdAt))}${a.marketingOptIn ? " · aceita novidades por e-mail" : ""}`],
  ];
  return (
    <>
      <div className="page-head">
        <div><p className="muted small"><Link href="/app/clientes?tipo=cadastros">← Cadastros do site</Link></p>
          <h1>{a.tradeName || a.legalName} <span className={`badge ${STATUS[a.status][1]}`}>{STATUS[a.status][0]}</span></h1>
          <p>Cadastro feito pelo Portal do Lojista.</p></div>
      </div>
      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <section className="card">
          <div className="card-head"><h2>Dados da loja</h2>
            {manage && a.status === "novo" && <ActionForm action={reviewApplicationAction} inline><input type="hidden" name="id" value={a.id} />
              <Submit className="btn btn-ghost btn-sm" pendingText="…">Marcar em análise</Submit></ActionForm>}</div>
          <dl className="kv">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
          {existing && <p className="alert warn" style={{ marginTop: 12 }}>Esse CNPJ já é cliente: <Link href={`/app/clientes/${existing.id}`}>{existing.name}</Link>. Aprovando, o portal é ligado nesse cadastro.</p>}
          {!open && <p className="muted small" style={{ marginTop: 12 }}>Decidido em {a.decidedAt ? fmt.format(new Date(a.decidedAt)) : "—"}{a.decisionNote ? ` · ${a.decisionNote}` : ""}
            {a.customerId && <> · <Link href={`/app/clientes/${a.customerId}`}>ver cliente</Link></>}</p>}
        </section>
        {manage && (
          <div style={{ display: "grid", gap: 16 }}>
            <section className="card">
              <div className="card-head"><h2>Aprovar</h2></div>
              <ActionForm action={approveApplicationAction}>
                <input type="hidden" name="id" value={a.id} />
                <SelectField name="priceTableId" label="Tabela de preço" defaultValue={(tables.find((x) => x.mode === "faixas") ?? tables[0])?.id}
                  options={tables.map((x) => ({ value: x.id, label: `${x.name}${x.mode === "faixas" ? " (por faixas de pacotinhos)" : " (preço do catálogo)"}` }))} />
                <Field name="minOrderPacks" label="Pedido mínimo (pacotinhos)" type="number" min={0} defaultValue="30" help="30 pacotinhos = 2 caixas de 15." />
                <fieldset className="checks" style={{ border: 0, padding: 0, margin: "4px 0 10px" }}>
                  <legend className="small muted" style={{ marginBottom: 6 }}>Pix fica sempre liberado. Crédito só se você quiser:</legend>
                  <label className="check"><input type="checkbox" name="creditApproved" /> Liberar Faturado (boleto)</label>
                  <label className="check"><input type="checkbox" name="consignApproved" /> Liberar Consignado</label>
                </fieldset>
                <Field name="paymentDays" label="Prazo do boleto (dias)" type="number" min={0} max={180} placeholder="28" help="Só vale se liberar o Faturado." />
                <Field name="note" label="Observação interna" placeholder="Ex.: indicada pelo vendedor João" />
                <div><Submit pendingText="Aprovando…">Aprovar e enviar acesso</Submit></div>
              </ActionForm>
            </section>
            <section className="card">
              <div className="card-head"><h2>Recusar</h2></div>
              <ActionForm action={rejectApplicationAction} confirm="Recusar este cadastro?">
                <input type="hidden" name="id" value={a.id} />
                <Field name="note" label="Motivo (interno)" placeholder="Ex.: fora da região" />
                <Field name="message" label="Mensagem para a loja (opcional)" placeholder="Se deixar em branco, vai uma mensagem educada padrão." />
                <label className="check" style={{ marginBottom: 10 }}><input type="checkbox" name="notify" defaultChecked /> Avisar a loja por e-mail</label>
                <div><Submit className="btn btn-ghost" pendingText="Recusando…">Recusar cadastro</Submit></div>
              </ActionForm>
            </section>
          </div>
        )}
      </div>
    </>
  );
}
