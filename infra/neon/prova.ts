/**
 * O comando de PR-03: cria a temporária, roda as suítes, mede, grava e apaga. Nunca roda no
 * `pnpm verificar`. Uso em `infra/neon/README.md`.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  type Argumentos,
  lerArgumentos,
  lerEsperaDeTeste,
  recusarSaidaComResultado,
  VARIAVEL_DA_ESPERA,
} from "./argumentos.ts";
import { ehCliDeMentira, executarNeon, Recusa } from "./cli.ts";
import {
  acompanharContador,
  ateOTeto,
  CU,
  executar,
  HORA,
  MINUTO,
  msAcordado,
  planejar,
  projetar,
} from "./consumo.ts";
import { comTemporaria } from "./execucao.ts";
import {
  abrirServico,
  criarBaseDeMedida,
  dormirEAcordar,
  fazerAcesso,
  limiteDeTransacao,
  type Pessoa,
  registroDoServidor,
  trocaDeConexao,
  voltaNoTempo,
} from "./medidas.ts";
import { type Alvo, prepararLocal, prepararNaTemporaria } from "./preparo.ts";
import { REGISTRO_PADRAO, registroEmArquivo } from "./registro.ts";
import { criarFiltro, filtrarTela } from "./saida.ts";
import { rodarSuites } from "./suites.ts";
import { abrirProjeto, semConfirmacaoDe, type Temporaria } from "./temporaria.ts";

const RAIZ = fileURLToPath(new URL("../../", import.meta.url));

const filtro = criarFiltro([]);
filtrarTela(filtro);
let opcoes: Argumentos;
let saida = "";
let esperaDeTeste: number | null = null;
const dizer = (texto: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${texto}`);
const falha = (erro: unknown) => (erro instanceof Error ? erro.message : String(erro));

/** Depois de um sinal, o trabalho ainda anda por um instante: não grava prova pela metade. */
let interrompido = false;

function gravar(nome: string, dados: unknown) {
  if (interrompido) return;
  mkdirSync(saida, { recursive: true });
  writeFileSync(join(saida, nome), filtro.limpar(`${JSON.stringify(dados, null, 2)}\n`));
  dizer(`gravado ${nome}`);
}

function projetoNoNeon() {
  if (opcoes.local || !opcoes.projeto) throw new Error("Sem --projeto, ou com --local, sem Neon.");
  return abrirProjeto({
    projeto: opcoes.projeto,
    ...(opcoes.nomeDoProjeto ? { nomeDoProjeto: opcoes.nomeDoProjeto } : {}),
    executar: executarNeon,
    registro: registroEmArquivo(opcoes.registro ?? REGISTRO_PADRAO),
    ...(esperaDeTeste === null ? {} : { esperar: () => esperar(esperaDeTeste ?? 0) }),
  });
}

/** Um passo que falha fica registrado e não impede os outros. */
async function passo<T>(
  medidas: Record<string, unknown>,
  nome: string,
  trabalho: () => Promise<T>,
) {
  dizer(`== ${nome}`);
  const inicio = performance.now();
  try {
    medidas[nome] = await trabalho();
  } catch (erro) {
    medidas[nome] = { falhou: filtro.limpar(falha(erro)) };
    dizer(`FALHOU: ${falha(erro)}`);
  }
  dizer(`${nome}: ${Math.round((performance.now() - inicio) / 1000)} s`);
}

async function parteSuites(alvo: Alvo, temporaria: Temporaria | null) {
  const medidas: Record<string, unknown> = { preparo: alvo.preparo };
  const trecho = opcoes.soArquivo;
  // Repetição de um arquivo: só ele, sem as medidas curtas.
  if (trecho) {
    await passo(medidas, "suites", () => rodarSuites(alvo.banco, filtro, [trecho]));
    return gravar(`suites-${trecho}.json`, medidas);
  }
  await passo(medidas, "suites", () => rodarSuites(alvo.banco, filtro));
  const base = await criarBaseDeMedida(alvo);
  await passo(medidas, "limiteDeTransacao", () => limiteDeTransacao(alvo, base));
  await passo(medidas, "trocaDeConexao", () => trocaDeConexao(alvo, base));
  await passo(medidas, "registroDoServidor", () => registroDoServidor(alvo));
  // Por último: a volta no tempo desfaz o que veio depois do instante.
  await passo(medidas, "voltaNoTempo", async () =>
    temporaria ? voltaNoTempo(alvo, temporaria) : { ensaio: "só no Neon" },
  );
  if (temporaria) await passo(medidas, "consumoNoFim", () => temporaria.consumo());
  gravar("suites.json", medidas);
}

