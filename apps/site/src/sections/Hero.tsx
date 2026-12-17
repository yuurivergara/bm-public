import { LINKS } from '../content';
import { RampScene } from './RampScene';

export function Hero() {
  return (
    <section className="hero" aria-labelledby="hero-title">
      <div className="wrap hero-grid">
        <div className="hero-copy">
          <h1 id="hero-title" className="display hero-title">
            Dispare no WhatsApp sem medo de perder o número.
          </h1>
          <p className="lead">
            A Vendra envia suas campanhas pela API oficial da Meta. Você começa com 250 pessoas por
            dia, e o limite sobe sozinho a cada nível enquanto suas mensagens forem bem recebidas.
            Sem chip, sem WhatsApp Web, sem gambiarra.
          </p>
          <div className="hero-actions">
            <a href={LINKS.signup} className="btn btn-primary btn-lg">
              Criar minha conta
            </a>
            <a href="#como-funciona" className="btn btn-ghost btn-lg">
              Ver como funciona
            </a>
          </div>
          <p className="fineprint">
            Para infoprodutores e lojas virtuais com CNPJ. Sua empresa passa por uma análise rápida
            antes do primeiro disparo.
          </p>
        </div>
        <RampScene />
      </div>
    </section>
  );
}
