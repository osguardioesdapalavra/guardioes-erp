/**
 * Resposta na hora: ao clicar num menu ou link, esta casca aparece no mesmo instante (o menu continua na tela)
 * e os dados entram assim que o servidor responde. Sem ela o clique parecia "não ter ido".
 */
export default function Loading() {
  return (
    <div className="skeleton" aria-busy="true" aria-live="polite">
      <span className="sr-only">Carregando…</span>
      <div className="sk sk-title" />
      <div className="sk sk-line" style={{ width: "46%" }} />
      <div className="sk-grid">
        {[0, 1, 2, 3].map((i) => <div key={i} className="sk sk-tile" />)}
      </div>
      <div className="sk sk-card" />
      <div className="sk sk-card short" />
    </div>
  );
}