async function parteSono(alvo: Alvo, temporaria: Temporaria | null, comecou: number) {
  const medidas: Record<string, unknown> = { preparo: alvo.preparo };
  const base = await criarBaseDeMedida(alvo);
  // Do começo da branch até aqui o banco esteve de pé sem pausa.
  const atividade: number[] = [];
  for (let em = comecou; em < Date.now(); em += MINUTO) atividade.push(em);
  const anotar = () => atividade.push(Date.now());

  await passo(medidas, "sono", () =>
    dormirEAcordar(alvo, base, {
      ciclos: opcoes.ciclos,
      esperaMs: opcoes.esperaS * 1000,
      anotar,
    }),
  );
  if (temporaria) {
    const acordadoPrevistoS = Math.round(msAcordado(atividade) / 1000);
    await passo(medidas, "consumo", async () => ({
      acordadoPrevistoS,
      computacaoPrevistaS: Math.round(acordadoPrevistoS * CU),
      leituras: await acompanharContador(acordadoPrevistoS, {
        agora: Date.now,
        esperar,
        ler: async () => {
          const consumo = await temporaria.consumo();
          dizer(`contador: ${JSON.stringify(consumo)}`);
          return consumo;
        },
      }),
    }));
  }
  gravar("sono.json", medidas);
}

/** O uso simulado de um tamanho de grupo, em tempo real, até o teto de computação. */
async function parteUso(alvo: Alvo, temporaria: Temporaria | null) {
  const { pessoas, dias } = opcoes;
  if (pessoas === null) throw new Error("Informe --pessoas.");
  const inteiro = planejar({ pessoas, dias, semente: 1 });
  const plano = ateOTeto(inteiro, opcoes.tetoCu);
  if (plano.length < inteiro.length) {
    const horas = (plano.at(-1)?.em ?? 0) / HORA;
    dizer(`o teto corta o plano aos ${horas.toFixed(1)} h de ${dias * 24} h`);
  }
  const base = await criarBaseDeMedida(alvo);
  const servico = abrirServico(alvo, base);
  try {
    const gente: Pessoa[] = [];
    for (let n = 0; n < pessoas; n++) gente.push(await servico.pessoa());
    const resultado = await executar(plano, {
      agora: Date.now,
      esperar,
      fazer: (acesso) => fazerAcesso(servico, gente, acesso),
    });
    gravar(`uso-${pessoas}.json`, {
      pessoas,
      dias,
      ...resultado,
      projetado: projetar(
        plano.map((a) => a.em),
        dias,
      ),
      neon: await temporaria?.consumo(),
    });
  } finally {
    await servico.fechar();
  }
}

async function principal() {
  opcoes = lerArgumentos(process.argv.slice(2), join(RAIZ, "docs/provas/PR-03"));
  filtro.esconder(opcoes.projeto ?? "");
  esperaDeTeste = lerEsperaDeTeste(process.env[VARIAVEL_DA_ESPERA], opcoes.local);
  if (esperaDeTeste !== null && !(await ehCliDeMentira(executarNeon))) {
    throw new Recusa(`${VARIAVEL_DA_ESPERA} é só dos testes com o CLI de mentira: tire a variável`);
  }
  if (opcoes.manutencao) {
    const projeto = projetoNoNeon();
    if (opcoes.manutencao === "limpar") {
      const { semConfirmacao, deOutroProjeto } = await projeto.limpar();
      for (const pendente of semConfirmacao) dizer(semConfirmacaoDe(pendente));
      if (semConfirmacao.length) process.exitCode = 1;
      if (deOutroProjeto) dizer(`${deOutroProjeto} pendente(s) de outro projeto: não tocadas`);
    }
    for (const ramo of await projeto.listar()) {
      dizer(`${ramo.id} ${ramo.nome} padrão=${ramo.padrao}`);
    }
    return;
  }

  const { partes } = opcoes;
  const rodar = async (alvo: Alvo, temporaria: Temporaria | null, comecou: number) => {
    for (const parte of partes) {
      if (parte === "suites") await parteSuites(alvo, temporaria);
      else if (parte === "sono") await parteSono(alvo, temporaria, comecou);
      else await parteUso(alvo, temporaria);
    }
  };

  saida = opcoes.saida ?? mkdtempSync(join(tmpdir(), "pr-03-ensaio-"));
  // Antes de preparar qualquer alvo: nem cópia nem conexão para um resultado sem onde ficar.
  recusarSaidaComResultado(saida, opcoes.registro ?? REGISTRO_PADRAO);
  if (opcoes.local) {
    dizer(`ensaio local: gravo em ${saida}`);
    const alvo = await prepararLocal();
    try {
      await rodar(alvo, null, Date.now());
    } finally {
      await alvo.fechar();
    }
    return;
  }

  const projeto = projetoNoNeon();
  const comecou = Date.now();
  let criou = false;
  try {
    await comTemporaria(
      async () => {
        const temporaria = await projeto.criar(
          partes.includes("uso") ? { horas: opcoes.dias * 24 + 3 } : {},
        );
        criou = true;
        dizer(`criada ${temporaria.nome}`);
        return temporaria;
      },
      async (temporaria) =>
        rodar(await prepararNaTemporaria(temporaria, filtro), temporaria, comecou),
      {
        sinais: process,
        dizer,
        aoInterromper: () => {
          interrompido = true;
        },
      },
    );
  } finally {
    if (criou) {
      for (const ramo of await projeto.listar()) {
        dizer(`resta ${ramo.id} ${ramo.nome} padrão=${ramo.padrao}`);
      }
    }
  }
}

try {
  await principal();
} catch (erro) {
  dizer(`FALHOU: ${falha(erro)}`);
  process.exitCode = 1;
}
// O trabalho interrompido ainda segura o processo, tenha a limpeza dado certo ou não.
if (interrompido) process.exit(1);
