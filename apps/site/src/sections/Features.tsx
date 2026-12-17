const NOW = [
  [
    'Disparo por campanha',
    'Um modelo, uma lista, um número. Acompanhe enviadas, entregues, lidas e falhas em tempo real.',
  ],
  [
    'Limite sob controle',
    'A Vendra conhece o seu limite oficial de 24 horas e nunca passa dele. Se a Meta restringir, o disparo pausa.',
  ],
  [
    'Importação grande',
    'Listas de até 1 milhão de linhas, com telefones conferidos e duplicados removidos.',
  ],
  [
    'Opt-out automático',
    'Quem toca em "não quero receber" sai de todas as listas na hora, para sempre.',
  ],
  [
    'Modelos de mensagem',
    'Crie modelos com mídia e botões, envie para aprovação e acompanhe o status sem sair do painel.',
  ],
  ['Vários números', 'Conecte quantos números o seu plano permitir e organize tudo em projetos.'],
] as const;

const SOON = [
  ['Ondas e agendamento', 'Dividir o disparo em ondas e marcar o horário de cada uma.'],
  ['Relatórios', 'Resultado por disparo e por modelo, com exportação.'],
  ['Caixa de entrada', 'Responder quem respondeu, com a equipe toda no mesmo lugar.'],
  ['Automações e CRM', 'Fluxos por etiqueta e etapa do funil.'],
  ['Recuperação de vendas', 'Carrinho abandonado, PIX e boleto não pagos.'],
  ['Assistente com IA', 'Ajuda para escrever modelos e responder clientes.'],
] as const;

export function Features() {
  return (
    <section className="section" aria-labelledby="features-title">
      <div className="wrap">
        <h2 id="features-title" className="display h2 narrow">
          O que já está no painel, e o que vem a seguir.
        </h2>
        <div className="features">
          <div>
            <h3 className="list-title">Disponível hoje</h3>
            <dl className="feature-list">
              {NOW.map(([t, d]) => (
                <div key={t} className="feature">
                  <dt>{t}</dt>
                  <dd>{d}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div>
            <h3 className="list-title list-title-soon">Em breve</h3>
            <dl className="feature-list feature-list-soon">
              {SOON.map(([t, d]) => (
                <div key={t} className="feature">
                  <dt>{t}</dt>
                  <dd>{d}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </div>
    </section>
  );
}
