# Ensaio de carga

A ferramenta prepara uma base descartável no Postgres local, abre o serviço web já compilado e usa somente cadastro, entrada, comandos e consultas HTTP reais. Ao terminar, o serviço é encerrado e `com-base.ts` apaga a base sintética. Não use uma base ou serviço existente. A origem precisa ser HTTP local e a base precisa ter o nome descartável criado por `com-base.ts`; redirecionamentos HTTP são recusados. O servidor não inicia se houver arquivos `.env` na pasta do aplicativo, pois o Next os leria. Nenhum fornecedor externo é chamado: o envio de e-mail está desligado.

Antes, instale as dependências e compile o serviço em ambiente de prova autorizado. No GitHub, depois da compilação, rode uma prova de quatro contas, subida de 2 s e carga de 3 s, com limite de 50 s para o processo do ensaio:

```sh
node --test infra/carga/medidas.test.ts && node infra/banco/com-base.ts node infra/carga/ensaio.ts --prova
```

Na fase final, execute a versão curta, 25 contas, subida de 30 s e carga estável de 60 s:

```sh
node infra/banco/com-base.ts node infra/carga/ensaio.ts
```

A versão completa substitui essas durações por cinco e 15 minutos: acrescente `--completa`. Os tempos acima são da fase de carga; cadastro, preparação da base, releituras e limpeza são adicionais. Na prova, o limite não inclui a criação e a remoção da base executadas pelo comando externo.

## Perfil completo (MC30-02)

`pnpm carga:completa` junta Agenda, busca, Finanças e o volume extenso, e repete a carga com o Google e o ClickUp simulados mudos. É para a máquina do GitHub: compila o serviço com `USO_LOCAL=1`, porque só essa compilação leva os simuladores. `provedor-mudo.ts` entra no serviço por `node --import` e envolve o cadastro dos simulados, sem mudar o produto. Papéis, volume e limites estão em `docs/provas/MC29-03/carga.md`. Os relatórios saem em `relatorio-completo.txt` e `.json`.

## Perfil parcial (MC29-03)

As contas são novas e metade começa com 20 tarefas, metade com uma. A distribuição é 10 no Painel, oito em tarefas, cinco em notas e hábitos e duas simulando a cópia e a fila do Mac. A prova usa um de cada papel. Os dois clientes Mac descartam uma resposta aplicada e reenviam o mesmo envelope; ao fim as listas e os detalhes confirmam cada criação e procuram duplicatas por título e identificador. Todos os textos escritos levam uma marca aleatória própria, e toda resposta da aplicação é inspecionada para detectar marcas de outras contas. A reabertura simultânea faz 25 pedidos ao Painel; o teste não executa o app nativo.

Os arquivos ignorados `relatorio-carga.txt` e `relatorio-carga.json` ficam neste diretório. Os percentis medem o tempo até o HTML do Painel conter o título do bloco de tarefas e uma tarefa sintética: **não medem pintura no navegador** e, sozinhos, não demonstram a meta de dois segundos na tela. Nas versões de 25 pessoas, p95 acima de dois segundos reprova o ensaio; a prova reduzida não faz essa comparação. A amostragem de conexões ocorre a cada segundo e pode não capturar o pico real. O tamanho local do banco é comparado à cota de armazenamento do OP-08 somente como referência; não é consumo do fornecedor. As outras cotas aparecem como não medidas, nunca como zero. A versão é a informada pela rota de saúde do serviço compilado. Não há resultados de carga medidos aqui.

`medidas.test.ts` testa percentis pelo posto mais próximo, detecção de marcas e a representação de valores não medidos. A prova usa o mesmo roteiro do ensaio, com menos contas e duração menor; precisa de Docker e do serviço compilado. Se qualquer resposta, recibo, leitura, reenvio ou limite falhar, o processo devolve erro e o relatório registra a falha sem conteúdo pessoal.
