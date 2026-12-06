-- 0030 · Quem recebe o resumo do fechamento dos Embaixadores, além de quem fechou (sócios). Volta: drop column.
alter table erp.partner_settings add column report_emails text[] not null default '{}'
  check (cardinality(report_emails) <= 10);
