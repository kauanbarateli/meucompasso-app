/**
 * O exercício de restauração de banco e arquivos juntos, em um comando (MC29-04, ADR 0119).
 *
 * `node infra/recuperacao/exercicio.ts --alvo recuperacao-ensaio [--tarefas 3000] [--saida <arquivo>]`
 *
 * Roda os dois cenários, cada um com origem, acervo e destino próprios: o erro de operação, em
 * que o serviço segue de pé e a cópia seguinte já leva o engano, e a perda total do projeto.
 * Sai 0 com tudo conferido, 1 com alguma conferência falha e 2 recusado. Só dado sintético, em
 * contêineres locais; o relógio da cópia é de mentira e começa às 12h00 de 16/03/2026.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { comConfigurados, MODULOS } from "../../apps/web/servidor/montagem.ts";
import { contaNoServidor } from "../../modules/conta/servidor.ts";
import { criarFinancasNoServidor } from "../../modules/financas/servidor.ts";
import { tarefasNoServidor } from "../../modules/tarefas/servidor.ts";
import type { Id } from "../../packages/base/identificadores.ts";
import type { Fuso } from "../../packages/base/tempo.ts";
import { criarSimulador, type Simulador } from "../../packages/conectores/simulador.ts";
import type { ModuloNoServidor } from "../../packages/servidor/modulo.ts";
import { criarOperacoes } from "../../packages/servidor/operacoes.ts";
import { criarExecutor } from "../../packages/servidor/trabalhos.ts";
import { semearExemplares } from "../../packages/testes/tests/exemplares.ts";
import { criarBase } from "../banco/local.ts";
import { semear } from "../banco/sementes.ts";
import { AlvoRecusado, exigirAlvo } from "./alvo.ts";
import { ambienteDeEnsaio, contextoDoEnsaio } from "./ambiente.ts";
import { type Armazem, criarArmazem } from "./armazem.ts";
import { copiar } from "./copia.ts";
import { FalhaDaRecuperacao } from "./diagnostico.ts";
import { registrarExclusao } from "./exclusoes.ts";
import {
  atividadeSoCompletou,
  conferirArquivos,
  conferirModulos,
  diasDeAtividade,
  EM_ANDAMENTO,
  listaDeVersoes,
  restosDaConta,
  retratoDaConta,
} from "./exercicio-conferencia.ts";
import { conferirNaVolta, importarNaOrigem } from "./exercicio-extrato.ts";
import { criarMacDoExercicio, ids, relogio, servicoSobre } from "./exercicio-mac.ts";
import { CabecaMudou } from "./ponto.ts";
import { CopiaRecusada, IDADE_MAXIMA_MINUTOS, restaurar } from "./restauracao.ts";
import { instalarCaptura, type Servidor } from "./servidor.ts";
import { criarArmazenamentoSimulado } from "./simulado.ts";
import * as sintetico from "./sinteticos.ts";

const CENARIOS = ["erro-de-operacao", "perda-do-projeto"] as const;
type Cenario = (typeof CENARIOS)[number];
/** De quanto em quanto tempo o exercício se repete, além de antes de abrir ao público. */
const REPETIR_EM_DIAS = 90;
const A = "a@exemplo.invalid";
const B = "b@exemplo.invalid";
const hora = (hhmm: string) => new Date(`2026-03-16T${hhmm}:00Z`);
const desde = (inicio: number) => Math.round(performance.now() - inicio);

type Ambiente = ReturnType<typeof ambienteDeEnsaio>;

const contar = async (servidor: Servidor, texto: string, valores: unknown[] = []) =>
  (await sintetico.sql<{ n: number }>(servidor, texto, valores))[0]?.n ?? -1;

const epoca = async (servidor: Servidor) =>
  (await sintetico.sql<{ epoch: string }>(servidor, "SELECT epoch FROM sync_meta.journal_epoch"))[0]
    ?.epoch;

/**
 * Os exemplares simulam processos no meio do caminho. Aqui eles ficam na conta que será
 * excluída: a que sobrevive precisa entrar e não pode ter uma exclusão marcada por engano.
 */
async function aquietar(servidor: Servidor, excluida: string) {
  for (const [tabela, coluna] of EM_ANDAMENTO) {
    await sintetico.sql(servidor, `UPDATE ${tabela} SET ${coluna} = $1`, [excluida]);
  }
}

