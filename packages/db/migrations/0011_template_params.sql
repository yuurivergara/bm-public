-- F1 (f1-07): parâmetros do disparo além das variáveis do corpo — link da mídia do cabeçalho,
-- fim do link dos botões com variável e código do botão de copiar (docs/10 §12.1).
alter table campaigns
  add column template_params jsonb not null default '{}';
