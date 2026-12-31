# Atualização reversível do app de Mac

**Proposta.** O app procura versão nova numa lista assinada, confere o pacote e o abre; quem instala é a pessoa. Sem biblioteca de terceiros.

## Módulo novo

`apps/mac/Packages/Atualizacao` confere a lista, baixa e confere o pacote e guarda a versão anterior. Não depende de outro módulo do app. **Relação nova: `Casca` → `Atualizacao`**, que liga a decisão à janela. A marca de formato dos dados fica em `DadosLocais`, dona deles.

## Decisões

- **A lista é um envelope assinado** (Ed25519, do CryptoKit), no contrato [`atualizacao/v1`](../../contracts/atualizacao/v1/README.md). Traz uma série que só cresce: lista antiga, que devolveria uma versão retirada, é recusada.
- **O pacote confere por tamanho, resumo e assinatura** antes de qualquer coisa abri-lo.
- **Só HTTPS, no domínio do endereço compilado,** também no redirecionamento. Sem endereço ou sem chave pública na compilação, o app não procura nada. A chave real ainda não existe: `chaveDasVersoes` está vazia em `apps/mac/identidade.json`.
- **O app não troca o próprio arquivo.** Isolado pelo macOS, ele não grava em Aplicativos: abre a imagem de disco e encerra, e a pessoa arrasta o app. Trocar sozinho exigiria sair do isolamento ou um serviço privilegiado.
- **Nada é aberto com envio ou saída em andamento,** com arquivo do Drive por enviar ou com a fila da conta ilegível. A conferência se repete depois do download.
- **A versão em uso é copiada antes,** e a nova só apaga a cópia depois de abrir e ler os dados. Não lendo, avisa e mostra onde ela está.
- **O app não volta sozinho:** só oferece versão maior. Retirar uma versão é publicar a lista apontando a anterior, e quem já está na defeituosa recebe o conserto como versão maior.
- **Voltar à mão abre os mesmos dados enquanto o formato não muda.** A pasta leva a marca do formato; uma versão anterior diante de formato mais novo avisa e encerra sem tocar em nada. Quem mudar o formato sobe `FormatoDosDados.atual`.
- **Canal de teste** desligado até a pessoa ligar no menu.

## Limites

- Instalar ainda pede o gesto de arrastar.
- A versão 0.1.0 instalada hoje não lê a marca de formato nem procura versão: a proteção vale desta versão em diante.
- Abrir a imagem de disco a partir do app isolado, a assinatura com certificado e a notarização **não foram medidos**: dependem de um app de verdade, da conta da Apple e de um Mac limpo.
