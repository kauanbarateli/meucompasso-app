/** Liberada em 31/12/2026. Publicada, não muda: vira a versão seguinte. */
import type { VersaoDeTexto } from "./versao.ts";

export default {
  documento: "privacidade",
  numero: 3,
  data: "2026-12-31",
  pedeNovoAceite: true,
  rascunho: false,
  titulo: "Política de privacidade",
  secoes: [
    {
      titulo: "Em poucas palavras",
      paragrafos: [
        "O {produto} guarda o que você escreve para mostrar de volta a você.",
        "Não há anúncios nem ferramentas de publicidade que acompanham o seu uso. Contamos quantas contas usam o serviço sem guardar o conteúdo das ações. Não vendemos os seus dados.",
        "O que você escreve e os arquivos que você envia não são cifrados de ponta a ponta: quem opera o serviço tem como ler o que está no banco de dados e no lugar dos arquivos.",
        "O nome de quem responde pelos seus dados e o contato estão no começo desta página.",
      ],
    },
    {
      titulo: "O que ainda não está ligado",
      paragrafos: [
        "Por enquanto o serviço não envia e-mail, não se conecta ao Google, não usa inteligência artificial e não abre o Cofre.",
        "O Cofre ainda não passou por uma revisão de segurança feita por gente de fora.",
        "Quando uma dessas partes for ligada, este texto muda antes, e o que ela guardar vai dito aqui.",
      ],
    },
    {
      titulo: "O que guardamos sobre você",
      dados: [
        {
          nome: "Seu nome e e-mail",
          paraQue: "Criar o seu acesso e mostrar de quem é a conta.",
          prazo:
            "Enquanto a conta existir. Um cadastro que não chega a virar conta é apagado em até 3 dias.",
        },
        {
          nome: "Seu perfil e atalhos pessoais",
          paraQue: "Mostrar seu nome e os atalhos que você escolheu.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "Sua foto de perfil, a foto do topo do Painel, as capas dos seus projetos e as fotos de capa dos seus livros.",
          paraQue: "mostrar a imagem onde você a colocou.",
          prazo:
            "cada imagem fica até você a trocar ou remover, ou até a conta ser excluída. No Painel, escolher uma gravura ou “sem imagem” guarda a sua foto. A capa de um projeto excluído sai depois dos 30 dias em que dá para desfazer, e a foto de capa de um livro excluído, depois de 30 dias. A remoção do arquivo não é na hora.",
        },
        {
          nome: "Sua senha",
          paraQue:
            "Conferir a senha quando você entra. Guardamos só um código, do qual não se volta à senha.",
          prazo:
            "Enquanto a conta existir. Um cadastro que não chega a virar conta é apagado em até 3 dias.",
        },
        {
          nome: "Suas tarefas",
          paraQue:
            "Mostrar e organizar o que você anotou: título, descrição, dia e hora do prazo, situação e quando foram concluídas.",
          prazo:
            "Enquanto a conta existir. Você pode restaurar uma tarefa até o 30º dia após a exclusão. A limpeza diária apaga a tarefa em até 33 dias após a exclusão.",
        },
        {
          nome: "Seus hábitos",
          paraQue:
            "Mostrar a sua rotina: nome, ícone, meta da semana e os dias escolhidos para ela, dias marcados e períodos pausados ou arquivados. Se você montar o personagem de Hábitos, guardamos também o cabelo, os óculos, a cor da pele do desenho e a camiseta, só para desenhá-lo, e se ele e os postais aparecem.",
          prazo: "Enquanto a conta existir. Um dia desmarcado é apagado na hora.",
        },
        {
          nome: "Suas capturas",
          paraQue:
            "Guardar as ideias que você anota e lembrar no que cada uma virou: tarefa, nota ou livro.",
          prazo:
            "Enquanto a conta existir. Você pode restaurar uma captura até o 30º dia após a exclusão. A limpeza diária apaga a captura em até 33 dias após a exclusão.",
        },
        {
          nome: "Suas notas e cadernos",
          paraQue:
            "Guardar e organizar o que você escreve: título, texto, caderno e se a nota foi arquivada.",
          prazo:
            "Enquanto a conta existir. Você pode restaurar uma nota até o 30º dia após a exclusão. A limpeza diária apaga a nota em até 33 dias após a exclusão.",
        },
        {
          nome: "Seus avisos",
          paraQue:
            "Avisar na hora que você pediu: quanto tempo antes, a que horas, quando tocou, se você viu e que tipos e canais você ligou ou desligou.",
          prazo:
            "Os avisos saem na limpeza diária, em até 93 dias depois da hora deles. O que você pediu e o que desligou ficam enquanto a conta existir.",
        },
        {
          nome: "Suas contas a pagar",
          paraQue:
            "Mostrar o que falta pagar e avisar na hora que você escolheu: nome, valor, vencimento, hora do aviso e os pagamentos que você registrou. Nenhum dinheiro é movido.",
          prazo:
            "Enquanto a conta existir. Você pode restaurar uma conta a pagar até o 30º dia após a exclusão. A limpeza diária apaga a conta a pagar em até 33 dias após a exclusão.",
        },
        {
          nome: "Suas contas bancárias e lançamentos",
          paraQue:
            "Calcular o saldo, o resultado do mês e os gastos por período com o que você registra: nome e tipo das contas, saldo inicial, valores, dias, descrições, categorias e se os valores estão ocultos. Para conferir um extrato, guardamos as linhas confirmadas e o formato escolhido, não o arquivo. Nenhum banco é consultado.",
          prazo:
            "Enquanto a conta existir. Um lançamento excluído pode ser desfeito até o 30º dia, e a limpeza diária o apaga em até 33 dias após a exclusão.",
        },
        {
          nome: "Seus orçamentos e metas",
          paraQue:
            "Mostrar quanto do mês você já usou e quanto já separou: os limites por categoria, o nome, o valor e o prazo das metas e os aportes que você registrou. Nenhum dinheiro é movido.",
          prazo:
            "Enquanto a conta existir. Uma meta ou um aporte excluído pode ser restaurado até o 30º dia, e a limpeza diária o apaga em até 33 dias após a exclusão.",
        },
        {
          nome: "Seus eventos e reservas na Agenda",
          paraQue: "Mostrar os compromissos da semana e permitir desfazer uma exclusão.",
          prazo:
            "Enquanto a conta existir. Você pode restaurar um compromisso da Agenda até o 30º dia após a exclusão. A limpeza diária apaga o compromisso em até 33 dias após a exclusão.",
        },
        {
          nome: "Seus livros, filmes, séries e o histórico da Biblioteca",
          paraQue:
            "Retomar a obra e acompanhar a página, o episódio, o minuto e o ritmo de leitura, mostrar a capa que você escolheu e contar o tempo da leitura em andamento.",
          prazo:
            "Enquanto a conta existir. Obras e registros que você exclui saem na limpeza diária em até 93 dias.",
        },
        {
          nome: "Seu fuso horário, os fusos que você recusou usar, a criação da conta e as datas do pedido de exclusão",
          paraQue: "Saber que dia é hoje e controlar a espera da exclusão.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "Os textos que você aceitou, e quando",
          paraQue: "Provar o que foi aceito e pedir de novo quando o texto mudar.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "Chave para seus rascunhos no navegador",
          paraQue:
            "Permitir que você retome o que escreveu no navegador que autorizou. O texto fica cifrado no navegador; o serviço guarda só o resumo de um número aleatório desse navegador.",
          prazo:
            "A escolha e a chave vencem após trinta dias sem uso. A linha sai com a conta ou na limpeza em até 3 dias após vencer.",
        },
        {
          nome: "Que você entrou",
          paraQue: "Manter você conectado. Não guardamos o endereço de rede nem o navegador.",
          prazo:
            "A sessão vale por 30 dias sem uso. O registro vencido sai na limpeza diária em até 3 dias depois de vencer.",
        },
      ],
    },
    {
      titulo: "Se outro aplicativo for ligado à sua conta",
      paragrafos: [
        "Isto só existe se você ligar um aplicativo.",
        "Se for um agente, como o Claude Code ou o Codex, o que ele ler sai daqui e vai para o serviço dele, que passa a tratar esses dados pelas regras dele.",
      ],
      dados: [
        {
          nome: "Quais aplicativos você ligou e o que autorizou",
          paraQue: "Valer só o que você aceitou, conferido a cada pedido.",
          prazo:
            "Enquanto a conta existir. O que você aceitou sai antes, se a ligação for desfeita.",
        },
        {
          nome: "Códigos temporários de acesso",
          paraQue: "Deixar o aplicativo entrar, confirmar cada pedido e perceber uso indevido.",
          prazo: "Saem na limpeza diária, até 3 dias depois de vencer ou de não serem mais usados.",
        },
      ],
    },
    {
      titulo: "Contas que você conectar em outros serviços",
      paragrafos: [
        "A conexão guarda qual conta você autorizou e as permissões que recebeu. Os códigos usados para autorizar e manter o acesso ficam cifrados.",
        "Quando você desconecta, o aplicativo corta o acesso e tenta obter a confirmação do outro serviço. Os códigos de acesso ficam guardados enquanto essa confirmação estiver pendente.",
        "Por enquanto, o único serviço que dá para conectar é o ClickUp.",
      ],
    },
    {
      titulo: "Ações em outros serviços",
      paragrafos: [
        "Com o ClickUp conectado, o serviço fala com o ClickUp de verdade, usando a chave pessoal que você colou. Uma ação em outro serviço só é enviada quando você a confirma.",
        "Se houver uma ação em outro serviço para você confirmar, guardamos o que mudaria e onde, com o texto, até ela terminar. Proposta sem resposta é cancelada, e o texto sai em até 33 dias. Se o resultado ficar em dúvida, o texto fica até você resolver. Depois fica o histórico, sem o texto, por até 93 dias.",
      ],
    },
    {
      titulo: "O que o serviço anota para funcionar",
      paragrafos: [
        "O serviço também registra o que aconteceu em cada pedido: tipo, duração, resultado e números de identificação. Esse registro não leva o que você escreveu, nem o seu nome ou e-mail.",
        "A Vercel, que hospeda o serviço, também registra os pedidos. No plano gratuito, quem opera vê esses registros por 1 hora; por quanto tempo a Vercel os guarda para ela, ela não diz.",
        "O uso normal é guardado em totais por operação e dia, sem referência da conta ou código individual do pedido. Também guardamos contagens diárias de consultas e comandos por uma referência trocada da conta para planejar as cotas, sem o conteúdo ou código do pedido.",
      ],
      dados: [
        {
          nome: "Comprovantes e marcas de mudança",
          paraQue:
            "Não gravar a mesma coisa duas vezes e manter as telas em dia. Quando duas mudanças se chocam, o comprovante pode levar um texto seu.",
          prazo: "Até 93 dias.",
        },
        {
          nome: "Números internos e tarefas do próprio serviço, sem o que você escreveu",
          paraQue:
            "Contar as mudanças, não confundir um registro com outro e fazer depois o que não precisa de você esperando.",
          prazo:
            "Números e contagem: enquanto a conta existir. Tarefas concluídas: até 33 dias. Com falha: até 93 dias.",
        },
      ],
    },
    {
      titulo: "Cookie",
      paragrafos: [
        "Usamos cookie para manter você conectado. Outro guarda apenas tema, transparência e movimento neste navegador, por até um ano, inclusive após sair, para aplicar a aparência ao abrir. Ele não identifica sua conta. Não há cookie de propaganda.",
        "O navegador também guarda a visão da Agenda que você escolheu (dia, semana ou mês), para abrir do mesmo jeito. Fica só neste navegador, até você limpar os dados dele.",
      ],
    },
    {
      titulo: "No aplicativo para Mac",
      paragrafos: [
        "Se você usar o {produto} no Mac, ele guarda no próprio Mac uma cópia cifrada das suas tarefas, hábitos, cadernos, notas, projetos e vínculos, cursos, planos e sessões de estudo, perfis do Painel e compromissos e reservas da Agenda, para você ler sem internet. Essa cópia guarda também a sua escolha do menu, qual imagem você escolheu para o topo do Painel e, se você colocar ali uma foto sua, o enquadramento e uma miniatura dela (mesmo enquanto outra imagem estiver em uso), além das escolhas do personagem de Hábitos. A chave fica no Chaveiro do Mac.",
        "Também ficam ali, cifradas, as mudanças feitas sem internet que ainda não foram enviadas, inclusive o texto das capturas e das notas.",
        "A cópia não entra no backup do Mac. Ela é apagada quando você sai da conta pelo aplicativo ou quando o serviço confirma que a conta foi excluída. Se outra conta entrar sem você sair, a cópia da anterior continua no Mac, separada.",
        "Com os alertas ligados, o app guarda ali, cifrada, a relação dos seus próximos avisos, e o macOS guarda a hora de cada um e o texto: “Você tem um aviso”, ou o título, se você escolher mostrar. Os alertas agendados saem quando você sai da conta, quando outra conta entra ou quando você os desliga.",
      ],
    },
    {
      titulo: "Quem recebe os seus dados",
      paragrafos: [
        "Estes são os fornecedores que guardam ou processam os dados, e os que estão previstos para as partes ainda não ligadas:",
      ],
      itens: [
        "Vercel: hospedagem do site e do serviço. País do processamento: Brasil (São Paulo) para as funções do serviço. O restante da rede da Vercel fica em vários países, e ela informa que as instalações principais de processamento ficam nos Estados Unidos. Recebe: Tudo o que passa entre o seu navegador e o serviço, inclusive o endereço de rede, que ela também usa para limitar tentativas de senha, e o navegador, e os registros de funcionamento.",
        "Neon: banco de dados. País do processamento: Brasil (São Paulo), a região escolhida para o banco. A Neon não diz de quais países a equipe dela pode acessar. Recebe: o que o serviço guarda, listado acima, menos o conteúdo dos arquivos enviados.",
        "Neon: armazenamento de arquivos. Guardar e entregar as fotos, as capas e os arquivos que você envia. País do processamento: Estados Unidos (Virgínia do Norte). A Neon não diz de quais países a equipe dela pode acessar. Recebe: o conteúdo dos arquivos, guardado num endereço interno sem nome nem sentido, e os dados da conexão de quem envia ou baixa, inclusive o endereço de rede e o navegador.",
        "Open Library (Internet Archive, organização sem fins lucrativos dos Estados Unidos): procurar e mostrar capas de livros. País do processamento: ela não informa nas páginas que consultamos. Recebe: o título, o autor ou o ISBN do livro procurado e o número da capa a mostrar, enviados pelo nosso servidor, com o nome do serviço e o e-mail de contato de quem o opera, sem o seu nome, e-mail, conta ou endereço de rede.",
        "Google: autorizar o acesso, consultar calendários e eventos, criar, alterar ou excluir eventos quando você pedir e entregar os arquivos que você escolher. País do processamento: o Google informa que mantém servidores no mundo todo, e não diz em quais países ficam os dados. Recebe: Os dados da autorização e os códigos de acesso usados para consultar calendários, eventos e os arquivos do Drive que você escolheu, inclusive para baixar os que você mandar copiar, e para renovar ou encerrar o acesso. Também recebe os dados que você confirmar para criar, alterar ou excluir eventos, como título, horário, local e descrição, e sua escolha sobre avisar os convidados. Previsto; ainda não está em uso.",
        "ClickUp: autorizar e ler tarefas e, quando você confirmar, criar ou alterar tarefas, comentar e delegar. País do processamento: o ClickUp informa que pode guardar e processar nos Estados Unidos e em outros países, sem dizer quais guardam os seus dados. Recebe: Os dados da autorização e os códigos de acesso usados para ler os espaços, as listas e as tarefas, renovar ou encerrar o acesso. Também recebe os dados que você confirmar para criar ou alterar tarefas, publicar comentários ou mudar responsáveis, como descrição, prazo, campos escolhidos e texto do comentário.",
      ],
    },
    {
      titulo: "Cópias de segurança",
      paragrafos: [
        "Ainda não fazemos cópia de segurança do serviço. Se o banco de dados ou o lugar dos arquivos se perderem, o que você escreveu e enviou pode se perder junto: guarde em outro lugar o que não pode perder.",
        "A Neon, que guarda o banco e os arquivos, mantém um histórico curto das mudanças (6 horas no plano gratuito) que permite voltar a um momento anterior. Ela informa ainda que conserva por 30 dias versões anteriores dos arquivos dela, para a recuperação dela própria, que não podemos usar. O que você apagou pode continuar nesses lugares por esse tempo. Ela não diz, nas páginas que consultamos, se esses prazos valem do mesmo modo para os arquivos que você envia.",
      ],
    },
    {
      titulo: "Ver, corrigir, baixar ou apagar",
      paragrafos: [
        "Você vê, corrige e apaga o que escreveu nas próprias telas.",
        "Baixar todos os seus dados e excluir a conta pela tela ainda não funcionam. Para isso, ou para tirar uma dúvida, escreva do e-mail da sua conta para o contato desta página: fazemos à mão.",
      ],
    },
    {
      titulo: "Quando este texto muda",
      paragrafos: [
        "Cada mudança vira uma versão nova, com número e data. As versões antigas continuam abertas, cada uma no seu endereço.",
        "Quando a mudança precisar do seu aceite, o aplicativo pede antes de você continuar.",
      ],
    },
    {
      titulo: "Lista completa",
      paragrafos: [
        "Tudo o que guardamos sobre você, registro por registro.",
        "A lista vale para o serviço inteiro. O que depende de e-mail, Google, inteligência artificial ou Cofre só é guardado quando essa parte estiver ligada, e por enquanto não está.",
      ],
      dados: [
        {
          nome: "Itens do Cofre cifrados e metadados de versão e exclusão.",
          paraQue: "Guardar itens protegidos e reconhecer alterações concorrentes.",
          prazo: "Enquanto a conta existir; após excluir um item, até 33 dias.",
        },
        {
          nome: "Contadores técnicos de tentativas de acesso privado.",
          paraQue: "Limitar tentativas repetidas sem guardar provas ou conteúdo.",
          prazo:
            "Após pelo menos dois dias sem uso, na limpeza periódica, ou na exclusão da conta.",
        },
        {
          nome: "Épocas técnicas de acesso privado.",
          paraQue: "Impedir que uma autorização antiga volte a valer.",
          prazo:
            "Após pelo menos dois dias sem uso, na limpeza periódica, ou na exclusão da conta.",
        },
        {
          nome: "Resumos técnicos de passes de acesso privado, sem o passe em claro.",
          paraQue: "Limitar o acesso à sessão e ao recurso autorizados.",
          prazo: "Até a limpeza depois do vencimento ou a exclusão da conta.",
        },
        {
          nome: "Um resumo do número aleatório do navegador, a escolha e a chave para os rascunhos autorizados; o texto fica no navegador.",
          paraQue: "Permitir que você retome o rascunho no navegador autorizado.",
          prazo:
            "A escolha e a chave vencem após trinta dias sem uso; a linha sai com a conta ou na limpeza em até 3 dias após vencer.",
        },
        {
          nome: "A escolha de envio por calendário, situação e versão.",
          paraQue: "Aplicar somente a escolha expressa da pessoa.",
          prazo: "Até o calendário ser removido ou a conta ser excluída.",
        },
        {
          nome: "Referência opaca, instalação, ocorrência, versão e prazo de autorização.",
          paraQue: "Confirmar a mesma ocorrência na autorização e no recebimento.",
          prazo:
            "Até a remoção da regra ou a exclusão da conta. A autorização vence até trinta dias após a reunião.",
        },
        {
          nome: "A ligação escolhida entre uma transcrição e a ocorrência de um calendário.",
          paraQue: "Mostrar a reunião ligada pela pessoa, sem inferir pelo título ou pelo horário.",
          prazo: "Até remover a transcrição, o calendário ou a conta.",
        },
        {
          nome: "O texto autorizado da reunião, os falantes e os tempos das falas e lacunas.",
          paraQue: "Guardar a transcrição da reunião no Drive.",
          prazo:
            "Enquanto estiver no Drive. A lixeira é limpa após trinta dias ou quando você a esvazia.",
        },
        {
          nome: "Sessão, publicação, revisão, aplicativo e instalação autorizados, troca de instalação confirmada, versão do aviso e referência à cópia recebida.",
          paraQue: "Conferir quem pode publicar e devolver o estado da publicação.",
          prazo: "Até a exclusão da conta.",
        },
        {
          nome: "O identificador de cada envio, a publicação e a data de recebimento.",
          paraQue: "Reconhecer um reenvio e devolver o mesmo recibo.",
          prazo: "Até a exclusão da conta.",
        },
        {
          nome: "A marca de cada reunião retirada: identificador da sessão e datas, sem título nem texto.",
          paraQue: "Impedir que uma entrega antiga ou uma restauração traga a reunião de volta.",
          prazo: "Até a exclusão da conta.",
        },
        {
          nome: "Os derivados das transcrições, seu tipo e a revisão de origem.",
          paraQue: "Apresentar e retirar os conteúdos derivados da transcrição.",
          prazo: "Até a exclusão da transcrição ou da conta.",
        },
        {
          nome: "As regras que você ligou: o que cada uma acompanha, o nome com que você aparece nas reuniões e a situação.",
          paraQue: "Fazer sozinho só o que você autorizou.",
          prazo: "Até a conta ser excluída.",
        },
        {
          nome: "Quando cada regra agiu, sobre o quê, e se você desfez.",
          paraQue: "Mostrar o histórico, desfazer e pausar a regra que errou.",
          prazo: "Até a conta ser excluída.",
        },
        {
          nome: "O registro de cada item que uma regra criou ou deixou de criar, sem o título.",
          paraQue: "Não criar duas vezes e desfazer só o que a regra criou.",
          prazo: "Até a conta ser excluída.",
        },
        {
          nome: "O andamento da procura de tarefas, a revisão e o custo previsto.",
          paraQue: "Informar o estado da procura e controlar sua execução.",
          prazo: "Até a exclusão da transcrição ou da conta.",
        },
        {
          nome: "O andamento do resumo, a revisão e o custo previsto.",
          paraQue: "Informar o estado do resumo e controlar sua geração.",
          prazo: "Até a exclusão da transcrição ou da conta.",
        },
        {
          nome: "O que você decidiu sobre cada sugestão de tarefa e qual fala a originou, sem o texto dela.",
          paraQue: "Não propor de novo o que já virou tarefa e ligar a tarefa à reunião.",
          prazo: "Até a exclusão da transcrição ou da conta.",
        },
        {
          nome: "O andamento da exclusão da sua conta: a etapa, quando começou e quando o serviço volta a ela.",
          paraQue: "Terminar a exclusão mesmo depois de uma falha.",
          prazo: "Até a exclusão terminar; o registro sai junto com a conta.",
        },
        {
          nome: "Que você pediu uma cópia dos seus dados, o andamento e quando vence.",
          paraQue: "Mostrar o andamento e habilitar o download no prazo.",
          prazo: "O histórico do pedido fica enquanto a conta existir.",
        },
        {
          nome: "Referências privadas às partes temporárias e às partes prontas da sua cópia.",
          paraQue: "Retomar a montagem e apagar a cópia depois do prazo.",
          prazo:
            "Até a limpeza depois da montagem ou do vencimento, com nova tentativa se a guarda falhar.",
        },
        {
          nome: "Os nomes e metadados das versões de arquivos selecionadas para uma cópia dos seus dados.",
          paraQue: "Preparar os arquivos da cópia em lotes sem repetir nem misturar versões.",
          prazo: "Até terminar de preparar os arquivos ou até a limpeza de um pedido que falhou.",
        },
        {
          nome: "O nome de exibição, o nome que você prefere na saudação, as referências à foto e à imagem do Painel, qual imagem você escolheu para o topo do Painel, o foco da imagem e os atalhos pessoais.",
          paraQue: "Mostrar seu perfil, a imagem do Painel e os atalhos que você escolheu.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "Em que etapa da configuração inicial você está, o que concluiu ou pulou e se já viu o convite para voltar a ela.",
          paraQue: "Continuar de onde você parou.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "O fuso horário que você escolheu, os fusos que você recusou usar, a criação da conta e as datas do pedido de exclusão.",
          paraQue: "Saber que dia é hoje e controlar a espera da exclusão.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "As contagens diárias de consultas e comandos, associadas a uma referência trocada da conta, sem conteúdo ou código de pedido.",
          paraQue: "Estimar o consumo de recursos e planejar as cotas do serviço.",
          prazo:
            "Até 33 dias, incluindo a limpeza diária. Excluir a conta apaga a ligação ativa entre ela e a referência. O histórico que a Neon guarda do banco pode conservar essa ligação por mais um tempo.",
        },
        {
          nome: "O tipo, a duração, o código e a contagem de falhas, com uma referência trocada da conta quando disponível.",
          paraQue:
            "Descobrir onde o serviço falhou, quanto demorou e quantas contas foram afetadas.",
          prazo:
            "Até 33 dias, incluindo a limpeza diária. Excluir a conta apaga a ligação ativa entre ela e a referência. O histórico que a Neon guarda do banco pode conservar essa ligação por mais um tempo.",
        },
        {
          nome: "Seus cursos, matérias, aulas e provas.",
          paraQue: "Organizar seus estudos e mostrar o progresso pelas aulas.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "Seus planos de estudo: a prova, o tempo por dia e o que cada sessão cobre.",
          paraQue: "Distribuir o estudo na agenda até a prova e replanejar quando você pedir.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "Suas sessões de estudo, tempos e observações.",
          paraQue: "Somar o estudo e permitir corrigir ou desfazer o registro.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "Em que hábito o estudo de cada curso conta, quando você liga.",
          paraQue: "Marcar o hábito quando você conclui uma sessão do curso.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "O último curso que você abriu.",
          paraQue: "Voltar ao curso que você estava vendo.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "Os perfis do Painel, seus nomes e a disposição dos blocos.",
          paraQue: "Lembrar como você organizou o Painel.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "As escolhas de tema, transparência e movimento.",
          paraQue: "Aplicar a aparência escolhida nos aparelhos.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "Que versão de cada texto você aceitou, e quando.",
          paraQue: "Provar o que foi aceito e pedir de novo quando o texto mudar.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "As suas tarefas: título, descrição, dia e hora do prazo, situação e quando foram concluídas.",
          paraQue: "Mostrar e organizar o que você anotou.",
          prazo:
            "Enquanto a conta existir. Você pode restaurar uma tarefa até o 30º dia após a exclusão. A limpeza diária apaga a tarefa em até 33 dias após a exclusão.",
        },
        {
          nome: "As ideias que você captura, se foram arquivadas e no que você as transformou.",
          paraQue: "Guardar o que você anotou até você decidir o destino.",
          prazo:
            "Enquanto a conta existir. Você pode desfazer a exclusão até o 30º dia. A limpeza diária apaga a captura em até 33 dias após a exclusão.",
        },
        {
          nome: "Os nomes dos seus cadernos.",
          paraQue: "Organizar as suas notas.",
          prazo:
            "Enquanto a conta existir. A limpeza diária apaga o caderno excluído em até 33 dias após a exclusão.",
        },
        {
          nome: "O título e o texto das suas notas, em que caderno estão e se foram arquivadas.",
          paraQue: "Guardar e mostrar o que você escreveu.",
          prazo:
            "Enquanto a conta existir. Você pode restaurar uma nota até o 30º dia após a exclusão. A limpeza diária apaga a nota em até 33 dias após a exclusão.",
        },
        {
          nome: "A outra versão de uma nota que você mudou em dois lugares, e o que sobrou depois da sua escolha.",
          paraQue: "Não perder texto seu quando a mesma nota muda em dois lugares.",
          prazo:
            "Até a sua escolha. Depois dela, o que sobrou pode ser recuperado até o 30º dia e a limpeza diária o apaga em até 33 dias. Excluir a nota leva junto as versões dela.",
        },
        {
          nome: "A posição escolhida para uma tarefa externa.",
          paraQue: "Manter a ordem pessoal no Quadro.",
          prazo: "Até a exclusão da conta.",
        },
        {
          nome: "Os nomes das situações encontradas e o agrupamento escolhido.",
          paraQue: "Apresentar as situações externas na coluna escolhida pela pessoa.",
          prazo:
            "Até a desconexão da origem ou a exclusão da conta; o vínculo local permanece para preservar anotações.",
        },
        {
          nome: "Pedidos de descoberta de espaços em andamento, com o que ainda falta ler.",
          paraQue: "Retomar a atualização dos espaços autorizados.",
          prazo:
            "Até a desconexão da origem ou a exclusão da conta; o vínculo local permanece para preservar anotações.",
        },
        {
          nome: "As anotações particulares feitas em tarefas do ClickUp.",
          paraQue: "Guardar informações próprias sem publicá-las no ClickUp.",
          prazo: "Até a exclusão da conta.",
        },
        {
          nome: "Identificadores que vinculam uma tarefa externa às anotações e reservas próprias.",
          paraQue: "Manter a identidade da tarefa entre conexões e reconexões.",
          prazo:
            "Até a desconexão da origem ou a exclusão da conta; o vínculo local permanece para preservar anotações.",
        },
        {
          nome: "O conteúdo das tarefas atribuídas, a conexão que permite lê-las e, temporariamente, os nomes dos membros do espaço para preparar uma delegação.",
          paraQue: "Mostrar as tarefas autorizadas e permitir escolher responsáveis.",
          prazo:
            "Até a desconexão da origem ou a exclusão da conta; o vínculo local permanece para preservar anotações. Depois de um dia, a próxima limpeza diária apaga a lista de nomes dos membros.",
        },
        {
          nome: "Os espaços e listas autorizados e as escolhas feitas para a carga.",
          paraQue: "Trazer tarefas apenas dos espaços e listas escolhidos.",
          prazo:
            "Até a desconexão da origem ou a exclusão da conta; o vínculo local permanece para preservar anotações.",
        },
        {
          nome: "As listas escolhidas e o progresso de uma carga.",
          paraQue: "Retomar a leitura sem repetir nem perder tarefas.",
          prazo:
            "Até a desconexão da origem ou a exclusão da conta; o vínculo local permanece para preservar anotações.",
        },
        {
          nome: "Tarefas recebidas em uma carga ainda não concluída.",
          paraQue: "Confirmar somente uma carga completa.",
          prazo:
            "Até a desconexão da origem ou a exclusão da conta; o vínculo local permanece para preservar anotações.",
        },
        {
          nome: "Quais áreas você tirou do menu e quais desativou.",
          paraQue: "Montar o seu menu e parar o que você desativou.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "O formato do menu, os atalhos do menu na ordem, os grupos recolhidos e se os resumos aparecem.",
          paraQue: "Mostrar o menu como você escolheu em cada aparelho.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "Os seus projetos: nome, descrição, situação, início e referências à capa e ao envio pendente.",
          paraQue: "Mostrar os projetos que você criou e quanto falta em cada um.",
          prazo:
            "Enquanto a conta existir. Você pode desfazer a exclusão até o 30º dia. A limpeza diária apaga o projeto em até 33 dias.",
        },
        {
          nome: "A tarefa do ClickUp que você colocou em cada projeto.",
          paraQue: "Mostrar a tarefa no projeto e contar seu progresso.",
          prazo: "Até a exclusão definitiva do projeto ou da conta.",
        },
        {
          nome: "Nomes de outras pessoas escolhidas para receber uma tarefa, a data e o vínculo com o projeto; não guarda título antigo.",
          paraQue:
            "Confirmar a delegação e mostrar o histórico do projeto quando a origem permitir.",
          prazo:
            "Até a exclusão definitiva do projeto ou da conta. Propostas encerradas sem confirmação são apagadas em até 33 dias.",
        },
        {
          nome: "Em que projeto você colocou cada tarefa.",
          paraQue: "Contar o progresso de cada projeto pelas tarefas dele.",
          prazo: "Enquanto a tarefa e a conta existirem.",
        },
        {
          nome: "Que cursos, cadernos, notas, compromissos, arquivos, livros, séries, filmes e reuniões você ligou a cada projeto.",
          paraQue: "Reunir no projeto o que tem a ver com ele e levar você ao original.",
          prazo:
            "Enquanto o projeto e a conta existirem. Você pode desfazer a desvinculação até o 30º dia. A limpeza diária apaga o vínculo em até 33 dias.",
        },
        {
          nome: "Os seus hábitos: o nome, o ícone e o dia em que começaram.",
          paraQue: "Mostrar e organizar os hábitos que você criou.",
          prazo: "Enquanto a conta existir. Arquivar um hábito não o apaga.",
        },
        {
          nome: "Quantas vezes por semana e, se você escolher, em que dias é a meta de cada hábito, e desde quando.",
          paraQue: "Dizer se cada semana foi cumprida, com a meta que valia nela.",
          prazo:
            "Enquanto a conta existir. Mudar a meta de novo na mesma semana troca o valor dela.",
        },
        {
          nome: "Os dias em que você marcou cada hábito.",
          paraQue: "Montar a semana, o mês e a sequência.",
          prazo: "Até você desmarcar o dia ou excluir a conta.",
        },
        {
          nome: "Os dias em que o estudo contou num hábito, e de que sessão veio.",
          paraQue: "Marcar o hábito pelo estudo e tirar a marca quando a sessão é desfeita.",
          prazo: "Enquanto a conta existir, ou até a sessão ser desfeita.",
        },
        {
          nome: "Os períodos em que um hábito ficou pausado ou arquivado.",
          paraQue: "Não contar como falha o tempo em que o hábito estava parado.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "O corte e a cor do cabelo, os óculos, a cor da pele do desenho e a camiseta do personagem de Hábitos, e se o personagem e os postais aparecem.",
          paraQue: "Desenhar o personagem como você escolheu, e só para isso.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "Os seus avisos: quando cada um toca, quando tocou e se você viu. No de compromisso, a hora em que ele começa.",
          paraQue: "Avisar na hora que você pediu e mostrar o que já passou.",
          prazo:
            "Saem na limpeza diária, em até 93 dias depois da hora do aviso, ou na exclusão da conta.",
        },
        {
          nome: "O aviso que você pediu para cada item: quanto tempo antes e a que horas.",
          paraQue: "Recalcular o aviso quando o prazo ou o fuso mudam.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "Que tipos de aviso você ligou ou desligou, a escolha de receber também por e-mail, quando há envio, e com que antecedência avisar dos compromissos.",
          paraQue: "Não avisar do que você desligou.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "As suas contas a pagar e a receber: o nome, o valor, o vencimento e a hora do aviso.",
          paraQue: "Mostrar o que falta pagar e avisar na hora que você escolheu.",
          prazo:
            "Enquanto a conta existir. Você pode restaurar uma conta a pagar até o 30º dia após a exclusão. A limpeza diária apaga a conta a pagar em até 33 dias após a exclusão.",
        },
        {
          nome: "As contas que se repetem: o nome, o valor, de quanto em quanto tempo e até quando.",
          paraQue: "Criar cada ocorrência no dia certo.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "Os pagamentos que você registrou, com o valor e o dia, e os que desfez.",
          paraQue: "Lembrar o que já foi pago. O registro é manual, e nenhum dinheiro é movido.",
          prazo: "Enquanto a conta a pagar existir.",
        },
        {
          nome: "As contas bancárias que você cadastrou: o nome, o tipo e o saldo inicial.",
          paraQue: "Calcular o seu saldo. Nenhum banco é consultado.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "Os seus lançamentos: tipo, valor, dia, descrição, categoria e contas.",
          paraQue:
            "Montar o saldo, o resultado do mês, os gastos por período e a lista do que aconteceu.",
          prazo:
            "Enquanto a conta existir. Você pode desfazer a exclusão de um lançamento até o 30º dia. A limpeza diária apaga o lançamento em até 33 dias após a exclusão.",
        },
        {
          nome: "Os limites que você definiu por categoria, mês a mês.",
          paraQue: "Mostrar quanto do mês você já usou e quanto ainda tem.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "As suas metas de economia: o nome, o valor e o prazo.",
          paraQue: "Acompanhar quanto você já separou. Nenhum dinheiro é movido.",
          prazo:
            "Enquanto a conta existir. Você pode restaurar uma meta até o 30º dia após a exclusão. A limpeza diária apaga a meta em até 33 dias após a exclusão.",
        },
        {
          nome: "Os aportes que você registrou nas metas, com o valor e o dia.",
          paraQue: "Somar o que já foi separado. O registro é manual e não muda saldo.",
          prazo:
            "Enquanto a meta existir. Um aporte excluído pode ser restaurado até o 30º dia, e a limpeza diária o apaga em até 33 dias após a exclusão.",
        },
        {
          nome: "Os cartões que você cadastrou: o nome, o dia do fechamento e o do vencimento.",
          paraQue: "Montar as faturas. Nenhum banco ou operadora é consultado.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "As compras no cartão: descrição, categoria, valor, parcelas e dia.",
          paraQue: "Distribuir as parcelas pelas faturas.",
          prazo:
            "Enquanto a conta existir. Você pode desfazer a exclusão de uma compra até o 30º dia. A limpeza diária apaga a compra em até 33 dias após a exclusão.",
        },
        {
          nome: "O que entra em cada fatura: parcelas, estornos, juros e ajustes.",
          paraQue: "Calcular o total e o que falta pagar de cada fatura.",
          prazo:
            "Enquanto a conta existir. A limpeza diária apaga o item em até 33 dias após a exclusão.",
        },
        {
          nome: "Os pagamentos de fatura que você registrou, com o valor e o dia, e os que desfez.",
          paraQue: "Saber o que já foi pago. O registro é manual, e nenhum dinheiro é movido.",
          prazo:
            "Enquanto a conta existir. A limpeza diária apaga o pagamento desfeito em até 33 dias.",
        },
        {
          nome: "Quanto de cada pagamento foi para cada categoria de cada fatura.",
          paraQue: "Contar o gasto no mês do pagamento, na categoria da compra.",
          prazo: "Enquanto o pagamento existir.",
        },
        {
          nome: "A escolha de colunas e formatos e os identificadores da conta OFX por conta bancária.",
          paraQue: "Lembrar como ler o próximo extrato dessa conta.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "Os lotes de extrato importados, se foram revertidos e quantas linhas já eram conhecidas, tinham erro ou foram ignoradas.",
          paraQue: "Permitir conferir e reverter uma importação.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "As linhas do extrato importado, com dia, descrição, valor, identificadores OFX e a ligação escolhida.",
          paraQue: "Reconhecer linhas repetidas e reverter somente alterações do lote.",
          prazo:
            "Enquanto a conta existir. Ao reverter a importação, a descrição e os identificadores saem das linhas desfeitas. O arquivo original não fica guardado.",
        },
        {
          nome: "Se você deixou os valores ocultos.",
          paraQue: "Manter os valores escondidos em todos os seus acessos.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "A ordem em que você organiza suas tarefas no quadro.",
          paraQue: "Mostrar os cartões na ordem que você escolheu.",
          prazo: "Até a tarefa ser apagada de vez ou a conta ser excluída.",
        },
        {
          nome: "As contas exibidas na Agenda e as categorias escolhidas para eventos conectados.",
          paraQue: "Lembrar o filtro e as categorias que você escolheu nos seus acessos.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "Título, local, descrição, categoria, horário, repetição e exceções de eventos na Agenda. Nas reservas, horário e identificador da tarefa ligada.",
          paraQue: "Mostrar os compromissos da semana e permitir desfazer uma exclusão.",
          prazo:
            "Enquanto a conta existir. Você pode restaurar um compromisso da Agenda até o 30º dia após a exclusão. A limpeza diária apaga o compromisso em até 33 dias após a exclusão.",
        },
        {
          nome: "Os livros, filmes e séries que você cadastrou: título, autor, edição, ano, total de páginas, duração, episódios por temporada, situação e a capa que você escolheu.",
          paraQue: "Organizar a Biblioteca e mostrar onde você parou.",
          prazo:
            "Até você excluir a conta ou a obra. Quando você exclui uma obra, ela sai do banco na limpeza diária em até 93 dias.",
        },
        {
          nome: "A leitura em andamento: o livro, a hora em que começou ou parou e o tempo contado.",
          paraQue: "contar o tempo enquanto você lê, mesmo com o app fechado.",
          prazo: "até você terminar ou descartar a leitura, excluir o livro ou excluir a conta.",
        },
        {
          nome: "A página, o episódio ou o minuto em que você parou, os minutos lidos e o dia que ficou no histórico.",
          paraQue: "Retomar a obra e mostrar a posição, o tempo e o ritmo de leitura.",
          prazo:
            "Até você excluir a conta ou o registro. Quando você exclui um registro, ele sai do banco na limpeza diária em até 93 dias.",
        },
        {
          nome: "As notas que você ligou a livros, filmes e séries, com o capítulo, a página, a temporada ou o episódio.",
          paraQue: "Mostrar a nota junto da obra e a obra junto da nota.",
          prazo:
            "Até você excluir a conta ou a obra. Desligada, a ligação sai na limpeza diária em até 93 dias; a nota não é apagada.",
        },
        {
          nome: "O seu nome e o seu e-mail.",
          paraQue: "Criar o seu acesso e mostrar de quem é a conta.",
          prazo:
            "Enquanto a conta existir. Um cadastro que não chega a virar conta é apagado em até 3 dias.",
        },
        {
          nome: "A sua senha, guardada só como um código do qual não se volta à senha.",
          paraQue: "Conferir a senha quando você entra.",
          prazo:
            "Enquanto a conta existir. Um cadastro que não chega a virar conta é apagado em até 3 dias.",
        },
        {
          nome: "Que você entrou: um código de sessão e a validade dele. Não guardamos o endereço de rede nem o navegador.",
          paraQue: "Manter você conectado sem pedir a senha a cada vez.",
          prazo:
            "A sessão vale por 30 dias sem uso. O registro vencido sai na limpeza diária em até 3 dias depois de vencer.",
        },
        {
          nome: "Resumo do endereço e horário dos pedidos de mensagem.",
          paraQue: "Limitar envios repetidos ao mesmo endereço.",
          prazo: "Até a limpeza dos registros vencidos.",
        },
        {
          nome: "O endereço solicitado e o horário do pedido.",
          paraQue: "Confirmar a posse antes de trocar o endereço da conta.",
          prazo:
            "Enquanto a conta existir. Um cadastro que não chega a virar conta é apagado em até 3 dias.",
        },
        {
          nome: "Resumo do link e do endereço e prazo de recuperação.",
          paraQue: "Conferir a prova do endereço ainda não confirmado.",
          prazo: "Apagado na limpeza diária, até 3 dias depois de vencer.",
        },
        {
          nome: "A separação do endereço e o prazo para informar outro.",
          paraQue: "Conservar o acesso anterior e marcar o prazo vencido.",
          prazo:
            "Enquanto a conta existir. Um cadastro que não chega a virar conta é apagado em até 3 dias.",
        },
        {
          nome: "Resumos de confirmação de endereço, tentativas e prazo.",
          paraQue: "Confirmar o endereço na sessão da própria conta.",
          prazo: "Apagado na limpeza diária, até 3 dias depois de vencer.",
        },
        {
          nome: "Um resumo temporário da rede e contagens de cadastro e entrada sem origem conhecida.",
          paraQue: "Conter cadastros automáticos e proteger a disponibilidade do serviço.",
          prazo: "Até 24 horas depois do fim da janela de contagem.",
        },
        {
          nome: "Resumos temporários da conta, da rede ou da credencial e resultados das tentativas.",
          paraQue: "Conter tentativas de senha e de código sem guardar o endereço de rede.",
          prazo: "Até 24 horas depois do fim da janela de contagem.",
        },
        {
          nome: "Reserva do teto diário e resumo da conta criada.",
          paraQue: "Conter a criação de contas em concorrência sem guardar o endereço.",
          prazo: "Janela de 24 horas, mais até 24 horas para limpeza.",
        },
        {
          nome: "O resumo do link de recuperação, a conta e o prazo.",
          paraQue: "Conferir o link uma vez antes de definir uma nova senha.",
          prazo:
            "O token ativo vence em uma hora; o pedido pendente fica até envio, substituição, recusa ou exclusão da conta, e a limpeza remove o restante após vencer.",
        },
        {
          nome: "A mensagem que ainda vai sair: o seu endereço e o link, cifrados, a conta e um resumo do endereço.",
          paraQue:
            "Quando o serviço envia e-mail: enviar confirmação, recuperação, aviso de segurança e aviso solicitado, e tentar de novo se o envio cair.",
          prazo:
            "Apagada ao sair, ao ser substituída ou recusada; a recuperação pendente permanece até um desses eventos ou a exclusão da conta. As demais mensagens que vencem são apagadas em até 3 dias.",
        },
        {
          nome: "Um resumo do endereço, o tipo e a hora de cada mensagem enviada.",
          paraQue: "Limitar quantas mensagens um endereço recebe por hora e por dia.",
          prazo: "Apagado na limpeza diária, em até 3 dias.",
        },
        {
          nome: "Um resumo do endereço que devolveu uma mensagem ou reclamou dela, e se a reclamação é só dos avisos.",
          paraQue: "Parar de enviar para esse endereço ou só desligar os avisos.",
          prazo: "Seis meses, e a limpeza diária apaga depois de vencer.",
        },
        {
          nome: "Códigos temporários usados quando outro aplicativo pede para entrar na sua conta.",
          paraQue: "Confirmar o pedido uma única vez.",
          prazo: "Apagado na limpeza diária, até 3 dias depois de vencer.",
        },
        {
          nome: "O acesso temporário de um aplicativo que você autorizou.",
          paraQue: "Deixar o aplicativo autorizado usar a sua conta.",
          prazo: "Apagado na limpeza diária, até 3 dias depois de vencer.",
        },
        {
          nome: "O código que renova o acesso de um aplicativo que você autorizou.",
          paraQue: "Não pedir a sua autorização de novo e perceber uso indevido do código.",
          prazo: "Apagado na limpeza diária, até 3 dias depois de vencer.",
        },
        {
          nome: "Quais aplicativos você autorizou e para quê.",
          paraQue: "Lembrar a sua escolha.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "Os aplicativos ligados à sua conta e se a ligação foi desfeita.",
          paraQue: "Conferir, a cada pedido, se o aplicativo ainda pode entrar.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "O que cada aplicativo ligado à sua conta pede para fazer.",
          paraQue: "Limitar o que ele faz.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "O que você aceitou que cada aplicativo faça.",
          paraQue: "Valer só o que você aceitou.",
          prazo: "Até a ligação ser desfeita ou a conta ser excluída.",
        },
        {
          nome: "O vínculo entre uma autorização sua e o acesso que saiu dela.",
          paraQue: "Cortar o acesso quando a autorização é desfeita.",
          prazo: "Apagado na limpeza diária, até 3 dias depois de nenhum acesso depender dele.",
        },
        {
          nome: "Cada aparelho em que você instalou o aplicativo e cada agente que você conectou: o nome, a versão instalada e a última vez que ele falou com o serviço.",
          paraQue: "Dar acesso ao aplicativo e ao agente, e deixar você encerrar o de cada um.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "Quantas chamadas cada agente conectado fez no minuto e no dia correntes.",
          paraQue: "Limitar um agente que repete chamadas sem parar.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "As ações que o assistente ou um agente propôs, com o que pediam e o que você decidiu.",
          paraQue: "Pedir a sua confirmação antes de agir e mostrar o que foi feito.",
          prazo: "Até 93 dias depois da proposta, ou até a conta ser excluída.",
        },
        {
          nome: "Os dias em que sua conta teve uma ação útil e a versão da lista de ações.",
          paraQue: "Contar quantas pessoas usam o serviço sem guardar o conteúdo das ações.",
          prazo: "Até 93 dias. Sai na limpeza diária ou na exclusão da conta.",
        },
        {
          nome: "A marca de conta sintética usada em testes da operação.",
          paraQue: "Excluir contas de teste da contagem de pessoas ativas.",
          prazo: "Até a exclusão da conta.",
        },
        {
          nome: "Que um registro mudou: onde, quando e a chave dele, que pode identificar a sua conta. Nunca o conteúdo.",
          paraQue: "Marcar o que mudou, para uma futura cópia de segurança do serviço.",
          prazo:
            "Hoje não há cópia de segurança que use essas marcas: elas ficam guardadas, sem o conteúdo, inclusive depois de a conta ser excluída.",
        },
        {
          nome: "A contagem de mudanças feitas na sua conta.",
          paraQue: "Manter as telas em dia.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "Um comprovante de cada gravação. Quando duas mudanças se chocam, ele leva o valor que estava salvo, que pode ser um texto seu.",
          paraQue: "Não gravar a mesma coisa duas vezes quando a rede falha.",
          prazo: "Até 93 dias. Sai na limpeza diária, mesmo que o registro já tenha sido excluído.",
        },
        {
          nome: "Que um registro seu mudou, e quando. Sem o conteúdo.",
          paraQue: "Levar a mudança a outro aparelho.",
          prazo: "Até 93 dias. Sai na limpeza diária.",
        },
        {
          nome: "O número interno de cada registro que você já criou, mesmo excluído. Sem o conteúdo.",
          paraQue: "Impedir que um pedido atrasado atinja outro registro.",
          prazo: "Sem prazo, enquanto a conta existir.",
        },
        {
          nome: "Tarefas internas do serviço sobre os seus registros. Sem o conteúdo.",
          paraQue: "Fazer depois o que não precisa de você esperando.",
          prazo: "Concluídas: até 33 dias. Com falha: até 93 dias. Pendentes: até serem feitas.",
        },
        {
          nome: "As ações em outros serviços que pedem a sua confirmação: o que mudaria, onde e o que aconteceu.",
          paraQue: "Fazer só o que você confirmou, uma vez, e mostrar o histórico.",
          prazo:
            "O texto: até a ação terminar. Numa proposta sem resposta, até 33 dias; num resultado em dúvida, até você resolver. O histórico, sem o texto: até 93 dias depois de a ação terminar.",
        },
        {
          nome: "O nome e a finalidade de cada arquivo que você envia.",
          paraQue: "Mostrar e entregar o arquivo certo, só a você.",
          prazo:
            "No Drive, até a exclusão da conta, o esvaziamento da lixeira ou a limpeza dos itens que completaram trinta dias nela. Fora do Drive, a foto de perfil, a foto do Painel, a capa de projeto e a foto de capa de livro ficam até você as trocar ou remover, ou até a exclusão da conta; a capa de um projeto excluído sai depois dos 30 dias em que dá para desfazer, e a foto de capa de um livro excluído, na limpeza diária depois de 30 dias. Uma imagem que chegou inteira e não foi aplicada sai, se for capa de projeto ou de livro, na limpeza diária depois de 24 horas; se for foto de perfil ou do Painel, na próxima troca daquela foto ou na exclusão da conta. O envio que não termina pode ter seus bytes removidos após 24 horas, respeitado o prazo do envio.",
        },
        {
          nome: "De cada envio: o nome, o tipo, o tamanho, uma impressão do conteúdo e se ele foi aceito.",
          paraQue: "Conferir que o arquivo guardado é o que você enviou.",
          prazo:
            "No Drive, até a exclusão da conta, o esvaziamento da lixeira ou a limpeza dos itens que completaram trinta dias nela. Fora do Drive, a foto de perfil, a foto do Painel, a capa de projeto e a foto de capa de livro ficam até você as trocar ou remover, ou até a exclusão da conta; a capa de um projeto excluído sai depois dos 30 dias em que dá para desfazer, e a foto de capa de um livro excluído, na limpeza diária depois de 30 dias. Uma imagem que chegou inteira e não foi aplicada sai, se for capa de projeto ou de livro, na limpeza diária depois de 24 horas; se for foto de perfil ou do Painel, na próxima troca daquela foto ou na exclusão da conta. O envio que não termina pode ter seus bytes removidos após 24 horas, respeitado o prazo do envio.",
        },
        {
          nome: "O endereço interno, sem nome nem sentido, de cada arquivo seu.",
          paraQue: "Saber o que é seu quando for preciso entregar ou apagar.",
          prazo:
            "No Drive, até a exclusão da conta, o esvaziamento da lixeira ou a limpeza dos itens que completaram trinta dias nela. Fora do Drive, a foto de perfil, a foto do Painel, a capa de projeto e a foto de capa de livro ficam até você as trocar ou remover, ou até a exclusão da conta; a capa de um projeto excluído sai depois dos 30 dias em que dá para desfazer, e a foto de capa de um livro excluído, na limpeza diária depois de 30 dias. Uma imagem que chegou inteira e não foi aplicada sai, se for capa de projeto ou de livro, na limpeza diária depois de 24 horas; se for foto de perfil ou do Painel, na próxima troca daquela foto ou na exclusão da conta. O envio que não termina pode ter seus bytes removidos após 24 horas, respeitado o prazo do envio.",
        },
        {
          nome: "A chave interna do arquivo, os prazos e as tentativas de remoção e, enquanto existir, o titular da conta.",
          paraQue:
            "Remover os bytes no armazenamento quando a chave puder ser apagada com segurança.",
          prazo:
            "O titular sai da fila na remoção da chave ou na exclusão da conta. A chave sem titular fica até o armazenamento confirmar a remoção.",
        },
        {
          nome: "Os nomes dos seus arquivos e pastas, a organização no Drive e as datas de alteração e exclusão.",
          paraQue: "Organizar seus arquivos e permitir que você recupere itens da lixeira.",
          prazo:
            "Enquanto o item ficar no Drive. Na lixeira, a limpeza pode começar após trinta dias ou quando você a esvazia.",
        },
        {
          nome: "Seus rascunhos de mensagens, incluindo destinatários, texto e referências de anexos.",
          paraQue: "Permitir retomar e conferir uma mensagem antes de enviar.",
          prazo: "Até você apagar o rascunho ou excluir a conta.",
        },
        {
          nome: "O serviço que você conectou, a identificação da conta nesse serviço e o estado da conexão.",
          paraQue:
            "Mostrar a conta certa, o estado da conexão e se você precisa autorizar de novo.",
          prazo: "Até o serviço confirmar que o acesso foi encerrado ou a conta ser excluída.",
        },
        {
          nome: "As permissões que o serviço concedeu para a conexão e quando um serviço foi desligado no aplicativo.",
          paraQue: "Limitar o acesso ao que foi autorizado.",
          prazo: "Até a conexão ser removida ou o serviço informar uma mudança nas permissões.",
        },
        {
          nome: "Pedidos de conexão e os códigos que os vinculam à sessão que abriu o pedido.",
          paraQue:
            "Conferir o retorno do serviço uma única vez e respeitar uma desconexão feita enquanto o pedido estava aberto.",
          prazo:
            "O pedido vale por 10 minutos. Sai ao terminar ou na limpeza diária depois de vencer.",
        },
        {
          nome: "Quando cada sessão começou a autorizar uma conta de outro serviço.",
          paraQue: "Limitar quantas autorizações uma sessão começa em pouco tempo.",
          prazo: "Conta por 10 minutos. Sai no pedido seguinte ou na limpeza diária.",
        },
        {
          nome: "O serviço e a conta de origem de cada acesso que o aplicativo ainda precisa revogar.",
          paraQue:
            "Encerrar o acesso que não está sendo usado, preservando uma conexão que ainda vale.",
          prazo: "Até o serviço confirmar o encerramento ou a conta ser excluída.",
        },
        {
          nome: "Quando começou a etapa de desconectar serviços na exclusão da conta.",
          paraQue: "Impedir novas conexões e controlar o prazo de encerramento dos acessos.",
          prazo: "Até a conta ser excluída.",
        },
        {
          nome: "A referência a arquivo escolhido no Google Drive e sua conexão de origem, sem nome nem conteúdo. Desconectada a conta, um resumo dela, que não mostra qual é.",
          paraQue: "Permitir ligar o original a projetos e reconhecer uma referência indisponível.",
          prazo: "Até a exclusão da conta.",
        },
        {
          nome: "O nome e o identificador dos calendários da conta Google e quais são visíveis.",
          paraQue: "Mostrar os calendários disponíveis e lembrar suas escolhas ao reconectar.",
          prazo:
            "Até o calendário sair do Google ou você desconectar a conta. Após trinta dias sem autorização, apagamos os nomes e guardamos os identificadores dos calendários escolhidos para quando você reconectar.",
        },
        {
          nome: "As fontes que você autorizou para inteligência artificial e quando mudou a escolha.",
          paraQue: "Usar só as fontes e as condições que você aceitou.",
          prazo: "Até a conta ser excluída.",
        },
        {
          nome: "Suas perguntas, as respostas e suas referências.",
          paraQue: "Mostrar a conversa e permitir que você a apague.",
          prazo: "Até 93 dias ou até você apagar a conversa ou excluir a conta.",
        },
        {
          nome: "A marca de cada conversa apagada, sem pergunta, resposta nem conteúdo.",
          paraQue: "Impedir que uma cópia anterior traga de volta a conversa apagada.",
          prazo: "Até a exclusão da conta.",
        },
        {
          nome: "A data, as fontes, a quantidade e o custo do uso da inteligência artificial.",
          paraQue: "Conferir o uso de cada fonte e respeitar o teto mensal.",
          prazo: "Até a conta ser excluída.",
        },
        {
          nome: "Páginas temporárias dos eventos Google, incluindo nomes e endereços de participantes, enquanto uma atualização está em andamento.",
          paraQue: "Retomar a atualização sem mostrar uma agenda incompleta.",
          prazo: "Até concluir ou reiniciar a atualização, desligar a Agenda ou excluir a conta.",
        },
        {
          nome: "Os eventos dos calendários Google escolhidos, datas, fusos, séries, cancelamentos, local, link, respostas e nomes e endereços dos participantes.",
          paraQue: "Manter os eventos dos calendários escolhidos atualizados.",
          prazo:
            "Da janela iniciada doze meses atrás ao futuro. O que sai da janela é apagado na limpeza diária; quando não for possível confirmar o fim de uma série, ela fica até a próxima verificação. Desligar a Agenda apaga a cópia imediatamente.",
        },
        {
          nome: "Em forma cifrada, os códigos de autorização e de acesso à conta no outro serviço.",
          paraQue: "Concluir a autorização, usar e renovar o acesso e confirmar seu encerramento.",
          prazo:
            "O código do pedido sai ao terminar ou na limpeza diária depois de vencer. Os de acesso saem com a confirmação do encerramento ou na exclusão da conta.",
        },
        {
          nome: "Situação do Cofre, chaves cifradas e resumos de conferência.",
          paraQue: "Configurar o Cofre e separar o acesso dele da entrada na conta.",
          prazo: "Até a substituição da configuração interrompida ou a exclusão da conta.",
        },
        {
          nome: "Identificadores de configurações antigas do Cofre.",
          paraQue: "Impedir que uma configuração antiga volte a aceitar pedidos.",
          prazo: "Até a exclusão da conta.",
        },
        {
          nome: "O índice da busca: as palavras dos títulos e textos das suas tarefas, notas, projetos, arquivos, cursos e obras da Biblioteca, sem acento. É uma cópia que se refaz a partir dos originais e não vai no arquivo dos seus dados.",
          paraQue: "Encontrar o que você procura.",
          prazo: "Enquanto o registro e a conta existirem.",
        },
        {
          nome: "Palavras das falas de transcrições autorizadas, sem acentos, e a revisão da origem.",
          paraQue: "Encontrar uma fala da reunião.",
          prazo: "Até a revisão ou retirada da transcrição, ou a exclusão da conta.",
        },
        {
          nome: "Os dez últimos registros que você abriu pela busca: tipo, identificador e hora.",
          paraQue: "Mostrar os acessados recentemente.",
          prazo: "Enquanto o registro e a conta existirem, no máximo os dez últimos.",
        },
        {
          nome: "Os atalhos de teclado que você trocou: o comando e a combinação de teclas.",
          paraQue: "Valer os mesmos atalhos no navegador e no Mac.",
          prazo: "Enquanto a conta existir.",
        },
        {
          nome: "A indicação de tarefas que deixaram de estar disponíveis.",
          paraQue: "Explicar a retirada e preservar os registros próprios.",
          prazo:
            "Até a desconexão da origem ou a exclusão da conta; o vínculo local permanece para preservar anotações.",
        },
        {
          nome: "Canal de avisos e sua saúde, sem a chave.",
          paraQue: "Atualizar tarefas e recuperar um canal suspenso.",
          prazo: "Até a desconexão da origem, a desativação do ClickUp ou a exclusão da conta.",
        },
        {
          nome: "Identificadores e ordem dos avisos, sem conteúdo.",
          paraQue: "Não repetir um aviso recebido.",
          prazo:
            "Até 33 dias depois de recebido; antes disso na desconexão da origem, na desativação do ClickUp ou na exclusão da conta.",
        },
        {
          nome: "Última sequência recebida por tarefa.",
          paraQue: "Ignorar avisos atrasados.",
          prazo:
            "Até 33 dias depois de recebido; antes disso na desconexão da origem, na desativação do ClickUp ou na exclusão da conta.",
        },
        {
          nome: "Pistas de atualização aguardando leitura.",
          paraQue: "Agrupar avisos da mesma tarefa.",
          prazo: "Até a desconexão da origem, a desativação do ClickUp ou a exclusão da conta.",
        },
        {
          nome: "O pedido de cópia de um arquivo do Google Drive: o nome do arquivo, a conta e o formato escolhidos, o andamento e o motivo de uma falha.",
          paraQue: "Fazer a cópia que você pediu e dizer se ela ficou pronta.",
          prazo: "Até 33 dias depois de terminar, ou até você excluir a conta.",
        },
        {
          nome: "Um resumo temporário e a quantidade de pedidos recusados.",
          paraQue: "Registrar os limites de senha e de código sem guardar endereços em claro.",
          prazo: "Até 24 horas depois do fim da janela de contagem.",
        },
        {
          nome: "Um resumo temporário da rede e a contagem de pedidos de recuperação.",
          paraQue: "Pedir desafio diante de abuso sem identificar o endereço de recuperação.",
          prazo: "Até 24 horas depois do fim da janela de contagem.",
        },
        {
          nome: "Um código do endereço de recuperação e contagens temporárias de pedidos.",
          paraQue: "Limitar pedidos de recuperação e proteger o envio de mensagens.",
          prazo: "Apagado na limpeza diária, até 3 dias depois de vencer.",
        },
      ],
    },
  ],
} satisfies VersaoDeTexto;
