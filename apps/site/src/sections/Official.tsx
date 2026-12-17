const ROWS = [
  ['Como conecta', 'Login do Facebook, numa janela da Meta', 'QR code do WhatsApp Web ou chip'],
  ['Regras do WhatsApp', 'Dentro dos termos da Meta', 'Contra os termos de uso'],
  ['Limite de envio', 'Oficial: sobe de nível com o uso', '"Aquecimento" sem garantia nenhuma'],
  [
    'Risco ao número',
    'Restrição só com qualidade baixa, com aviso',
    'Banimento a qualquer momento',
  ],
  ['Mensagem', 'Modelos aprovados, com mídia e botões', 'Texto solto imitando conversa'],
  [
    'Custo da Meta',
    'Por mensagem de modelo, pela tabela oficial',
    'Nenhum, mas o número é descartável',
  ],
] as const;

export function Official() {
  return (
    <section className="section" aria-labelledby="official-title">
      <div className="wrap">
        <h2 id="official-title" className="display h2 narrow">
          API oficial ou ferramenta não oficial?
        </h2>
        <div className="table-scroll">
          <table className="compare">
            <thead>
              <tr>
                <td />
                <th scope="col" className="compare-us">
                  Vendra (API oficial)
                </th>
                <th scope="col">Não oficial</th>
              </tr>
            </thead>
            <tbody>
              {ROWS.map(([k, us, them]) => (
                <tr key={k}>
                  <th scope="row">{k}</th>
                  <td className="compare-us" data-label="Vendra (API oficial)">
                    {us}
                  </td>
                  <td data-label="Não oficial">{them}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
