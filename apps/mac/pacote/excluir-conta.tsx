import { Bloco } from "@app/ui";

/** A exclusão pede a senha, que o app não recebe: a entrada dele é pelo navegador. */
export function ExcluirContaNoMac() {
  return (
    <Bloco titulo="Excluir minha conta" icone="lista">
      <p>A exclusão é feita no navegador, porque pede a sua senha.</p>
    </Bloco>
  );
}
