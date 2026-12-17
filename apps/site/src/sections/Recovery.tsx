import { LINKS } from '../content';

export function Recovery() {
  return (
    <section className="section recovery" aria-labelledby="recovery-title">
      <div className="wrap split">
        <div>
          <p className="soon-tag">Em breve</p>
          <h2 id="recovery-title" className="display h2">
            Venda que parou no checkout ainda é venda.
          </h2>
        </div>
        <div className="prose">
          <p>
            Para quem vende curso, mentoria ou produto físico: a Vendra vai receber os avisos da sua
            plataforma de vendas e mandar a mensagem certa para quem abandonou o carrinho ou gerou
            um PIX e não pagou, com o link para concluir a compra.
          </p>
          <p>
            Tudo pela API oficial, com modelos aprovados e respeitando quem pediu para não receber.
            Crie sua conta agora para usar o disparo, e a recuperação chega no mesmo painel.
          </p>
          <a href={LINKS.signup} className="btn btn-ghost">
            Criar minha conta
          </a>
        </div>
      </div>
    </section>
  );
}
