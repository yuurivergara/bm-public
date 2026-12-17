import type { ReactNode } from 'react';
import { CONTACT_EMAIL } from '../content';
import { Footer } from '../sections/Footer';
import { Header } from '../sections/Header';

/** ⚠️ Rascunho em linguagem simples: precisa de revisão jurídica e dos dados da empresa (razão social, CNPJ). */
export const LEGAL_UPDATED = '17 de dezembro de 2026';

function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <Header />
      <main id="conteudo" className="legal wrap">
        <h1 className="display h2">{title}</h1>
        <p className="muted">Atualizado em {LEGAL_UPDATED}.</p>
        <div className="prose legal-body">{children}</div>
      </main>
      <Footer />
    </>
  );
}

export function Terms() {
  return (
    <LegalPage title="Termos de uso">
      <h2>O serviço</h2>
      <p>
        A Vendra é uma plataforma para enviar mensagens de WhatsApp pela API oficial da Meta
        (WhatsApp Business Platform). Você conecta a conta do WhatsApp Business da sua empresa,
        importa contatos e envia campanhas com modelos aprovados pela Meta.
      </p>
      <h2>Sua conta</h2>
      <p>
        A conta é de uma empresa com CNPJ ativo. Você é responsável pelas pessoas que convida e por
        manter o acesso protegido (senha e verificação em duas etapas). Antes do primeiro disparo, a
        Vendra analisa os dados da empresa e pode recusar o cadastro.
      </p>
      <h2>Contatos e consentimento</h2>
      <p>
        Você só pode enviar mensagens a pessoas que aceitaram receber contato da sua empresa pelo
        WhatsApp, e precisa informar a origem desse consentimento ao importar. Pedidos de saída são
        respeitados de forma permanente. É proibido comprar listas, usar contatos de terceiros ou de
        outra empresa.
      </p>
      <h2>Uso proibido</h2>
      <p>
        Não é permitido usar a Vendra para burlar regras da Meta (rodízio de números, aquecimento
        artificial, variação de texto para escapar de filtros), para conteúdo ilegal, enganoso ou
        proibido pelas Políticas Comerciais e de Mensagens do WhatsApp. A conta pode ser suspensa
        nesses casos.
      </p>
      <h2>Cobrança</h2>
      <p>
        O plano é mensal e o envio de mensagens desconta do saldo da carteira, pelos valores do seu
        plano. As tarifas da Meta são cobradas pela Meta, direto na sua conta do WhatsApp Business.
      </p>
      <h2>Limites e disponibilidade</h2>
      <p>
        Os limites de envio, a aprovação de modelos e a qualidade do número são definidos pela Meta.
        A Vendra respeita esses limites e não garante volume, entrega ou leitura.
      </p>
      <h2>Contato</h2>
      <p>
        Dúvidas sobre estes termos: <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
      </p>
    </LegalPage>
  );
}

export function Privacy() {
  return (
    <LegalPage title="Política de privacidade">
      <h2>Quem trata os dados</h2>
      <p>
        Para os dados da sua conta (nome, e-mail, dados da empresa, registros de acesso), a Vendra é
        a controladora. Para os contatos que você importa e as mensagens que você envia, a sua
        empresa é a controladora e a Vendra atua como operadora, tratando esses dados só para
        prestar o serviço, conforme a LGPD (Lei 13.709/2018).
      </p>
      <h2>Que dados usamos</h2>
      <p>
        Dados de cadastro e da empresa; registros de acesso e de auditoria; contatos (telefone, nome
        e campos que você importar); status das mensagens recebidos da Meta; respostas e pedidos de
        saída.
      </p>
      <h2>Conexão com a Meta</h2>
      <p>
        Ao conectar pelo Facebook, a Vendra recebe uma autorização (token) para gerenciar e enviar
        mensagens pela conta do WhatsApp Business que você escolheu. Não recebemos sua senha. O
        token fica cifrado e você pode revogá-lo a qualquer momento nas configurações da sua empresa
        na Meta.
      </p>
      <h2>Segurança</h2>
      <p>
        Os dados de cada empresa ficam isolados no banco, os segredos são cifrados, o acesso exige
        verificação em duas etapas e as ações administrativas ficam registradas.
      </p>
      <h2>Por quanto tempo</h2>
      <p>
        Mantemos os dados enquanto a conta estiver ativa. Ao encerrar, você pode pedir a exclusão
        dos contatos e mensagens; registros exigidos por lei ou necessários para prevenir abuso
        (como a lista de quem pediu para sair) podem ser mantidos de forma reduzida.
      </p>
      <h2>Seus direitos</h2>
      <p>
        Você pode pedir acesso, correção, portabilidade ou exclusão dos seus dados. Se você recebeu
        uma mensagem de uma empresa que usa a Vendra, fale primeiro com ela, que é a responsável
        pelos seus dados; também atendemos em{' '}
        <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
      </p>
    </LegalPage>
  );
}
