import { Wordmark } from '@bm/ui';
import { LINKS } from '../content';

export function Header() {
  return (
    <header className="site-header">
      <div className="wrap site-header-row">
        <a href="/" className="brand-link" aria-label="Vendra, página inicial">
          <Wordmark size={30} />
        </a>
        <nav aria-label="Principal" className="site-nav">
          <a href="/#como-funciona" className="nav-link hide-sm">
            Como funciona
          </a>
          <a href="/#planos" className="nav-link hide-sm">
            Planos
          </a>
          <a href={LINKS.login} className="nav-link">
            Entrar
          </a>
          <a href={LINKS.signup} className="btn btn-primary btn-sm">
            Criar conta
          </a>
        </nav>
      </div>
    </header>
  );
}
