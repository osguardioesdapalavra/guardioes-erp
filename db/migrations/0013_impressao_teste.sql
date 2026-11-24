-- 0013 · Impressão de teste/protótipo (pedido do Daniel em 18/11: "6 plaquinhas deram errado, hoje mandei uma de teste").
--
-- Regra: toda bandeja que gastou filamento é lançada. A de TESTE tira o filamento do estoque e registra o custo
-- como desenvolvimento, sem encarecer o produto e sem pôr peças no estoque de venda. A peça testada não precisa
-- existir no catálogo: basta dizer o que foi testado (test_label).
-- Volta: apagar as bandejas de teste, dropar as colunas novas, restaurar not null em item_id e o check antigo.

alter table erp.print_jobs add column purpose text not null default 'producao' check (purpose in ('producao', 'teste'));
alter table erp.print_jobs add column test_label text check (test_label is null or length(test_label) between 2 and 160);
alter table erp.print_jobs alter column item_id drop not null;
alter table erp.print_jobs add constraint print_jobs_purpose_item check
  ((purpose = 'producao' and item_id is not null and test_label is null) or (purpose = 'teste' and test_label is not null));
alter table erp.print_jobs drop constraint print_jobs_check2;
alter table erp.print_jobs add constraint print_jobs_unit_cost check
  ((purpose = 'teste' and unit_cost is null) or (purpose = 'producao' and (good = 0) = (unit_cost is null)));
comment on column erp.print_jobs.purpose is 'producao: peças boas entram no estoque com o custo; teste: só consome filamento (custo de desenvolvimento)';

