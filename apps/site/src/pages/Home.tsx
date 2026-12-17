import { Faq } from '../sections/Faq';
import { Features } from '../sections/Features';
import { FinalCta, Footer } from '../sections/Footer';
import { Header } from '../sections/Header';
import { Hero } from '../sections/Hero';
import { HowItWorks } from '../sections/HowItWorks';
import { Official } from '../sections/Official';
import { Pain } from '../sections/Pain';
import { Pricing } from '../sections/Pricing';
import { Recovery } from '../sections/Recovery';

export function Home() {
  return (
    <>
      <a href="#conteudo" className="skip-link">
        Pular para o conteúdo
      </a>
      <Header />
      <main id="conteudo">
        <Hero />
        <Pain />
        <HowItWorks />
        <Features />
        <Official />
        <Recovery />
        <Pricing />
        <Faq />
        <FinalCta />
      </main>
      <Footer />
    </>
  );
}
