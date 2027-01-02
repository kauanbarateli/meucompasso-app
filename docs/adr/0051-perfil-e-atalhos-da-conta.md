# 0051 · Perfil e atalhos da conta

O nome de exibição, a foto escolhida e os três atalhos pertencem à conta. Uma linha por titular guarda a versão e a ordem escolhida, protegida pela política de linha. O nome original da identidade continua como alternativa quando o perfil ainda não foi editado. A consulta da conta lê o mesmo nome usado na saudação e no menu.

A alteração passa pelo caminho comum de comandos, recebe a versão vista e oculta nome, foto e links dos recibos e conflitos. A finalidade `foto_perfil` usa o armazenamento privado, aceita imagens de até 10 MB e limita o lado reprocessado a 1024 pixels. O perfil só aponta para uma foto pronta da mesma conta. Uma nova tentativa não substitui a foto anterior antes da conclusão. A foto trocada ou removida é apagada ([ADR 0148](0148-foto-trocada-e-apagada.md), que substitui a guarda para desfazer decidida aqui).

Atalhos admitem apenas HTTPS sem credenciais. LinkedIn e Instagram aceitam seus próprios domínios e subdomínios; a ordem é explícita. A interface mostra o endereço completo que será guardado e abre fora da aplicação sem dar acesso à origem.

**Limites.** A garantia de recorte quadrado depende da etapa de seleção e recorte na interface. Os testes de isolamento, exportação e exclusão precisam confirmar a integração completa, incluindo falha e resposta perdida no envio. As telas e os estados sem quadro dependem de revisão visual e aprovação nos dois temas.
