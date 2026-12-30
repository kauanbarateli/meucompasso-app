import "./assinatura.css";

const pastaLocal =
  typeof window !== "undefined" && window.location.protocol === "file:"
    ? new URL(".", window.location.href).href
    : null;

/** Arquivos relativos pertencem à raiz da casca, não à rota aberta. */
export function enderecoDaAssinatura(endereco: string, baseLocal = pastaLocal) {
  if (/^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(endereco)) return endereco;
  if (baseLocal) return new URL(endereco, baseLocal).href;
  return `/${endereco.replace(/^\.\//, "")}`;
}

/** A marca é configurada em produto.json; sem arquivo, o nome continua acessível. */
export function Assinatura({
  nome,
  endereco,
  compact = false,
}: {
  nome: string;
  endereco: string | null;
  compact?: boolean;
}) {
  if (!endereco) return <strong className="menu-marca">{nome}</strong>;
  return (
    <span className="menu-marca">
      {/* biome-ignore lint/performance/noImgElement: a mesma imagem simples serve ao navegador e ao pacote do Mac. */}
      <img
        className="menu-assinatura"
        src={enderecoDaAssinatura(endereco)}
        alt={nome}
        width={compact ? 32 : 150}
        height={compact ? 32 : 35}
      />
    </span>
  );
}