/** Um aviso já vencido com o e-mail ainda por sair, como o que a falha pega no meio. */
async function avisoPorSair(servidor: Servidor, titular: string) {
  await sintetico.sql(
    servidor,
    `INSERT INTO notice_types (owner_id, id, item_type, enabled, email_enabled, changed_at,
       changed_channel)
     VALUES ($1, gen_random_uuid(), 'contaapagar', true, true, now(), 'web')`,
    [titular],
  );
  await sintetico.sql(
    servidor,
    `INSERT INTO notices (owner_id, id, item_type, item_id, mark, due_at, rang_at, email_pending,
       email_requested, created_at, changed_at, changed_channel)
     VALUES ($1, gen_random_uuid(), 'contaapagar', gen_random_uuid(), '2026-03-16T08:00|na_hora',
             '2026-03-16T11:00:00Z', '2026-03-16T11:00:00Z', true, true, now(), now(), 'web')`,
    [titular],
  );
}

const operacoesCom = (externo: Simulador, chave: string, banco: () => CriadorDeTransacao) =>
  criarOperacoes({
    banco: { comoPessoa: (titular, trabalho) => banco().comoPessoa(titular, trabalho) },
    conectores: [externo],
    chave,
    ids,
  });
type CriadorDeTransacao = ReturnType<typeof servicoSobre>["banco"];

const executorSobre = (
  banco: CriadorDeTransacao,
  chave: string,
  modulos: readonly ModuloNoServidor[],
  mais: Partial<Parameters<typeof criarExecutor>[0]> = {},
) =>
  criarExecutor({
    banco,
    conta: contaNoServidor,
    modulos,
    relogio,
    ids,
    chave,
    registrar: () => {},
    ...mais,
  });

/**
 * Os exemplares e o volume caem na conta de menor identificador, e as contas sintéticas ganham
 * identificador aleatório. A que sobrevive é a A: se ela não sair na frente, a origem é refeita.
 */
async function origemComANaFrente(principal: Ambiente) {
  for (let tentativa = 0; tentativa < 20; tentativa += 1) {
    const origem = await principal.novo();
    await criarBase(origem.administrador, origem.banco.banco);
    await instalarCaptura(origem.servidor);
    await semear({ ...origem.banco, usuario: "app_service" });
    const [a] = await sintetico.titulares(origem.servidor);
    const [primeira] = await sintetico.sql<{ owner_id: string }>(
      origem.servidor,
      "SELECT owner_id FROM accounts ORDER BY owner_id LIMIT 1",
    );
    if (primeira?.owner_id === a) return origem;
  }
  throw new Error("Não saiu uma origem com a conta A na frente.");
}

