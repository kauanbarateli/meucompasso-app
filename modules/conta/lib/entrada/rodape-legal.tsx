/** Privacidade e termos, no pé da entrada e do cadastro: o mesmo lugar nas duas telas. */
export function RodapeLegal({ emOutraAba = false }: { emOutraAba?: boolean }) {
  const aba = emOutraAba ? { target: "_blank", rel: "noopener" } : {};
  return (
    <footer className="entrada-rodape">
      <nav aria-label="Informações">
        <a href="/privacidade" {...aba}>
          Privacidade
        </a>
        <a href="/termos" {...aba}>
          Termos
        </a>
      </nav>
    </footer>
  );
}
