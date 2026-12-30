/** O botão que conecta a chave nova: o clique é a escolha de todos os espaços. */
export const CONECTAR_E_TRAZER_DO_CLICKUP = "Conectar e trazer minhas tarefas";

/** Onde a pessoa acha a chave dela no ClickUp, e o que ela abre. */
export function AjudaDaChaveDoClickUp() {
  return (
    <>
      <p>No ClickUp: foto do perfil, Settings, Apps, API Token, Generate.</p>
      <p>
        <a href="https://app.clickup.com/settings/apps" target="_blank" rel="noopener noreferrer">
          Abrir a página da chave no ClickUp
        </a>
      </p>
      <p>
        A chave dá acesso a tudo o que você vê no ClickUp. Aqui só entram as tarefas atribuídas a
        você.
      </p>
    </>
  );
}
