-- 0031 · Endereço em partes no ponto de consignado e no Embaixador (CEP, rua, número, complemento, bairro), para o CEP preencher o resto
-- e para a remessa sair com endereço de etiqueta. "address" (texto livre antigo) fica como estava. Volta: drop das colunas.
alter table erp.consignment_points add column cep text check (cep is null or cep ~ '^[0-9]{8}$');
alter table erp.consignment_points add column street text check (street is null or length(street) <= 200);
alter table erp.consignment_points add column number text check (number is null or length(number) <= 20);
alter table erp.consignment_points add column complement text check (complement is null or length(complement) <= 100);
alter table erp.consignment_points add column district text check (district is null or length(district) <= 100);

-- Endereço do Embaixador (para enviar a Arca). Só no ERP: o site guarda apenas a cidade. Prefixo addr_ porque "number"
-- já é o número do Embaixador.
alter table erp.partners add column addr_uf char(2) check (addr_uf is null or addr_uf ~ '^[A-Z]{2}$');
alter table erp.partners add column addr_cep text check (addr_cep is null or addr_cep ~ '^[0-9]{8}$');
alter table erp.partners add column addr_street text check (addr_street is null or length(addr_street) <= 200);
alter table erp.partners add column addr_number text check (addr_number is null or length(addr_number) <= 20);
alter table erp.partners add column addr_complement text check (addr_complement is null or length(addr_complement) <= 100);
alter table erp.partners add column addr_district text check (addr_district is null or length(addr_district) <= 100);
