import Link from "next/link";

export function NoAccess() {
  return (
    <div className="empty" style={{ marginTop: 20 }}>
      <h3>Seu papel não dá acesso a esta área</h3>
      <p>Se precisar, peça a um Administrador para ajustar seu papel em Equipe e papéis.</p>
      <Link className="btn btn-ghost" href="/app">Voltar ao painel</Link>
    </div>
  );
}

