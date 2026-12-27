/**
 * O ensaio de recuperação, em um comando: apaga o ambiente de ensaio, monta uma origem
 * sintética com banco e arquivos, copia, provoca uma falha, restaura em um ambiente novo e
 * compara com o esperado.
 *
 * `node infra/recuperacao/ensaio.ts --alvo recuperacao-ensaio [--falha <nome>] [--saida <arquivo>]`
 *
 * Falhas: perda-do-projeto (a padrão), arquivo-corrompido, registro-removido, rotina-parada.
 * O relógio da cópia é de mentira: as cópias são marcadas 12h00, 12h30 e 13h00, e a falha tem
 * a hora dela. Sai 0 com tudo conferido, 1 com alguma conferência falha e 2 recusado.
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { criarBase } from "../banco/local.ts";
import { semear } from "../banco/sementes.ts";
import { AlvoRecusado, exigirAlvo } from "./alvo.ts";
import { ambienteDeEnsaio, contextoDoEnsaio } from "./ambiente.ts";
import { criarArmazem } from "./armazem.ts";
import { ACESSOS_DESCARTADOS_NA_RESTAURACAO, MUDADAS_NA_RESTAURACAO } from "./catalogo.ts";
import { copiar } from "./copia.ts";
import { FalhaDaRecuperacao } from "./diagnostico.ts";
import { registrarExclusao } from "./exclusoes.ts";
import { CabecaMudou } from "./ponto.ts";
import { CopiaRecusada, restaurar } from "./restauracao.ts";
import { type Resumo, resumoDoBanco } from "./resumo.ts";
import { instalarCaptura } from "./servidor.ts";
import { criarArmazenamentoSimulado } from "./simulado.ts";
import * as sintetico from "./sinteticos.ts";

const FALHAS = ["perda-do-projeto", "arquivo-corrompido", "registro-removido", "rotina-parada"];
/** Tarefas de um quilobyte na origem, se `--tarefas` não disser outra coisa. */
const TAREFAS = "3000";
const hora = (hhmm: string) => new Date(`2026-03-16T${hhmm}:00Z`);
const desde = (inicio: number) => Math.round(performance.now() - inicio);

function lerComando() {
  const { values } = parseArgs({
    options: {
      alvo: { type: "string" },
      falha: { type: "string", default: "perda-do-projeto" },
      tarefas: { type: "string", default: TAREFAS },
      saida: { type: "string" },
      "aceitar-atraso": { type: "string" },
    },
  });
  const alvo = exigirAlvo(values.alvo, process.env);
  if (!FALHAS.includes(values.falha)) {
    throw new AlvoRecusado(`Recusado: a falha é uma destas: ${FALHAS.join(", ")}.`);
  }
  return { ...values, alvo, tarefas: Number(values.tarefas) };
}

const conferencias: { confere: string; ok: boolean }[] = [];
const conferir = (confere: string, ok: boolean) => void conferencias.push({ confere, ok });

/** Compara tabela por tabela e diz quais diferem. */
function comparar(obtido: Resumo, esperado: Resumo, fora: string[] = []) {
  conferir(
    "nenhuma sessão, token ou código voltou",
    ACESSOS_DESCARTADOS_NA_RESTAURACAO.every((t) => obtido[t]?.linhas === 0),
  );
  conferir(
    "a época do diário é nova",
    MUDADAS_NA_RESTAURACAO.every((t) => obtido[t]?.conteudo !== esperado[t]?.conteudo),
  );
  const tabelas = Object.keys({ ...esperado, ...obtido }).filter(
    (t) =>
      !ACESSOS_DESCARTADOS_NA_RESTAURACAO.includes(t) &&
      !MUDADAS_NA_RESTAURACAO.includes(t) &&
      !fora.includes(t),
  );
  const diferentes = tabelas.filter(
    (t) => JSON.stringify(obtido[t]) !== JSON.stringify(esperado[t]),
  );
  conferir(
    `${tabelas.length} tabelas iguais ao esperado, linha a linha${diferentes.length ? `; diferem: ${diferentes.join(", ")}` : ""}`,
    diferentes.length === 0,
  );
}

