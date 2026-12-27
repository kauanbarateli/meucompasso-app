# Depois de restaurar o banco

Este roteiro cobre só o que a publicação precisa depois que o banco voltou de uma cópia. A restauração em si não está aqui.

A anotação de que uma troca de versão ficou por resolver mora no banco do ambiente. Uma cópia antiga volta sem ela, e a hospedagem não voltou junto: o que está no ar é o de agora.

**Antes de publicar de novo**, rode a conferência com a hospedagem:

```sh
node infra/publicacao/consertar.ts --alvo ensaio --confirmar ensaio --hospedagem vercel
```

Troque o alvo pelo ambiente restaurado. Ele lê o que está no ar e o que está aprovado, e não o que o banco lembra:

- **"não havia pendência" e "A próxima publicação está liberada"**: pode publicar.
- **"segue indeterminada"**: a frase diz o que falta. Resolva e rode de novo. Ver [publicação indeterminada](voltar.md#publicação-indeterminada).

A lista das [versões mandadas sair](voltar.md#a-versão-que-você-mandou-tirar) volta como era na cópia. Se alguém rodou `voltar` depois dela, a ordem se perdeu: confira no registro dos comandos e, se a versão recusada estiver no ar, rode `voltar` de novo.

O banco restaurado também pode estar com o esquema antigo. A próxima publicação aplica as migrações que faltarem; até lá, confira a [saúde](saude.md).
