import { CONTACT_EMAIL } from '../content';

const QA = [
  [
    'Preciso ter CNPJ?',
    'Sim. A Meta exige uma empresa por trás de cada conta do WhatsApp Business, e a Vendra confere o CNPJ, o site e a origem dos seus contatos antes do primeiro disparo.',
  ],
  [
    'Posso usar o número que já tenho?',
    'Pode. O número é registrado na API oficial durante a conexão; se hoje ele está no aplicativo comum do WhatsApp, precisa ser migrado. Se preferir, dá para contratar um número novo com a gente, cobrado à parte.',
  ],
  [
    'Por que o limite começa em 250 pessoas por dia?',
    'É a regra da Meta para toda conta nova. Verificando a empresa (ou enviando bem para 2 mil pessoas em 30 dias), a Meta libera 2 mil; depois sobe um nível (10 mil, 100 mil, ilimitado) sempre que você usar metade do limite em 7 dias com mensagens bem avaliadas.',
  ],
  [
    'A Vendra faz "aquecimento" de número?',
    'Não. Aquecimento artificial, rodízio de números e variação de texto para enganar o filtro vão contra as regras da Meta e colocam a sua conta em risco. O caminho que funciona é o oficial: lista com consentimento e modelos que as pessoas querem receber.',
  ],
  [
    'Vocês pedem a senha do meu Facebook?',
    'Nunca. A conexão é feita numa janela da própria Meta; a Vendra recebe só uma autorização para enviar mensagens pela sua conta, que você pode revogar quando quiser.',
  ],
  [
    'O que acontece com quem pede para sair?',
    'O contato vai para uma lista de bloqueio permanente da sua empresa e não recebe mais nenhum disparo, mesmo que apareça de novo numa planilha.',
  ],
] as const;

export function Faq() {
  return (
    <section className="section" aria-labelledby="faq-title">
      <div className="wrap split">
        <div>
          <h2 id="faq-title" className="display h2">
            Perguntas frequentes
          </h2>
          <p className="muted faq-contact">
            Outra dúvida? Escreva para <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
          </p>
        </div>
        <div className="faq">
          {QA.map(([q, a]) => (
            <details key={q} className="faq-item">
              <summary>{q}</summary>
              <p>{a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
