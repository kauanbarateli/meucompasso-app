# Extrato no Mac local

`escolherExtratoDoMac()` de `@app/cliente/mac` envia `{ contract: "ponte-mac/v1", type: "escolherExtrato" }` após um gesto na janela principal. O seletor permite um CSV ou OFX regular de até 2.000.000 bytes. A resposta contém apenas `{ name: string, content: string }` com o nome sem caminho e os bytes em base64, ou `null` se a pessoa cancelar.

A ponte não guarda o arquivo nem o acesso. A interpretação fica em Finanças. `FalhaDeDados.codigo` distingue `arquivo_grande`, `arquivo_invalido`, `sem_permissao` e `sem_resposta`.
