const STEPS = [
  {
    title: 'Conecte pelo Facebook',
    text: 'Você entra com o login do Facebook, numa janela da própria Meta, e escolhe a conta do WhatsApp Business e o número. A Vendra nunca vê nem guarda sua senha.',
  },
  {
    title: 'Suba seus contatos',
    text: 'Planilha CSV, XLSX ou TXT, com prévia antes de importar. Você informa de onde vieram os contatos, e quem pediu para sair nunca mais recebe.',
  },
  {
    title: 'Dispare com modelo aprovado',
    text: 'Escolha um modelo aprovado pela Meta, a lista e o número. A Vendra envia dentro do seu limite de 24 horas e pausa sozinha se a qualidade cair.',
  },
];

export function HowItWorks() {
  return (
    <section id="como-funciona" className="section" aria-labelledby="how-title">
      <div className="wrap">
        <h2 id="how-title" className="display h2 narrow">
          Do cadastro ao primeiro disparo em três passos.
        </h2>
        <ol className="steps">
          {STEPS.map((s, i) => (
            <li key={s.title} className="step">
              <span className="step-n tabular" aria-hidden="true">
                {i + 1}
              </span>
              <h3 className="h3">{s.title}</h3>
              <p>{s.text}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
