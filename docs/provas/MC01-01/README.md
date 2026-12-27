# MC01-01 · capturas e percurso

Gravados do roteiro de navegador em 1440×900, só com dados sintéticos: na casca do Next com banco local, menos as três janelas com data fixa (`janela-amanha`, `janela-sem-data` e `janela-foco-prazo`), que vêm da casca em memória.

| Arquivo | O que mostra |
|---|---|
| `entrada-{claro,grafite}.png` | a tela de entrada, que não tem quadro e espera aprovação |
| `painel-vazio-*.png` | o bloco "Tarefas de hoje" sem itens |
| `janela-*.png` | "Nova tarefa", com o prazo escolhido na linha de contexto |
| `janela-amanha-*.png`, `janela-sem-data-*.png` | os outros prazos, com o relógio em 16 de março de 2027, a data do quadro |
| `janela-foco-prazo-*.png` | o foco no prazo, pelo teclado |
| `confirmacao-*.png` | "Tarefa salva" |
| `painel-com-tarefas-*.png` | a atrasada antes da de hoje |
| `painel-com-concluida-*.png` | depois de concluir e recarregar |
| `percurso.webm` | o percurso inteiro |

Gravar de novo, da raiz, depois de `roteiro:compilar`:

```sh
PROVAS="$PWD/docs/provas/MC01-01" pnpm --filter @app/web roteiro -g "percurso|data do quadro"
```

## Decisões

**Houve uma migração, embora o ticket previsse nenhuma.** O ticket pede concluir e reabrir, e a tarefa que o FN-02 entregou não tinha situação. A migração `202612252141_situacao_da_tarefa` acrescenta `status` e `completed_at`, com a restrição de que os dois andam juntos. É aditiva, e as tarefas que já existiam ficam em aberto. Aceita na revisão do código.

**Recarregar a página com uma resposta perdida** não é deste ticket. A operação pendente vive na memória da janela e se perde com a página. O critério é do MC03-01.
