# 0103 · Seleção de arquivos do Google Drive por conta

27/12/2026. Decisão para MC22-01; a prova real depende do responsável.

## Decisão e ameaça

A escolha do Drive é separada por conexão Google. Sem uma associação verificada, uma pessoa pode iniciar o seletor para uma conta e escolher outra no Google; confiar no retorno como identidade poderia associar um arquivo à conta errada ou revelar um nome indevido. O rótulo ou a sugestão de login não comprovam identidade.

No primeiro uso por conexão, a autorização existente pede `drive.file` junto de OpenID, valida `sub` e `nonce` e conserva a credencial atribuída à mesma conexão. A sugestão de login é só conveniência. O seletor por redirecionamento solicita apenas `drive.file`, leva um estado de uso único vinculado a titular, sessão e conexão e devolve identificadores que são apenas uma proposta. Antes de consumir o estado na mesma transação que grava a escolha, o serviço confere cada identificador com a credencial verificada daquela conexão e aceita só o que ela alcança. A autorização, o estado e a geração precisam ser conferidos novamente antes de publicar o resultado. O token não vai à página; se o código do seletor precisar ser trocado para a seleção valer, a troca é exclusivamente no servidor. A credencial resultante é descartada sem revogar a concessão, pois a revogação pode derrubar a conexão protegida ([ADR 0043](0043-conexao-e-calendarios-do-google.md)).

A leitura ampla usa a permissão independente `consultar_drive_amplo` com `drive.readonly`, é restrita e só fica disponível com `GOOGLE_DRIVE_AMPLO=sim`, desligada no início e dependente da aprovação do Google. O escopo é pedido só no primeiro uso por conexão e sua recusa preserva a Agenda. `drive.file` não autoriza navegar por tudo nem listar unidades compartilhadas. O vínculo guarda a conexão, o identificador e a situação; o nome é lido na origem quando necessário e nunca guardado ou registrado em diagnóstico. Sem acesso, apresenta-se como indisponível. Desligar o Drive da conexão não revoga o Google e preserva a Agenda. O vínculo com projetos entra pelo registro do MC08-03.

Desconectada a conta, a referência fica sem conexão e guarda só um resumo dela: HMAC com a chave do ambiente e o titular na entrada, sobre o identificador `sub`. O número e o endereço não ficam. A mesma conta Google em dois titulares tem resumos diferentes, e religar compara igualdade. O resumo é gravado quando a conexão sai e fica até a exclusão da conta. Trocada a chave do ambiente, as referências soltas deixam de religar sozinhas.

Toda chamada ao Drive é feita fora de transação. Acesso vencido é renovado antes. O 401 pede a renovação, como na Agenda, e a conta segue ligada: só a renovação recusada pede reconexão, e um acesso trocado durante a chamada não muda nada. O limite de chamadas pede espera.

## Limites e prova

O simulador deve provar troca de conta no seletor, perda de acesso, isolamento entre titulares e entre as três contas Google e ausência de alterações ao Drive. Ele não comprova como a autorização de arquivo selecionado se propaga para uma credencial anterior. O comportamento real, inclusive essa propagação e a eventual necessidade de trocar o código do seletor, só se confirma com conta de verdade autorizada pelo responsável; não há conta nem chave real neste trabalho.

Fontes oficiais consultadas em 27/12/2026: [escopos do Drive](https://developers.google.com/workspace/drive/api/guides/api-specific-auth), [seletor por redirecionamento](https://developers.google.com/workspace/drive/picker/guides/desktop-mobile-picker), [unidades compartilhadas](https://developers.google.com/workspace/drive/api/guides/enable-shareddrives) e [identidade OpenID](https://developers.google.com/identity/openid-connect/openid-connect).
