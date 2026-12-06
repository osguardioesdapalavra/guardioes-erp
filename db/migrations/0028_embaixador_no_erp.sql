-- 0028 · O ERP passa a cuidar do cadastro dos Embaixadores (envia ao site pela API do admin).
-- Token do Painel do Embaixador guardado CIFRADO (AES-256-GCM, mesma chave das integrações) para o ERP montar o link
-- /embaixador/#TOKEN nas mensagens. Nunca vai para a tela sem a permissão de gerenciar vendas. Volta: drop column.
alter table erp.partners add column panel_token text check (panel_token is null or panel_token like 'v1.%');
