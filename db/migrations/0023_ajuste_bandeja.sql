-- 0023 · Ajustar bandeja já lançada: as linhas de filamento da bandeja são refeitas no ajuste (apaga e grava de novo).
-- O registro do que mudou fica em erp.audit_log ("print_job.adjusted", com o antes → depois).
grant delete on erp.print_job_filaments to erp_app;
