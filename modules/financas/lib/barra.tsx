/** A barra de uso. Passando do limite, enche inteira, marca o limite e hachura o que passou. */
import type { Centavos } from "@app/base/dinheiro";

/** Só desenho: o texto ao lado diz os mesmos números. */
export function Barra({
  usado,
  limite,
  semExcesso,
}: {
  usado: Centavos;
  limite: Centavos;
  /** Meta passada do alvo não é excesso: a barra só enche. */
  semExcesso?: boolean;
}) {
  const passou = usado > limite && !semExcesso;
  const parte = passou ? (limite * 100) / usado : Math.min(100, (usado * 100) / limite);
  return (
    <span
      className={passou ? "orcamento-barra orcamento-barra--acima" : "orcamento-barra"}
      aria-hidden="true"
    >
      <span className="orcamento-feito" style={{ "--orcamento-parte": parte }} />
      {passou && <span className="orcamento-passado" />}
    </span>
  );
}
