-- 0022 · Bandeja com início e fim: "Iniciar impressão" (o que se planejou) e "Finalizar" (o que aconteceu: deu certo,
-- parte falhou, falhou tudo, com o motivo). Previsto × real de tempo e filamento para o Dashboard de produção.
-- Enquanto imprime, a bandeja fica com status 'imprimindo' e não mexe no estoque; ao finalizar, vira 'lancado' com os números reais.
-- Volta: drop das colunas novas (o valor 'imprimindo' do enum fica, sem uso).

alter type erp.production_status add value if not exists 'imprimindo';

alter table erp.print_jobs add column started_at timestamptz;
alter table erp.print_jobs add column finished_at timestamptz;
alter table erp.print_jobs add column planned_hours numeric(10,3) check (planned_hours is null or planned_hours > 0);
alter table erp.print_jobs add column planned_grams numeric(14,3) check (planned_grams is null or planned_grams > 0);
alter table erp.print_jobs add column plan jsonb;   -- filamentos previstos [{itemId, grams}]
alter table erp.print_jobs add column outcome text check (outcome is null or outcome in ('ok', 'parcial', 'falha'));
alter table erp.print_jobs add column failure_reason text check (failure_reason is null or length(failure_reason) between 2 and 60);
create index print_jobs_printed_idx on erp.print_jobs(org_id, printed_on);

-- bandeja na máquina ("imprimindo") também é um estado válido sem cancelamento
-- (compara como texto: o valor novo do enum ainda não pode ser usado nesta mesma transação)
alter table erp.print_jobs drop constraint print_jobs_check3;
alter table erp.print_jobs add constraint print_jobs_status_canceled
  check (status = 'lancado' or canceled_at is not null or status::text = 'imprimindo');
