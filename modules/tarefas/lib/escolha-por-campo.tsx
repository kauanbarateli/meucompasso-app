/**
 * Um campo que mudou em dois lugares: o que se mostra dele e, quando é preciso, qual fica. A mesma
 * peça serve à folha aberta em duas abas e à fila do Mac.
 */
import type { ReactNode } from "react";

export function EscolhaPorCampo<Lado extends string>({
  legenda,
  nome,
  formulario,
  escolha,
  opcoes,
  aoEscolher,
  children,
}: {
  legenda: string;
  nome: string;
  formulario?: string | undefined;
  escolha: Lado | undefined;
  /** Sem opções, o campo só informa o que mudou. */
  opcoes?: readonly { valor: Lado; rotulo: ReactNode }[] | undefined;
  aoEscolher: (lado: Lado) => void;
  children?: ReactNode;
}) {
  return (
    <fieldset>
      <legend>{legenda}</legend>
      {children}
      {opcoes?.map(({ valor, rotulo }) => (
        <label key={valor}>
          <input
            type="radio"
            form={formulario}
            name={nome}
            checked={escolha === valor}
            onChange={() => aoEscolher(valor)}
          />{" "}
          {rotulo}
        </label>
      ))}
    </fieldset>
  );
}
