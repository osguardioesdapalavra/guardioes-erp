-- 0027 · Embaixadores da Palavra (antes "influenciadores"). Só a interface muda de nome; tabelas e chaves seguem "partners".
-- Do site (05/12): número sequencial do Embaixador e gênero ("o" Embaixador / "a" Embaixadora) para flexionar os textos.
-- Arca do Embaixador (kit enviado): situação, envio, rastreio, custo e observação; o custo vira despesa de marketing
-- do mês do envio (fin_entries.partner_ark_id, uma por Embaixador). Volta: drop das colunas e do índice.

alter table erp.partners add column number integer check (number is null or number between 1 and 9999);
alter table erp.partners add column gender text not null default 'o' check (gender in ('o', 'a'));
alter table erp.partners add column ark_status text not null default 'preparando'
  check (ark_status in ('preparando', 'enviada', 'entregue', 'nao_se_aplica'));
alter table erp.partners add column ark_sent_on date;
alter table erp.partners add column ark_tracking text check (ark_tracking is null or length(ark_tracking) <= 60);
alter table erp.partners add column ark_cost numeric(10, 2) check (ark_cost is null or ark_cost >= 0);
alter table erp.partners add column ark_notes text check (ark_notes is null or length(ark_notes) <= 300);

alter table erp.fin_entries add column partner_ark_id uuid;
create unique index fin_entries_partner_ark_uq on erp.fin_entries(org_id, partner_ark_id) where partner_ark_id is not null and status <> 'cancelado';

-- categorias do financeiro com o nome novo (nenhum lançamento em produção ainda; mantém histórico coerente se houver)
update erp.fin_entries set category = 'Comissões de Embaixadores' where category = 'Comissões de influenciadores';
update erp.fin_entries set category = 'Marketing · Embaixadores' where category = 'Marketing · influenciadores';
