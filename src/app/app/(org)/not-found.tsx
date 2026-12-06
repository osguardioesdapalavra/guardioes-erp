import Link from "next/link";

/** Registro que não existe (ou é de outra organização): a mesma resposta nos dois casos. */
export default function NotFound() {
  return (
    <div className="empty" style={{ marginTop: 40 }}>
      <h1>Não encontrado</h1>
      <p>Esse registro não existe ou não pertence a esta organização.</p>
      <Link className="btn btn-primary" href="/app">Voltar ao painel</Link>
    </div>
  );
}
