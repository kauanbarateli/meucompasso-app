# Pesquisa de fornecedores

Consulta em 26/12/2026. Fontes oficiais são mutáveis; reconferir modelo, preços e termos antes de qualquer rodada. Estes dados não demonstram qualidade. A documentação da API é orientação operacional; só os termos e acordos aplicáveis definem obrigações contratuais. Não foi encontrado, nos termos gerais consultados, prazo contratual específico por modelo; obter confirmação escrita antes de usar conteúdo real.

| API e modelo | Entrada / saída por milhão, US$ | Contexto / saída máxima | Fonte |
|---|---:|---|---|
| Anthropic `claude-haiku-5-5` | 0,10 / 0,50 até 100 mil tokens de entrada; acima, 0,50 / 2,50 | 1 milhão / 128 mil | [modelo](https://platform.claude.com/docs/en/models/haiku-5-5/overview), [preços](https://platform.claude.com/docs/en/about-claude/pricing) |
| Anthropic `claude-sonnet-5-6` | 2 / 10 | 1 milhão / 128 mil | [modelo](https://platform.claude.com/docs/en/models/sonnet-5-6/overview), [preços](https://platform.claude.com/docs/en/about-claude/pricing) |
| OpenAI `gpt-6-luna` | 0,10 / 0,50 | 1.050.000 / 128 mil | [modelo](https://developers.openai.com/api/docs/models/gpt-6-luna), [preços](https://developers.openai.com/api/docs/pricing) |
| OpenAI `gpt-6.1-terra` | 1 / 5 | 1.050.000 / 128 mil | [modelo](https://developers.openai.com/api/docs/models/gpt-6.1-terra), [preços](https://developers.openai.com/api/docs/pricing) |

Preços padrão globais, sem cache, ferramentas, lote, impostos ou processamento regional; para OpenAI, tarifa curta até 272 mil tokens. A página do Haiku avisa que tokenizadores diferentes podem contar o mesmo texto de forma diferente. Limites de taxa dependem da conta; valores aplicáveis à conta futura não foram encontrados. Serviços e identificadores podem mudar.

## Esforço, saída, cache e contagem

Consulta em 26/12/2026.

- Esforço `medium`, o padrão dos quatro, dito no pedido: [Anthropic](https://platform.claude.com/docs/en/build-with-claude/effort); [Luna](https://developers.openai.com/api/docs/models/gpt-6-luna) e [Terra](https://developers.openai.com/api/docs/models/gpt-6.1-terra).
- Raciocínio conta no limite de saída nos dois. A OpenAI recomenda reservar ao menos 25.000 tokens para raciocínio e resposta ao começar ([guia](https://developers.openai.com/api/docs/guides/reasoning)).
- Cache: o da OpenAI é automático e a escrita custa 1,25 vez a entrada; com `prompt_cache_options.mode` em `explicit` e nenhum marcador, não há leitura nem escrita ([guia](https://developers.openai.com/api/docs/guides/prompt-caching)).
- Contagem média: 1 milhão de tokens são cerca de 555 mil palavras ou 2,5 milhões de caracteres nos modelos atuais da Anthropic ([modelos](https://platform.claude.com/docs/en/models/overview)).

## Retenção, treino e região

- Anthropic, treino: os [termos comerciais](https://www.anthropic.com/legal/commercial-terms) dizem que a Anthropic não pode treinar modelos com conteúdo do cliente dos serviços.
- Anthropic, retenção: as duas fontes oficiais não dizem a mesma coisa. A [documentação da API](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention) afirma que o conteúdo das conversas não é guardado por padrão, salvo nos modelos listados como cobertos (os dois avaliados não estão na lista). A [política comercial](https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data), atualizada em 01/07/2026, diz que entradas e saídas são apagadas em até 30 dias; quando o controle de abuso marca o conteúdo, ele pode ficar até 2 anos, e as notas de classificação até 7 anos. **Até haver contrato, vale o prazo maior: 30 dias, e 2 anos para o marcado.** A saída estruturada guarda só o esquema, por até 24 horas.
- OpenAI: [acordo de serviços](https://openai.com/policies/services-agreement/) aplica-se a APIs e serviços empresariais; conferir seu texto e qualquer acordo específico. A [documentação de dados](https://developers.openai.com/api/docs/guides/your-data) informa que dados da API não são usados para treino por padrão e que registros de monitoramento de abuso ficam por até 30 dias. Ela também diz que conteúdo marcado pode ser retido para revisão, sem publicar o prazo: não se pode presumir que seja menor que o da Anthropic. Responses com armazenamento ativado ou padrão pode reter estado por pelo menos 30 dias; `store: false` não elimina os registros de abuso. Retenção zero depende de aprovação e elegibilidade. Prazo contratual específico aplicável à futura conta: não encontrado. A [documentação regional](https://developers.openai.com/api/docs/guides/your-data) remete a elegibilidade e configuração; a tabela de preços descreve acréscimo regional de 10% para modelos elegíveis. Região efetiva da conta futura: não encontrada.
- Região: a Anthropic oferece só `"us"` ou `"global"` para processar, e `"us"` para guardar ([residência](https://platform.claude.com/docs/en/manage-claude/data-residency)); `"us"` custa 10% a mais. A OpenAI lista dez regiões (Estados Unidos, Europa, Austrália, Canadá, Japão, Índia, Singapura, Coreia do Sul, Reino Unido e Emirados Árabes), **sem Brasil nem América do Sul** ([residência](https://developers.openai.com/api/docs/guides/data-residency)); o Terra só aceita residência nos Estados Unidos e na Europa. Consulta em 26/12/2026. A rodada pede `"global"` à Anthropic.
- Contas de consumo de chat não são a API empresarial: seus termos, retenção e opções de treinamento podem diferir. Não aplicar automaticamente as condições da API ao aplicativo de consumo; conferir [termos de consumo da OpenAI](https://openai.com/policies/terms-of-use/) e [termos comerciais da Anthropic](https://www.anthropic.com/legal/commercial-terms). A conta específica e qualquer aditivo prevalecente precisam ser conferidos.

A pesquisa de [PR-06](../PR-06/pesquisa.md) recomenda não enviar dados Google à IA até confirmação do fluxo concreto. Esta prova usa somente conteúdo sintético e não resolve essa condição.
