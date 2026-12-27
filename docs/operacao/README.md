# Operação

| Quando | Leia |
|---|---|
| pôr uma versão no ar | [Publicar](publicar.md) |
| a versão no ar está com defeito | [Voltar](voltar.md) |
| a conferência de saúde falha | [Saúde falhando](saude.md) |
| o banco voltou de uma cópia | [Depois de restaurar](restaurar.md) |
| antes de existir o primeiro ambiente | [O que criar](o-que-criar.md) |
| antes de o aplicativo mandar e-mail de verdade | [E-mail](email.md) |

Há três ambientes. O **local** é o contêiner de `infra/banco`. **Ensaio** e **produção** têm cada um o seu banco e os seus segredos, e os parâmetros sem segredo estão em `infra/ambientes`. O ensaio nunca recebe dado real nem é cópia da produção.

**Hoje só existe o ensaio de mentira, numa máquina de desenvolvimento.** O adaptador da hospedagem foi provado contra um simulador; nenhuma conta foi criada, e nada foi publicado fora daqui.
