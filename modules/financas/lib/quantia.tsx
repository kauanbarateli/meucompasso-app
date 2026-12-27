/** Um valor na tela. Oculto, são seis pontos, iguais para qualquer valor, e a palavra para o leitor. */
import { type Centavos, formatarReais } from "@app/base/dinheiro";
import { Icone } from "@app/ui";

export function Quantia({ valor, sinal }: { valor: Centavos | null; sinal?: boolean }) {
  if (valor === null) {
    return (
      <>
        <span aria-hidden="true">••••••</span>
        <span className="leitor">oculto</span>
      </>
    );
  }
  return <>{`${sinal && valor > 0 ? "+" : ""}${formatarReais(valor)}`}</>;
}

/** No lugar de uma lista inteira, sem dizer quantas linhas há. */
export function Coberto() {
  return (
    <p className="financas-coberto">
      <Icone nome="eye-off" tamanho={20} />
      Valores ocultos
    </p>
  );
}
