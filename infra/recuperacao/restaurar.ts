/**
 * Restaura um acervo em um lugar descartável e diz o que voltou e o que falta: banco e arquivos
 * do mesmo ponto, cada arquivo conferido pelo resumo guardado, exclusões reaplicadas antes de o
 * serviço poder conectar. O relatório leva só horas, contagens e identificadores.
 *
 * `node infra/recuperacao/restaurar.ts --alvo recuperacao-ensaio --acervo <pasta>
 *    --chave <arquivo> --origem <identidade> [--ponto <número>] [--aceitar-atraso <frase>]
 *    [--aceitar-faltas] [--saida <arquivo>]`
 *
 * O banco sobe em um contêiner próprio, removido no fim, e os arquivos voltam para o
 * armazenamento de faz de conta. Sai 0 com tudo conferido, 1 com alguma falta e 2 recusado.
 */
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { AlvoRecusado, exigirAlvo } from "./alvo.ts";
import { ambienteDeEnsaio, contextoDoEnsaio } from "./ambiente.ts";
import { criarArmazem, ObjetoIlegivel } from "./armazem.ts";
import { FalhaDaRecuperacao } from "./diagnostico.ts";
import { ListaDeExclusoesIlegivel } from "./exclusoes.ts";
import { CopiaRecusada, IDADE_MAXIMA_MINUTOS, restaurar } from "./restauracao.ts";
import { criarArmazenamentoSimulado } from "./simulado.ts";

/** Fora das portas do ensaio e das do ambiente de uso. */
const PORTA = "55053";

function lerComando() {
  const { values } = parseArgs({
    options: {
      alvo: { type: "string" },
      acervo: { type: "string" },
      chave: { type: "string" },
      origem: { type: "string" },
      ponto: { type: "string" },
      "aceitar-atraso": { type: "string" },
      "aceitar-faltas": { type: "boolean", default: false },
      saida: { type: "string" },
    },
  });
  const alvo = exigirAlvo(values.alvo, process.env);
  const { acervo, chave, origem } = values;
  if (!acervo || !chave || !origem) {
    throw new AlvoRecusado(
      "Recusado: informe --acervo, --chave e --origem. A chave e a identidade ficam fora do acervo.",
    );
  }
  const ponto = values.ponto === undefined ? undefined : Number(values.ponto);
  if (ponto !== undefined && !(Number.isSafeInteger(ponto) && ponto > 0)) {
    throw new AlvoRecusado("Recusado: o ponto é um número inteiro a partir de 1.");
  }
  // Abrir o destino cria as travas dele: pasta errada não pode virar um acervo vazio.
  if (!statSync(acervo, { throwIfNoEntry: false })?.isDirectory()) {
    throw new AlvoRecusado("Recusado: a pasta do acervo não existe.");
  }
  let bytes: Buffer;
  try {
    bytes = Buffer.from(readFileSync(chave, "utf8").trim(), "base64");
  } catch {
    throw new AlvoRecusado("Recusado: o arquivo da chave não pôde ser lido.");
  }
  if (bytes.length !== 32) {
    throw new AlvoRecusado("Recusado: o arquivo da chave guarda 32 bytes em base64.");
  }
  return { ...values, alvo, acervo, origem, ponto, chave: bytes };
}

async function roteiro(comando: ReturnType<typeof lerComando>) {
  const inicio = performance.now();
  const armazem = criarArmazem({
    pasta: comando.acervo,
    chave: comando.chave,
    origem: comando.origem,
  });
  const destino = ambienteDeEnsaio(contextoDoEnsaio(), `${comando.alvo}-restaurado`, PORTA);
  destino.exigirLivre();
  const interromper = () => {
    try {
      destino.apagar();
    } finally {
      process.exit(130);
    }
  };
  process.once("SIGINT", interromper);
  process.once("SIGTERM", interromper);
  try {
    let ambienteMs = 0;
    const volta = await restaurar({
      armazem,
      armazenamento: criarArmazenamentoSimulado(),
      agora: () => new Date(),
      async destino() {
        const antes = performance.now();
        const { servidor } = await destino.novo();
        ambienteMs = Math.round(performance.now() - antes);
        return servidor;
      },
      aceitarFaltas: comando["aceitar-faltas"],
      ...(comando.ponto === undefined ? {} : { ponto: comando.ponto }),
      ...(comando["aceitar-atraso"] ? { aceitarAtraso: comando["aceitar-atraso"] } : {}),
    });
    const faltas = volta.arquivos.linhasSemArquivo + volta.referencias.semConteudo;
    return {
      conferido: faltas === 0,
      ...volta,
      dentroDos60Minutos: volta.idadeMinutos <= IDADE_MAXIMA_MINUTOS,
      etapasMs: { ambiente: ambienteMs, ...volta.etapasMs },
      duracaoTotalMs: Math.round(performance.now() - inicio),
    };
  } finally {
    process.off("SIGINT", interromper);
    process.off("SIGTERM", interromper);
    destino.apagar();
  }
}

try {
  const comando = lerComando();
  const relatorio = await roteiro(comando);
  const texto = `${JSON.stringify(relatorio, null, 2)}\n`;
  if (comando.saida) writeFileSync(comando.saida, texto);
  process.stdout.write(texto);
  process.exitCode = relatorio.conferido ? 0 : 1;
} catch (erro) {
  // As mensagens destas recusas levam só números e nomes internos do acervo.
  const recusas = [AlvoRecusado, CopiaRecusada, ListaDeExclusoesIlegivel, ObjetoIlegivel];
  if (recusas.some((recusa) => erro instanceof recusa)) {
    process.stderr.write(`${(erro as Error).message}\n`);
    process.exitCode = 2;
  } else {
    const falha =
      erro instanceof FalhaDaRecuperacao
        ? erro
        : new FalhaDaRecuperacao("restaurar", "FALHA_LOCAL");
    process.stderr.write(`${falha.message}\n`);
    process.exitCode = 1;
  }
}
