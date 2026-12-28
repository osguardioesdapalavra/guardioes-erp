-- 0049 · Mão de obra na formação de preço (pedido do Daniel em 28/12).
--
-- A hora de mão de obra deixa de ser um número solto: sai do salário do funcionário + encargos
-- (13º, férias + 1/3, FGTS, INSS patronal, provisão da multa do FGTS) ÷ horas trabalhadas no mês.
-- E o tempo por pacote passa a ter as duas etapas: limpeza da figura (tirar suporte) e embalagem.
alter table erp.production_params
  add column labor_salary      numeric(14,2) check (labor_salary is null or labor_salary >= 0),       -- salário bruto do mês (vazio = informar a hora direto)
  add column labor_charges_pct numeric(6,2) not null default 36.4 check (labor_charges_pct between 0 and 300),  -- encargos e provisões sobre o salário
  add column labor_hours_month numeric(6,1) not null default 176 check (labor_hours_month > 0),     -- horas trabalhadas por mês (média, já sem as férias)
  add column clean_minutes     numeric(6,2) not null default 2 check (clean_minutes >= 0),          -- limpeza por figura (tirar suporte, acabamento)
  add column pack_minutes      numeric(6,2) not null default 1 check (pack_minutes >= 0);           -- embalagem por pacote