async function ensaiarCenario(
  cenario: Cenario,
  {
    principal,
    destino,
    armazem,
    tarefas,
  }: { principal: Ambiente; destino: Ambiente; armazem: Armazem; tarefas: number },
) {
  const conferencias: { confere: string; ok: boolean }[] = [];
  const conferir = (confere: string, ok: boolean) => void conferencias.push({ confere, ok });
  const fechar: (() => Promise<unknown>)[] = [];
  const chave = randomBytes(32).toString("hex");

  try {
    // --- A origem, com uma linha em cada tabela ---
    const origem = await origemComANaFrente(principal);
    const oficina = (await destino.novo()).servidor;
    await sintetico.volume(origem.servidor, tarefas);
    const [a, b] = (await sintetico.titulares(origem.servidor)) as [string, string];
    const cliente = await sintetico.aparelho(origem.servidor, a);
    const arquivos = criarArmazenamentoSimulado();
    const enviar = (email: string, nome: string) =>
      sintetico.enviarArquivo(origem.banco, arquivos, { email, conteudo: sintetico.pdf(nome) });
    await enviar(A, "contrato");
    await enviar(B, "recibo");
    await sintetico.semearDriveELivro(origem.banco, { email: A, titular: a });
    await sintetico.semearAgenda(origem.banco, { email: A, titular: a });
    await semearExemplares((texto, valores) => sintetico.sql(origem.servidor, texto, valores), a);
    await aquietar(origem.servidor, b);
    await avisoPorSair(origem.servidor, a);
    const cookieAntigo = await sintetico.entrar(origem.banco, A, chave);

    // Uma ação em serviço externo, proposta e confirmada pelo caminho do produto.
    const externo = criarSimulador();
    const operacoes = operacoesCom(externo, chave, () => servico.banco);
    const servico = servicoSobre(
      origem.banco,
      [contaNoServidor, tarefasNoServidor, criarFinancasNoServidor({ ids }), operacoes.modulo],
      chave,
    );
    fechar.push(servico.fechar);
    const sessao = await servico.entrar(A, a);
    const extrato = await importarNaOrigem(sessao, origem.servidor, a);
    const operacao = ids.novo();
    await servico.banco.comoPessoa(a as Id, (banco) =>
      operacoes.propor(
        { banco, titular: a as Id, fuso: "UTC" as Fuso, agora: relogio.agora() },
        {
          id: operacao,
          tipo: "tarefa.alterar",
          provedor: "simulador",
          conta: ids.novo(),
          conteudo: {
            service: "Simulador",
            title: "Revisar o texto sintético",
            action: "Concluir",
            account: "conta.sintetica@exemplo.invalid",
            target: "tarefa-externa-1",
            destination: "Tarefa sintética, lista Exemplo",
            changes: [{ field: "Status", before: "Aberta", after: "Concluída" }],
            consequence: "Quem acompanha a tarefa é avisado.",
            undoable: false,
            observed_version: "1",
          },
        },
      ),
    );
    const { data: vista } = await sessao.chamar<{
      data: { version: number; seal: string | null };
    }>(`/api/v1/consultas/detalheDaOperacao?id=${operacao}`);
    const confirmacao = await sessao.chamar<{ receipt?: { result: string } }>("/api/v1/comandos", {
      contract: "sync/v1",
      command: "confirmarOperacao",
      operation_id: ids.novo(),
      entity_id: operacao,
      observed_version: vista.version,
      after: null,
      created_at: relogio.agora(),
      changes: {
        status: { seen: "proposed", next: "confirmed" },
        seal: { seen: vista.seal, next: vista.seal },
        expired: { seen: false, next: false },
      },
    });
    if (confirmacao.receipt?.result !== "applied") throw new Error("Ação externa sem confirmar.");

    // --- As cópias, e o Mac em dia antes da última ---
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
    await copia("12:00");
    await escrever("antes das 12h30");
    await copia("12:30");
    await escrever("antes das 13h");
    await enviar(A, "foto");
    const mac = criarMacDoExercicio(sessao);
    await mac.motor.sincronizar();
    const ultima = await copia("13:00");
    const noPonto = await retratoDaConta(origem.servidor, a);
    const atividadeNoPonto = await diasDeAtividade(origem.servidor, a);
    const versoes = await listaDeVersoes(origem.servidor);
    const epocaNoPonto = await epoca(origem.servidor);

    // --- Depois da última cópia boa ---
    // O Mac manda um comando, o servidor grava e a rede cai antes de o aparelho receber.
    const enviada = await mac.criarTarefa("enviada antes da falha");
    mac.perderARedeDepoisDeEnviar();
    await mac.motor.sincronizar();
    await mac.criarTarefa("esperando na fila");
    const proposta = (await mac.motor.visao()).registros.find(
      (r) => r.type === "tarefa" && r.fields.title === "Enviar proposta",
    );
    if (!proposta) throw new Error("A cópia do Mac não trouxe a tarefa.");
    await mac.motor.registrar({
      command: "editarTarefa",
      entityId: proposta.entity_id,
      visto: proposta,
      changes: { title: "Enviar proposta, editada sem rede" },
    });
    const naFila = (await mac.motor.visao()).pendencias.length;
    // A ação confirmada sai de verdade, depois da cópia.
    await executorSobre(servico.banco, chave, [contaNoServidor, operacoes.modulo]).executar();
    conferir("a ação externa confirmada saiu uma vez na origem", externo.chamadas.length === 1);

    // A pessoa B pede a exclusão, o prazo vence e o serviço exclui, anotando fora do banco.
    await sintetico.sql(origem.servidor, "DELETE FROM account_erasures");
    await sintetico.sql(
      origem.servidor,
      `UPDATE accounts SET deletion_requested_at = '2020-01-01', deletion_due_at = '2020-01-08'
        WHERE owner_id = $1`,
      [b],
    );
    const exclusao = executorSobre(servico.banco, chave, MODULOS, {
      armazenamento: arquivos,
      registroDeExclusoes: {
        registrar: (anotacao) => registrarExclusao(armazem, anotacao, hora("13:05")),
      },
    });
    const aindaExiste = () =>
      contar(origem.servidor, "SELECT count(*)::int AS n FROM accounts WHERE owner_id = $1", [b]);
    // Conta vencida só é apagada na visita do agendador (LG-02): é ela que o exercício faz.
    const visita = () =>
      exclusao.atender(
        new Request("http://localhost:3000/api/trabalhos", {
          headers: { authorization: `Bearer ${chave}` },
        }),
        chave,
      );
    for (let passo = 0; passo < 5 && (await aindaExiste()); passo += 1) await visita();
    conferir("o serviço excluiu a conta B na origem", (await aindaExiste()) === 0);
    // A revogação do aparelho ainda não é anotada pelo serviço: o exercício anota.
    await sintetico.revogar(origem.servidor, cliente);
    await registrarExclusao(
      armazem,
      { kind: "device", owner_id: a, client_id: cliente },
      hora("13:06"),
    );
    await enviar(A, "enviado depois da última cópia");

    // --- A falha ---
    let armazenamento = arquivos;
    let momento = hora("14:00");
    let ponto: number | undefined;
    if (cenario === "erro-de-operacao") {
      // Um comando errado apaga em massa, e a rotina copia o engano meia hora depois.
      await sintetico.sql(
        origem.servidor,
        `DELETE FROM tasks t WHERE t.owner_id = $1 AND t.title LIKE 'volume %'
            AND NOT EXISTS (SELECT 1 FROM project_tasks p WHERE p.owner_id = t.owner_id AND p.task_id = t.id)
            AND NOT EXISTS (SELECT 1 FROM task_positions o WHERE o.owner_id = t.owner_id AND o.task_id = t.id)`,
        [a],
      );
      await copia("13:30");
      momento = hora("13:40");
      ponto = ultima.ponto;
    } else {
      principal.apagar();
      armazenamento = criarArmazenamentoSimulado();
    }

    // --- A volta, em ambiente novo ---
    const inicioDaVolta = performance.now();
    let ambienteNovoMs = 0;
    let novo: Awaited<ReturnType<Ambiente["novo"]>> | undefined;
    const volta = await restaurar({
      armazem,
      async destino() {
        const comeco = performance.now();
        novo = await destino.novo();
        ambienteNovoMs = desde(comeco);
        return novo.servidor;
      },
      armazenamento,
      agora: () => momento,
      ...(ponto !== undefined && { ponto }),
    });
    if (!novo) throw new Error("A restauração não criou o destino.");
    const restauracaoMs = desde(inicioDaVolta) - ambienteNovoMs;

    // --- A conferência, antes de qualquer pessoa entrar ---
    const inicioDaConferencia = performance.now();
    conferir(
      `o ponto tem ${volta.idadeMinutos} minutos, no máximo ${IDADE_MAXIMA_MINUTOS}`,
      volta.idadeMinutos <= IDADE_MAXIMA_MINUTOS && volta.ponto === ultima.ponto,
    );
    conferir("a época do diário é nova", (await epoca(novo.servidor)) !== epocaNoPonto);
    const restos = await restosDaConta(novo.servidor, b);
    conferir(
      `nada da conta excluída depois da cópia voltou${restos.length ? `; restam ${restos.join(", ")}` : ""}`,
      restos.length === 0,
    );
    const arquivosDeB = versoes.filter((v) => v.titular === b).map((v) => v.chave);
    if (cenario === "perda-do-projeto") {
      const repostos = await armazenamento.listar();
      conferir(
        "nenhum arquivo da conta excluída foi reposto no armazenamento",
        arquivosDeB.every((chave) => !repostos.includes(chave)),
      );
    }
    const modulos = conferirModulos(noPonto, await retratoDaConta(novo.servidor, a));
    const divergentes = modulos.filter((m) => m.diferentes.length);
    conferir(
      `${modulos.length} módulos registrados iguais ao ponto` +
        (divergentes.length
          ? `; diferem: ${divergentes.map((m) => `${m.modulo} (${m.diferentes.join(", ")})`).join("; ")}`
          : ""),
      divergentes.length === 0,
    );
    conferir(
      "a atividade do ponto continua lá, e só ganhou o que os recibos da conta dizem",
      await atividadeSoCompletou(novo.servidor, a, atividadeNoPonto),
    );
    const semExemplar = modulos.flatMap((m) => m.semExemplar);
    conferir(
      `cada tabela de módulo tinha linha no ponto${semExemplar.length ? `; vazias: ${semExemplar.join(", ")}` : ""}`,
      semExemplar.length === 0,
    );
    const conferidos = await conferirArquivos(
      versoes.filter((v) => v.titular !== b),
      novo.servidor,
      armazenamento,
    );
    conferir(
      `${conferidos.presentes} de ${conferidos.esperados} arquivos da lista de versões presentes`,
      conferidos.faltando.length === 0 && volta.arquivos.linhasSemArquivo === 0,
    );
    const falas = await contar(
      novo.servidor,
      "SELECT count(*)::int AS n FROM meeting_search_entries",
    );
    const aRefazer = await contar(
      novo.servidor,
      `SELECT count(*)::int AS n FROM drive_transcripts t WHERE t.owner_id = $1 AND NOT EXISTS (
         SELECT 1 FROM jobs j WHERE j.owner_id = t.owner_id AND j.kind = 'reunioes'
            AND j.entity_type = 'transcricao' AND j.entity_id = t.id AND j.status = 'pending')`,
      [a],
    );
    conferir(
      "o índice de falas das reuniões saiu, e cada transcrição ficou na fila para refazê-lo",
      falas === 0 && aRefazer === 0,
    );
    const porSair = await contar(
      novo.servidor,
      `SELECT ((SELECT count(*) FROM notices WHERE email_pending)
             + (SELECT count(*) FROM identity.email_outbox))::int AS n`,
    );
    conferir("nenhum e-mail ficou para sair", porSair === 0 && volta.correiosCalados >= 1);
    conferir(
      "o aparelho revogado depois da cópia continua revogado",
      (await contar(
        novo.servidor,
        `SELECT count(*)::int AS n FROM identity.authorized_client
          WHERE client_id = $1 AND revoked_at IS NULL`,
        [cliente],
      )) === 0,
    );
    conferir(
      "a sessão aberta antes da falha não vale mais",
      !(await sintetico.reconhece(novo.banco, chave, cookieAntigo)),
    );

    // A fila roda na base restaurada, com um provedor que anota qualquer chamada.
    const depois = criarSimulador();
    const operacoesDepois = operacoesCom(depois, chave, () => restaurado.banco);
    const restaurado = servicoSobre(
      novo.banco,
      [
        contaNoServidor,
        tarefasNoServidor,
        criarFinancasNoServidor({ ids }),
        operacoesDepois.modulo,
      ],
      chave,
    );
    fechar.push(restaurado.fechar);
    const modulosDepois = comConfigurados(MODULOS, [operacoesDepois.modulo]);
    await executorSobre(restaurado.banco, chave, modulosDepois).executar();
    const [situacao] = await sintetico.sql<{ status: string; reason: string | null }>(
      novo.servidor,
      "SELECT status, reason FROM external_operations WHERE id = $1",
      [operacao],
    );
    conferir(
      "a escrita externa não se repete: a ação volta a pedir confirmação",
      depois.chamadas.length === 0 &&
        situacao?.status === "proposed" &&
        situacao.reason === "confirmation_expired",
    );
    const conferenciaMs = desde(inicioDaConferencia);

    // --- As pessoas voltam ---
    const inicioDaReconexao = performance.now();
    conferir(
      "a conta excluída não entra",
      !(await restaurado.entrar(B, b).then(
        () => true,
        () => false,
      )),
    );
    const sessaoNova = await restaurado.entrar(A, a);
    mac.reconectar(sessaoNova);
    conferir("a conta A entra de novo com a mesma senha", true);
    conferencias.push(...(await conferirNaVolta(sessaoNova, novo.servidor, extrato)));
    await mac.motor.sincronizar();
    await mac.motor.sincronizar();
    const visao = await mac.motor.visao();
    const titulos = await sintetico.sql<{ title: string; n: number }>(
      novo.servidor,
      `SELECT title, count(*)::int AS n FROM tasks WHERE owner_id = $1
          AND title IN ('enviada antes da falha', 'esperando na fila', 'Enviar proposta',
                        'Enviar proposta, editada sem rede')
        GROUP BY title`,
      [a],
    );
    const quantas = Object.fromEntries(titulos.map((t) => [t.title, t.n]));
    conferir(
      `os ${naFila} comandos que esperavam no Mac foram aplicados, cada um uma vez`,
      naFila === 3 &&
        visao.pendencias.length === 0 &&
        quantas["enviada antes da falha"] === 1 &&
        quantas["esperando na fila"] === 1 &&
        quantas["Enviar proposta, editada sem rede"] === 1 &&
        !quantas["Enviar proposta"],
    );
    conferir(
      "o comando que o servidor perdeu saiu de novo com a mesma identificação",
      mac.enviados.filter((id) => id === enviada.operationId).length === 2,
    );
    conferir(
      "a cópia do Mac foi refeita a partir da base restaurada",
      ["enviada antes da falha", "esperando na fila"].every((titulo) =>
        visao.registros.some((r) => r.type === "tarefa" && r.fields.title === titulo),
      ),
    );

    return {
      cenario,
      aprovado: conferencias.every((c) => c.ok),
      conferencias,
      ponto: {
        numero: volta.ponto,
        cobertoAte: volta.cobertoAte,
        idadeMinutos: volta.idadeMinutos,
        falhaEm: momento.toISOString(),
      },
      cronometro: {
        ambienteNovoMs,
        restauracaoMs,
        etapasMs: volta.etapasMs,
        conferenciaMs,
        reconexaoDoMacMs: desde(inicioDaReconexao),
        daFalhaAteAtenderMs: desde(inicioDaVolta),
      },
      diferencas: {
        exclusoesReaplicadas: volta.exclusoesReaplicadas,
        arquivos: conferidos,
        perdidoPorSerPosteriorAoPonto: ["um arquivo enviado depois da última cópia"],
        recuperadoPelaFilaDoMac: naFila,
      },
      modulos,
      avisosParaQuemRestaura: volta.avisos,
    };
  } finally {
    for (const fim of fechar) await fim();
  }
}

