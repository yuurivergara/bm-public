import { expect, test } from '@playwright/test';
import { createCustomer, db, expectNoHorizontalOverflow, seedDispatch, shot } from '../src/helpers';

test.describe('disparo completo (F1)', () => {
  test('assistente: dois números, A/B, agendamento, ondas e custo', async ({ page }, info) => {
    const c = await createCustomer(page, 'Loja do Natal');
    const seed = await seedDispatch(c.tenantId, 40);
    await page.goto('/app/disparos/novo');

    // números: os dois, com máximo no segundo
    await expect(page.getByText('Por quais números de WhatsApp enviar?')).toBeVisible();
    for (const p of seed.phones) await page.getByLabel(p.display).check();
    await page.getByLabel('Máximo de mensagens por este número').last().fill('25');
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'disparo-numeros');
    await page.getByRole('button', { name: 'Continuar' }).click();

    await page.getByLabel(seed.listName).check();
    await page.getByRole('button', { name: 'Continuar' }).click();

    // modelo A e teste A/B
    await page.getByRole('radio', { name: /^oferta_natal\s/ }).check();
    await page.getByLabel('Comparar com outro modelo (teste A/B)').check();
    await page
      .getByLabel('Modelo B', { exact: true })
      .selectOption({ label: 'oferta_natal_curta (pt_BR)' });
    await expect(page.getByText('Divisão: 50% modelo A, 50% modelo B')).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'disparo-modelo-ab');
    await page.getByRole('button', { name: 'Continuar' }).click();

    // variáveis: {{1}} = nome do contato por padrão
    await expect(page.getByText('Preencha as partes variáveis')).toBeVisible();
    await page.getByRole('button', { name: 'Continuar' }).click();

    // ritmo: agendado para amanhã às 9h, em ondas, só das 9h às 20h
    await page.getByRole('radio', { name: /^Agendar/ }).check();
    const t = new Date(Date.now() + 24 * 3600_000);
    const day = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
    await page.getByLabel('Data e hora de início').fill(`${day}T09:00`);
    await page.getByLabel('Enviar em ondas').check();
    await page.getByLabel('Mensagens por onda').fill('10');
    await page.getByLabel('Intervalo entre ondas (minutos)').fill('15');
    await page.getByLabel('Enviar só em um horário do dia').check();
    await page.getByLabel('Das', { exact: true }).selectOption('9');
    await page.getByLabel('Até', { exact: true }).selectOption('20');
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'disparo-ritmo');
    await page.getByRole('button', { name: 'Continuar' }).click();

    // revisão: 40 contatos × R$ 0,085 = R$ 3,40; saldo R$ 50,00
    await expect(page.getByText('Revise antes de disparar')).toBeVisible();
    await expect(page.getByText('R$ 3,40 (R$ 0,085 por mensagem)')).toBeVisible();
    await expect(page.getByText('R$ 50,00')).toBeVisible();
    await expect(
      page.getByText(/ondas de 10 a cada 15 minutos, só entre 09:00 e 20:00/),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Enviar um teste' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'disparo-revisao');

    await page.getByRole('button', { name: /^Agendar para/ }).click();
    await expect(page).toHaveURL(/\/app\/disparos\/[0-9a-f-]{36}$/);
    await expect(page.getByText('Disparo agendado')).toBeVisible();
    await expect(page.getByText('Ondas de 10 a cada 15 min, entre 09:00 e 20:00')).toBeVisible();
    await expect(
      page.getByText('A: oferta_natal (50%) · B: oferta_natal_curta (50%)'),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'disparo-agendado');
  });

  test('modelo com imagem, link com variável e cupom', async ({ page }, info) => {
    const c = await createCustomer(page, 'Loja do Cupom');
    const seed = await seedDispatch(c.tenantId, 10);
    await page.goto('/app/disparos/novo');
    await page.getByLabel(seed.phones[0]?.display as string).check();
    await page.getByRole('button', { name: 'Continuar' }).click();
    await page.getByLabel(seed.listName).check();
    await page.getByRole('button', { name: 'Continuar' }).click();
    await page.getByRole('radio', { name: /^cupom_natal\s/ }).check();
    await page.getByRole('button', { name: 'Continuar' }).click();

    // sem preencher: mostra o que falta
    await page.getByRole('button', { name: 'Continuar' }).click();
    await expect(page.getByText('Informe o link da imagem.')).toBeVisible();
    await expect(page.getByText('Escolha o que vai no fim do link.')).toBeVisible();
    await expect(page.getByText('Informe o código do cupom.')).toBeVisible();

    await page
      .getByLabel('Link da imagem do cabeçalho')
      .fill('https://cdn.loja.exemplo.com/natal.jpg');
    await page.getByLabel('Fim do link do botão Ver produto', { exact: true }).fill('tenis-azul');
    await page.getByLabel('Código do cupom').fill('NATAL20');
    await expect(page.getByText('Imagem do cabeçalho').first()).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'disparo-modelo-rico');
    await page.getByRole('button', { name: 'Continuar' }).click();
    await page.getByRole('button', { name: 'Continuar' }).click();

    await page.getByRole('button', { name: /^Disparar agora para/ }).click();
    await expect(page).toHaveURL(/\/app\/disparos\/[0-9a-f-]{36}$/);
    const id = page.url().split('/').pop() as string;
    const [row] = await db()`select template_params from campaigns where id = ${id}`;
    expect(row?.template_params).toEqual({
      headerMediaLink: 'https://cdn.loja.exemplo.com/natal.jpg',
      buttonUrl: { '1': { source: 'fixed', value: 'tenis-azul' } },
      couponCode: 'NATAL20',
    });
  });

  test('relatório: funil, A/B, por número, falhas e recomendações', async ({ page }, info) => {
    const c = await createCustomer(page, 'Loja do Relatório');
    const seed = await seedDispatch(c.tenantId, 60);
    const base = `/api/v1/tenants/${c.tenantId}`;
    const created = await page.request.post(`${base}/campaigns`, {
      data: {
        name: 'Natal: clientes de dezembro',
        listId: seed.listId,
        templateId: seed.templates.a,
        templateBId: seed.templates.b,
        abSplit: 50,
        phoneNumbers: seed.phones.map((p) => ({ phoneNumberId: p.id })),
        variables: { '1': { source: 'name' } },
      },
    });
    expect(created.status(), await created.text()).toBe(201);
    const id = (await created.json()).id as string;
    const started = await page.request.post(`${base}/campaigns/${id}/start`, { data: {} });
    expect(started.status(), await started.text()).toBe(200);

    // simula o resultado do envio (o motor e a Meta ficam fora do e2e)
    const s = db();
    await s`
      with r as (select id, row_number() over (order by id) as n from campaign_recipients where campaign_id = ${id})
      update campaign_recipients cr set
        status = case when r.n <= 4 then 'failed' when r.n <= 30 then 'read' when r.n <= 52 then 'delivered' else 'sent' end,
        wamid = 'wamid.e2e.' || cr.id,
        sent_at = case when r.n <= 4 then null else now() - interval '2 hours' end,
        failed_at = case when r.n <= 4 then now() - interval '2 hours' end,
        error_code = case when r.n <= 2 then 131026 when r.n <= 4 then 131049 end,
        error_message = case when r.n <= 2 then 'Mensagem não entregue: número sem WhatsApp'
                             when r.n <= 4 then 'Não entregue para manter a boa experiência do usuário' end,
        delivered_at = case when r.n between 5 and 52 then now() - interval '2 hours' end,
        read_at = case when r.n between 5 and 30 then now() - interval '1 hour' end,
        replied_at = case when r.n between 5 and 14 then now() - interval '30 minutes' end
      from r where r.id = cr.id`;
    const finished = await page.request.post(`${base}/campaigns/${id}/finish`, { data: {} });
    expect(finished.status(), await finished.text()).toBe(200);

    await page.goto(`/app/disparos/${id}`);
    await expect(page.getByRole('heading', { name: 'Resultado' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Funil do disparo' })).toContainText('Responderam');
    await expect(page.getByRole('heading', { name: 'Teste A/B' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Por número' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Por que falharam' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'O que fazer agora' })).toBeVisible();
    // finalizar acerta a carteira: 56 aceitas × R$ 0,085
    await expect(page.getByText('R$ 4,76')).toBeVisible();
    await expect(page.getByText(/responderam\. Responda rápido/)).toBeVisible();
    const csv = page.getByRole('link', { name: 'Baixar planilha (CSV)' });
    await expect(csv).toBeVisible();
    const res = await page.request.get((await csv.getAttribute('href')) as string);
    expect(res.status()).toBe(200);
    expect((await res.text()).split('\n').filter(Boolean)).toHaveLength(61);
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'disparo-relatorio');
  });

  test('números: saúde, etiquetas e rampa de limite', async ({ page }, info) => {
    const c = await createCustomer(page, 'Loja dos Números');
    const seed = await seedDispatch(c.tenantId, 5);
    await db()`update phone_numbers set quality_rating = 'YELLOW' where id = ${seed.phones[1]?.id as string}`;
    await page.goto('/app/numero');
    await expect(page.getByRole('heading', { name: '2 números' })).toBeVisible();
    await expect(page.getByText('Qualidade em atenção')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Limite de envio' })).toBeVisible();
    await expect(page.getByText('Caminho para 2 mil por dia')).toBeVisible();
    await expect(page.getByText(/Verificar a empresa na Meta/)).toBeVisible();

    await page.getByLabel(`Nova etiqueta para ${seed.phones[0]?.display}`).fill('Lançamento');
    await page.getByRole('button', { name: 'Adicionar' }).first().click();
    await expect(page.getByRole('button', { name: 'Remover etiqueta Lançamento' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'numeros-saude');
  });

  test('compra de número pelo cliente: preço, cobrança e retomada', async ({ page }, info) => {
    const c = await createCustomer(page, 'Loja do Número');
    await seedDispatch(c.tenantId, 3);
    const s = db();
    await s`update plans p set number_price_millis = 39900, limits = '{"numbers": 4}'
      from subscriptions sub where sub.plan_id = p.id and sub.tenant_id = ${c.tenantId}`;
    const [prov] = await s`insert into number_providers (name, api_kind)
      values (${`E2E ${Math.random().toString(36).slice(2, 8)}`}, 'manual') returning id`;
    const e164 = `+55119${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    await s`insert into number_inventory (provider_id, phone_e164, monthly_cost_brl) values (${prov?.id}, ${e164}, 20)`;

    await page.goto('/app/numero');
    await expect(page.getByRole('heading', { name: 'Comprar um número' })).toBeVisible();
    await expect(page.getByText(/Mensalidade de R\$ 39,90 por número/)).toBeVisible();
    await page.getByLabel('Nome que aparece no WhatsApp').fill('Loja do Número');
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'numero-comprar');

    // o servidor de teste não fala com a Meta: o número fica reservado e pago, falta entrar na conta
    await page.getByRole('button', { name: 'Comprar número por R$ 39,90/mês' }).click();
    await expect(page.getByRole('alert').first()).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Números comprados' })).toBeVisible();
    await expect(page.getByText('3 de 4 do plano em uso')).toBeVisible();
    await expect(page.getByText('Entrando na conta')).toBeVisible();
    await expect(page.getByText('O número ainda não entrou na conta do WhatsApp')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Tentar de novo' })).toBeVisible();
    await expect(page.getByText(/Não há nova cobrança/)).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'numero-comprado-retomar');
    const debits = await s`select amount_millis::int as v from wallet_ledger
      where tenant_id = ${c.tenantId} and kind = 'debit'`;
    expect(debits.map((d) => d.v)).toEqual([-39900]);
  });

  test('conexão reserva: cadastro e aviso quando ela assume', async ({ page }, info) => {
    const c = await createCustomer(page, 'Loja da Reserva');
    await seedDispatch(c.tenantId, 3);
    await page.goto('/app/whatsapp');
    await expect(page.getByText('Conexão reserva')).toBeVisible();
    await expect(page.getByText(/Sem reserva\. Se o token principal cair/)).toBeVisible();
    await page.getByRole('button', { name: 'Cadastrar reserva' }).click();
    await expect(page.getByLabel('Token reserva')).toBeVisible();
    await expect(
      page.getByText(/Não serve para usar contas ou números de outra empresa/),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'conexao-reserva-form');

    // a principal caiu e a reserva assumiu (o motor troca as duas de lugar)
    const s = db();
    const [w] =
      await s`select id, connection_id from whatsapp_accounts where tenant_id = ${c.tenantId}`;
    await s`update meta_connections set status = 'broken' where id = ${w?.connection_id}`;
    const [nc] =
      await s`insert into meta_connections (tenant_id, kind, method, access_token_enc, key_id, token_last4)
      values (${c.tenantId}, 'system_user', 'manual', ${Buffer.from('x')}, 'local', 'r3s3') returning id`;
    await s`update whatsapp_accounts set connection_id = ${nc?.id}, standby_connection_id = ${w?.connection_id} where id = ${w?.id}`;
    await page.reload();
    await expect(page.getByText('A conexão reserva assumiu os envios')).toBeVisible();
    await expect(page.getByText('O token deste cliente parou de funcionar')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Trocar reserva' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'conexao-reserva-assumiu');
  });
});
