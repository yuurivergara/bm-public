import { Wordmark } from '@bm/ui';
import { CONTACT_EMAIL, LINKS } from '../content';

export function FinalCta() {
  return (
    <section className="final-cta" aria-labelledby="final-title">
      <div className="wrap final-cta-inner">
        <h2 id="final-title" className="display final-title">
          Seu próximo disparo pode sair pela porta da frente.
        </h2>
        <a href={LINKS.signup} className="btn btn-primary btn-lg">
          Criar minha conta
        </a>
      </div>
    </section>
  );
}

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="wrap footer-row">
        <Wordmark size={24} />
        <nav aria-label="Rodapé" className="footer-nav">
          <a href={LINKS.terms}>Termos de uso</a>
          <a href={LINKS.privacy}>Privacidade</a>
          <a href={`mailto:${CONTACT_EMAIL}`}>Contato</a>
          <a href={LINKS.login}>Entrar</a>
        </nav>
      </div>
      <div className="wrap">
        <p className="fineprint">
          WhatsApp e Meta são marcas da Meta Platforms, Inc. A Vendra usa a API oficial do WhatsApp
          Business e não tem vínculo de representação com a Meta.
        </p>
      </div>
    </footer>
  );
}