type Armazenamento = ReturnType<typeof criarArmazenamentoSimulado>;

/** Lê cada arquivo citado por uma linha restaurada e confere o conteúdo com o da linha. */
async function arquivosDasLinhas(
  servidor: Parameters<typeof sintetico.sql>[0],
  armazenamento: Armazenamento,
) {
  const linhas = await sintetico.sql<{ chave: string; resumo: string }>(
    servidor,
    `SELECT final_key AS chave, encode(stored_sha256, 'hex') AS resumo
       FROM stored_versions WHERE status = 'ready'`,
  );
  let iguais = 0;
  for (const { chave, resumo } of linhas) {
    const corpo = await armazenamento.ler(chave);
    if (!corpo) continue;
    const bytes = Buffer.from(await new Response(corpo).arrayBuffer());
    if (createHash("sha256").update(bytes).digest("hex") === resumo) iguais += 1;
  }
  return { linhas: linhas.length, iguais };
}

/** Altera o último byte de um objeto do destino, como um disco com defeito. */
function estragar(arquivo: string) {
  const bytes = readFileSync(arquivo);
  bytes[bytes.length - 1] = (bytes[bytes.length - 1] as number) ^ 1;
  writeFileSync(arquivo, bytes);
}

async function ensaiar({
  alvo,
  falha,
  tarefas,
  "aceitar-atraso": aceitarAtraso,
}: ReturnType<typeof lerComando>) {
  const contexto = contextoDoEnsaio();
  const principal = ambienteDeEnsaio(contexto, `${alvo}-principal`, "55051");
  const destino = ambienteDeEnsaio(contexto, `${alvo}-destino`, "55052");
  principal.exigirLivre();
  destino.exigirLivre();
  const pasta = mkdtempSync(join(tmpdir(), "recuperacao-ensaio-"));
  // A chave fica só neste processo, e a pasta do destino nunca a vê.
  const armazem = criarArmazem({ pasta, chave: randomBytes(32) });
  const limpar = () => {
    try {
      principal.apagar();
    } finally {
      try {
        destino.apagar();
      } finally {
        rmSync(pasta, { recursive: true, force: true });
      }
    }
  };
  const interromper = () => {
    try {
      limpar();
    } finally {
      process.exit(130);
    }
  };
  process.once("SIGINT", interromper);
  process.once("SIGTERM", interromper);

  try {
    const origem = await principal.novo();
    const oficina = (await destino.novo()).servidor;
    await criarBase(origem.administrador, origem.banco.banco);
    await instalarCaptura(origem.servidor);
    await semear({ ...origem.banco, usuario: "app_service" });
    await sintetico.volume(origem.servidor, tarefas);
    const [a, b] = (await sintetico.titulares(origem.servidor)) as [string, string];
    const cliente = await sintetico.aparelho(origem.servidor, a);
    const arquivos = criarArmazenamentoSimulado();
    const enviar = (email: string, nome: string) =>
      sintetico.enviarArquivo(origem.banco, arquivos, { email, conteudo: sintetico.pdf(nome) });
    const contrato = await enviar("a@exemplo.invalid", "contrato");
    await enviar("b@exemplo.invalid", "recibo");
    // Uma sessão aberta antes das cópias: não pode valer depois de voltar.
    const segredo = randomBytes(32).toString("hex");
    const cookie = await sintetico.entrar(origem.banco, "a@exemplo.invalid", segredo);

    const escrever = (titulo: string) =>
      sintetico.sql(origem.servidor, sintetico.NOVA_TAREFA, [titulo]);
    const copia = (hhmm: string) =>
      copiar({
        origem: origem.servidor,
        oficina,
        armazem,
        armazenamento: arquivos,
        agora: () => hora(hhmm),
      });
    const copias = [await copia("12:00")];
    await escrever("antes das 12h30");
    await sintetico.sql(
      origem.servidor,
      "UPDATE tasks SET title = 'editada', version = version + 1 WHERE title = 'volume 1'",
    );
    await sintetico.sql(origem.servidor, "DELETE FROM tasks WHERE title = 'volume 2'");
    copias.push(await copia("12:30"));
    const as1230 = await resumoDoBanco(origem.servidor);
    await escrever("antes das 13h");
    await enviar("a@exemplo.invalid", "foto");
    copias.push(await copia("13:00"));
    const as1300 = await resumoDoBanco(origem.servidor);

    /** Restaura em um ambiente novo, e mede o tempo fora do ar desde o ambiente vazio. */
    let foraDoAr = { ambienteNovoMs: 0, restauracaoMs: 0 };
    const voltar = async (
      instante: Date,
      mais: { ponto?: number; aceitarAtraso?: string; aceitarFaltas?: boolean } = {},
    ) => {
      const inicio = performance.now();
      let ambienteNovoMs = 0;
      let novo: Awaited<ReturnType<typeof destino.novo>> | undefined;
      const armazenamento = criarArmazenamentoSimulado();
      const resultado = await restaurar({
        armazem,
        async destino() {
          const comeco = performance.now();
          novo = await destino.novo();
          ambienteNovoMs = desde(comeco);
          return novo.servidor;
        },
        armazenamento,
        agora: () => instante,
        ...mais,
      });
      if (!novo) throw new Error("A restauração não criou o destino.");
      foraDoAr = { ambienteNovoMs, restauracaoMs: desde(inicio) - ambienteNovoMs };
      return { ...resultado, novo, armazenamento };
    };
    const recusa = async (instante: Date, mais: { ponto?: number } = {}) => {
      try {
        await voltar(instante, mais);
      } catch (erro) {
        if (erro instanceof CopiaRecusada) return erro.message;
        throw erro;
      }
      return null;
    };
    const entraAConta = (banco: Parameters<typeof sintetico.entrar>[0], email: string) =>
      sintetico.entrar(banco, email).then(
        () => true,
        () => false,
      );

    let recusado: string | null = null;
    let volta: Awaited<ReturnType<typeof voltar>>;
    let esperado: Resumo;
    let fora: string[] = [];
    let perdidas: number;
    let arquivosPerdidos = 0;
    /** Quantas linhas de arquivo o restaurado deve ter, e em quantas falta o conteúdo. */
    let linhasDeArquivo = 3;
    let semConteudo = 0;

    if (falha === "perda-do-projeto") {
      // Depois da última cópia: exclusões e revogações, anotadas fora do banco.
      const [tarefa] = await sintetico.sql<{ id: string; version: string }>(
        origem.servidor,
        "DELETE FROM tasks WHERE title = 'Enviar proposta' RETURNING id, version::text",
      );
      const sessoes = await sintetico.encerrarSessoes(origem.servidor, a);
      await sintetico.revogar(origem.servidor, cliente);
      await sintetico.excluirConta(origem.servidor, b);
      linhasDeArquivo = 2;
      for (const exclusao of [
        {
          kind: "record",
          table: "tasks",
          owner_id: a,
          id: tarefa?.id as string,
          version: tarefa?.version as string,
        },
        ...sessoes.map((id) => ({ kind: "session", session_id: id }) as const),
        { kind: "device", owner_id: a, client_id: cliente },
        { kind: "account", owner_id: b },
      ] as const) {
        await registrarExclusao(armazem, exclusao, hora("13:20"));
      }
      esperado = await resumoDoBanco(origem.servidor);
      // A revogação muda a geração e o instante da concessão, e a exclusão põe as chaves na
      // fila de remoção com o instante em que foi feita.
      fora = ["identity.authorized_client", "storage_private.removal_queue"];
      await escrever("depois da última cópia");
      await enviar("a@exemplo.invalid", "enviado depois da última cópia");
      perdidas = 1;
      arquivosPerdidos = 1;
      principal.apagar();
      volta = await voltar(hora("14:00"));
      // Antes de testar o login, que grava uma sessão nova.
      comparar(await resumoDoBanco(volta.novo.servidor, "destino"), esperado, fora);
      const [restam] = await sintetico.sql<Record<string, number>>(
        volta.novo.servidor,
        `SELECT (SELECT count(*) FROM tasks WHERE title = 'Enviar proposta')::int AS tarefa,
                (SELECT count(*) FROM identity."user" WHERE id = '${b}')::int
                  + (SELECT count(*) FROM tasks WHERE owner_id = '${b}')::int AS conta,
                (SELECT count(*) FROM identity.session WHERE "userId" = '${a}')::int AS sessoes,
                (SELECT count(*) FROM identity.authorized_client WHERE revoked_at IS NULL)::int AS aparelhos,
                (SELECT count(*) FROM identity.approved_client_capability)::int
                  + (SELECT count(*) FROM identity."oauthRefreshToken")::int AS aceites_e_tokens`,
      );
      conferir(
        "tarefa, conta, sessões, aparelho, aceites e tokens retirados não reaparecem",
        Object.values(restam ?? {}).every((n) => n === 0),
      );
      conferir(
        "o arquivo da conta excluída não voltou ao armazenamento",
        (await volta.armazenamento.listar()).length === 2,
      );
      conferir(
        "a conta excluída não entra",
        !(await entraAConta(volta.novo.banco, "b@exemplo.invalid")),
      );
    } else {
      if (falha === "arquivo-corrompido") {
        estragar(join(pasta, armazem.listar("trechos/").at(-1) as string));
        recusado = await recusa(hora("13:20"));
        conferir("o ponto com o trecho alterado é recusado", recusado !== null);
        // O ponto anterior serve ao banco, mas um arquivo guardado também está estragado.
        const [linha] = await sintetico.sql<{ chave: string }>(
          origem.servidor,
          "SELECT current_key AS chave FROM stored_objects WHERE id = $1",
          [contrato.objeto],
        );
        estragar(join(pasta, "arquivos", linha?.chave as string));
        const semArquivo = await recusa(hora("13:20"), { ponto: 2 });
        conferir(
          "o ponto com um arquivo alterado é recusado e a linha é contada",
          semArquivo?.includes("1 linha(s) sem arquivo") === true,
        );
        volta = await voltar(hora("13:20"), { ponto: 2, aceitarFaltas: true });
        esperado = as1230;
        perdidas = 1;
        arquivosPerdidos = 2;
        // No ponto das 12h30 há duas linhas, e uma ficou sem conteúdo.
        linhasDeArquivo = 1;
        semConteudo = 1;
      } else if (falha === "registro-removido") {
        // Apagado direto no banco, sem passar pelo produto, e a cópia seguinte leva o engano.
        await sintetico.sql(origem.servidor, "DELETE FROM tasks WHERE title = 'Enviar proposta'");
        const [antes] = await sintetico.sql<{ chave: string }>(
          origem.servidor,
          "SELECT current_key AS chave FROM stored_objects WHERE id = $1",
          [contrato.objeto],
        );
        arquivos.perder(antes?.chave as string);
        copias.push(await copia("13:30"));
        volta = await voltar(hora("13:40"), { ponto: 3 });
        esperado = as1300;
        perdidas = 0;
        const [achada] = await sintetico.sql<{ n: number }>(
          volta.novo.servidor,
          "SELECT count(*)::int AS n FROM tasks WHERE title = 'Enviar proposta'",
        );
        conferir("o registro apagado por engano está de volta", achada?.n === 1);
        conferir(
          "o arquivo perdido na origem volta do destino",
          (await volta.armazenamento.listar()).includes(antes?.chave as string),
        );
      } else {
        await escrever("com a rotina parada");
        await enviar("a@exemplo.invalid", "enviado com a rotina parada");
        perdidas = 1;
        arquivosPerdidos = 1;
        principal.apagar();
        recusado = await recusa(hora("15:10"));
        conferir("a cópia velha é recusada", recusado?.includes("130 minutos") === true);
        volta = await voltar(hora("15:10"), aceitarAtraso ? { aceitarAtraso } : {});
        esperado = as1300;
      }
      comparar(await resumoDoBanco(volta.novo.servidor, "destino"), esperado);
      conferir(
        "a conta B entra com a mesma senha",
        await entraAConta(volta.novo.banco, "b@exemplo.invalid"),
      );
    }

    const citados = await arquivosDasLinhas(volta.novo.servidor, volta.armazenamento);
    conferir(
      `${linhasDeArquivo} linhas de arquivo, cada uma com o conteúdo dela` +
        (semConteudo ? `, menos ${semConteudo} contada como falta` : ""),
      citados.linhas === linhasDeArquivo + semConteudo &&
        citados.iguais === linhasDeArquivo &&
        volta.arquivos.linhasSemArquivo === semConteudo &&
        volta.arquivos.arquivosSemLinha === 0,
    );
    conferir(
      "uma sessão aberta antes da falha não vale mais",
      !(await sintetico.reconhece(volta.novo.banco, segredo, cookie)),
    );
    conferir(
      "a conta A entra de novo com a mesma senha",
      await entraAConta(volta.novo.banco, "a@exemplo.invalid"),
    );

    const tamanho = (prefixo: string) =>
      armazem.listar(prefixo).reduce((soma, nome) => soma + statSync(join(pasta, nome)).size, 0);
    return {
      falha,
      tarefasNaOrigem: tarefas,
      aprovado: conferencias.every((c) => c.ok),
      conferencias,
      recusaSemEscolhaExplicita: recusado,
      perdaDeDados: {
        ponto: volta.ponto,
        cobertoAte: volta.cobertoAte,
        idadeDoPontoMinutos: volta.idadeMinutos,
        dentroDos60Minutos: volta.idadeMinutos <= 60,
        gravacoesSinteticasPerdidas: perdidas,
        arquivosSinteticosPerdidos: arquivosPerdidos,
        exclusoesReaplicadas: volta.exclusoesReaplicadas,
        exclusoesSemEfeito: volta.exclusoesSemEfeito,
        arquivos: volta.arquivos,
        referencias: volta.referencias,
      },
      avisosParaQuemRestaura: volta.avisos,
      tempoForaDoAr: foraDoAr,
      conferenciaDosPontos: copias.map(({ ponto, tipo, conferencia, falhaDoTrecho }) => ({
        ponto,
        tipo,
        ...conferencia,
        falhaDoTrecho,
      })),
      bytes: {
        saidaDaOrigemPorCopia: copias.map(({ tipo, bytesDoBanco, bytesDeArquivos, mudancas }) => ({
          tipo,
          bytesDoBanco,
          bytesDeArquivos,
          mudancas,
        })),
        noDestino: {
          completas: tamanho("completas/"),
          trechos: tamanho("trechos/"),
          arquivos: tamanho("arquivos/"),
        },
      },
    };
  } finally {
    process.off("SIGINT", interromper);
    process.off("SIGTERM", interromper);
    limpar();
  }
}

try {
  const comando = lerComando();
  const resultado = await ensaiar(comando);
  const texto = `${JSON.stringify(resultado, null, 2)}\n`;
  if (comando.saida) writeFileSync(comando.saida, texto);
  process.stdout.write(texto);
  process.exitCode = resultado.aprovado ? 0 : 1;
} catch (erro) {
  if (
    erro instanceof AlvoRecusado ||
    erro instanceof CopiaRecusada ||
    erro instanceof CabecaMudou
  ) {
    process.stderr.write(`${erro.message}\n`);
    process.exitCode = 2;
  } else {
    const falha =
      erro instanceof FalhaDaRecuperacao ? erro : new FalhaDaRecuperacao("ensaio", "FALHA_LOCAL");
    process.stderr.write(`${falha.message}\n`);
    process.exitCode = 1;
  }
}
