import { Bloco } from "@app/ui";

/** A cópia local não é o arquivo completo preparado pelo serviço. */
export function BaixarDadosNoMac() {
  return (
    <Bloco titulo="Baixar meus dados" icone="lista">
      <p>A exportação da cópia local contém somente as tarefas disponíveis neste Mac.</p>
      <p>Para baixar todos os seus dados, abra Ajustes no navegador e escolha Baixar meus dados.</p>
    </Bloco>
  );
}