function lerComando() {
  const { values } = parseArgs({
    options: {
      alvo: { type: "string" },
      tarefas: { type: "string", default: "3000" },
      saida: { type: "string" },
    },
  });
  return { ...values, alvo: exigirAlvo(values.alvo, process.env), tarefas: Number(values.tarefas) };
}

async function exercitar({ alvo, tarefas }: ReturnType<typeof lerComando>) {
  const contexto = contextoDoEnsaio();
  const principal = ambienteDeEnsaio(contexto, `${alvo}-principal`, "55051");
  const destino = ambienteDeEnsaio(contexto, `${alvo}-destino`, "55052");
  principal.exigirLivre();
  destino.exigirLivre();
  const pastas: string[] = [];
  const limpar = () => {
    try {
      principal.apagar();
    } finally {
      try {
        destino.apagar();
      } finally {
        for (const pasta of pastas) rmSync(pasta, { recursive: true, force: true });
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
    const cenarios = [];
    for (const cenario of CENARIOS) {
      const pasta = mkdtempSync(join(tmpdir(), "recuperacao-exercicio-"));
      pastas.push(pasta);
      // A chave fica só neste processo, e a pasta do acervo nunca a vê.
      const armazem = criarArmazem({ pasta, chave: randomBytes(32) });
      cenarios.push(await ensaiarCenario(cenario, { principal, destino, armazem, tarefas }));
    }
    const hoje = new Date();
    return {
      feitoEm: hoje.toISOString(),
      repetirAte: new Date(hoje.getTime() + REPETIR_EM_DIAS * 86_400_000)
        .toISOString()
        .slice(0, 10),
      aprovado: cenarios.every((c) => c.aprovado),
      tarefasNaOrigem: tarefas,
      cenarios,
    };
  } finally {
    process.off("SIGINT", interromper);
    process.off("SIGTERM", interromper);
    limpar();
  }
}

try {
  const comando = lerComando();
  const resultado = await exercitar(comando);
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
    // Ameaça: o erro cru do banco traz valores das linhas. Sai só a etapa e o código.
    const falha =
      erro instanceof FalhaDaRecuperacao ? erro : new FalhaDaRecuperacao("ensaio", "FALHA_LOCAL");
    process.stderr.write(`${falha.message}\n`);
    process.exitCode = 1;
  }
}
