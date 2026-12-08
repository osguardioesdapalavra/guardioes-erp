import { invitePortalUserAction, portalUserStatusAction, saveCustomerPortalAction } from "@/app/actions/portal";
import { ActionForm, Field, Submit } from "@/app/ui/forms";
import { WhatsButton } from "./whats-button";
import type { customers } from "@/server/db/schema";
import { customerPortal } from "@/server/modules/portal/portal";
import type { Actor } from "@/server/modules/access/context";

type C = typeof customers.$inferSelect;
const fmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: "America/Sao_Paulo" });

/**
 * Portal do Lojista no cadastro do cliente. Pix sempre liberado; Faturado e Consignado são crédito:
 * só aparecem liberados para o lojista quando marcados aqui. Desmarcar bloqueia na hora (ex.: inadimplente).
 */
export async function PortalCard({ actor, c, manage, approved }: { actor: Actor; c: C; manage: boolean; approved?: boolean }) {
  const { users } = await customerPortal(actor, c.id);
  return (
    <section className="card" style={{ marginBottom: 16 }} id="portal">
      <div className="card-head"><h2>Portal do Lojista</h2>
        <span className={`badge ${c.portalEnabled ? "ok" : "info"}`}>{c.portalEnabled ? "Ligado" : "Desligado"}</span></div>
      {approved && <p className="alert ok" style={{ marginBottom: 12 }}>Cadastro aprovado. O link para criar a senha foi enviado para {users[0]?.email ?? "o e-mail da loja"}.</p>}
      {manage ? (
        <ActionForm action={saveCustomerPortalAction}>
          <input type="hidden" name="id" value={c.id} />
          <div className="checks" style={{ marginBottom: 10 }}>
            <label className="check"><input type="checkbox" name="portalEnabled" defaultChecked={c.portalEnabled} /> <span>Acesso ao portal<code>{c.portalEnabled ? "a loja entra, vê os preços dela e faz pedidos" : c.email ? `ao salvar, os dados de acesso vão para ${c.email}` : "cadastre o e-mail do cliente para enviar o acesso"}</code></span></label>
            <label className="check"><input type="checkbox" name="creditApproved" defaultChecked={c.creditApproved} /> <span>Faturado (boleto) liberado<code>crédito: desmarque para bloquear (ex.: atraso)</code></span></label>
            <label className="check"><input type="checkbox" name="consignApproved" defaultChecked={c.consignApproved} /> <span>Consignado liberado<code>precisa do preço por pacotinho no cadastro</code></span></label>
            <label className="check"><input type="checkbox" name="portalPdv" defaultChecked={c.portalPdv} /> <span>Pode pedir expositor (PDV)</span></label>
          </div>
          <div className="grid grid-2">
            <Field name="minOrderPacks" label="Pedido mínimo (pacotinhos)" type="number" min={0} defaultValue={String(c.minOrderPacks)} help="Padrão: 30 (2 caixas)." />
            <Field name="creditLimit" label="Limite de crédito (R$)" inputMode="decimal" defaultValue={c.creditLimit ? c.creditLimit.replace(".", ",") : ""}
              help="Anotação para você; o portal não bloqueia por limite." />
          </div>
          <p className="muted small" style={{ margin: "0 0 10px" }}>Pix fica sempre liberado para quem tem acesso.</p>
          <div><Submit>Salvar condições do portal</Submit></div>
        </ActionForm>
      ) : (
        <p className="muted">Faturado: {c.creditApproved ? "liberado" : "não"} · Consignado: {c.consignApproved ? "liberado" : "não"} · mínimo {c.minOrderPacks} pacotinhos</p>
      )}

      <h3 style={{ margin: "18px 0 8px", fontSize: 15 }}>Quem entra no portal</h3>
      {users.length === 0 ? <p className="muted small">Ninguém ainda.</p> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Nome</th><th>E-mail</th><th>Situação</th><th>Último acesso</th>{manage && <th />}</tr></thead>
          <tbody>{users.map((u) => (
            <tr key={u.id}>
              <td>{u.name}</td><td>{u.email}</td>
              <td>{u.status === "bloqueado" ? <span className="badge danger">Bloqueado</span> : u.hasPassword ? <span className="badge ok">Ativo</span> : <span className="badge warn">Falta criar a senha</span>}</td>
              <td>{u.lastLoginAt ? fmt.format(new Date(u.lastLoginAt)) : "—"}</td>
              {manage && <td><div className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
                {u.status === "ativo" && c.portalEnabled && <WhatsButton customerId={c.id} portalUserId={u.id}
                  disabled={(c.whatsapp || c.phone) ? null : "Cadastre o WhatsApp do cliente para enviar por aqui"} />}
                <ActionForm action={portalUserStatusAction} inline>
                  <input type="hidden" name="id" value={c.id} /><input type="hidden" name="userId" value={u.id} />
                  <input type="hidden" name="status" value={u.status === "bloqueado" ? "ativo" : "bloqueado"} />
                  <Submit className="btn btn-ghost btn-sm" pendingText="…">{u.status === "bloqueado" ? "Desbloquear" : "Bloquear"}</Submit>
                </ActionForm>
              </div></td>}
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {manage && c.portalEnabled && (
        <details style={{ marginTop: 10 }}>
          <summary className="btn btn-ghost btn-sm">Dar acesso / reenviar link de senha</summary>
          <ActionForm action={invitePortalUserAction} inline resetOnOk>
            <input type="hidden" name="id" value={c.id} />
            <div className="grid grid-2">
              <Field name="name" label="Nome" required defaultValue={users.length ? "" : c.contactName ?? ""} />
              <Field name="email" label="E-mail" type="email" required defaultValue={users.length ? "" : c.email ?? ""} />
            </div>
            <div><Submit pendingText="Enviando…">Enviar link por e-mail</Submit></div>
          </ActionForm>
        </details>
      )}
    </section>
  );
}
