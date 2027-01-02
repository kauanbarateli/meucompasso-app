/**
 * Publica uma versão: um comando, passos com nome. Falhou um, os seguintes não rodam.
 * A versão é instalada sem atender ninguém, conferida e só então posta no ar. A regra das
 * trocas está em `lib/pendencia.ts`: sem prova do que ficou, a pendência segura a próxima.
 *
 * `node infra/publicacao/publicar.ts --alvo ensaio --confirmar ensaio --hospedagem local`
 *
 * Os segredos vêm do ambiente, nunca de arquivo. Ver docs/operacao.
 */
import { type Alvo, CONFIGURACAO_DO_SERVICO, ENDERECO_DO_ARMAZENAMENTO } from "./alvo.ts";
import { aprovar, passouEm, reconciliar } from "./lib/aprovar.ts";
import { type Migrador, tomarPublicacao } from "./lib/banco-do-alvo.ts";
import { executar, preparar } from "./lib/comando.ts";
import { conferirGoogle } from "./lib/google.ts";
import {
  atendeAprovada,
  type Candidata,
  type Hospedagem,
  type Publicacao,
} from "./lib/hospedagem.ts";
import { consultar, type Espera } from "./lib/no-ar.ts";
import { type Oficina, oficina as oficinaLocal } from "./lib/oficina.ts";
import { type Dizer, passo } from "./lib/passos.ts";
import {
  type Anotacao,
  anotar,
  CONSERTAR,
  descrever,
  liberar,
  pedirMudanca,
} from "./lib/pendencia.ts";
import { lerPendencia } from "./lib/registro.ts";
import { conferirSaude as conferirSaudeNoAr } from "./lib/saude.ts";
import { avisarDasFuncoes, conferirMigracoes, DUAS_ETAPAS } from "./migracoes.ts";
import { type Achado, buscarSegredos } from "./segredos.ts";

export interface Publicar {
  alvo: Alvo;
  versao: string;
  oficina: Oficina;
  hospedagem: Hospedagem;
  /** Se a versão passou no ambiente que vem antes deste. */
  conferidaAntes: (versao: string) => boolean | Promise<boolean>;
  /** Sem a candidata, confere o endereço do ambiente, e a implantação, se dada. */
  conferirSaude: (versao: string, candidata?: Candidata, implantacao?: string) => Promise<void>;
  dizer: Dizer;
  /** Quantas vezes, e de quanto em quanto, perguntar o que está no ar. */
  espera?: Espera;
  /** Quem pega a trava do banco. */
  tomarTrava?: typeof tomarPublicacao;
}

function exigirSemSegredo(achados: Achado[]) {
  if (!achados.length) return;
  const lista = achados.map(({ onde, linha, regra }) => `${onde}:${linha} ${regra}`);
  throw new Error(`há segredo à vista.\n${lista.join("\n")}`);
}

/** Os valores que não podem aparecer em arquivo, histórico nem no que vai ao navegador. */
function valoresDe({ migrador, servico }: Alvo): string[] {
  // O que aparece na tela do serviço ou é escrito no repositório não é segredo.
  const publicas = new Set([
    "APP_ORIGEM",
    "EMAIL_REMETENTE",
    ...CONFIGURACAO_DO_SERVICO,
    ...ENDERECO_DO_ARMAZENAMENTO,
  ]);
  const secretos = Object.fromEntries(
    Object.entries(servico).filter(([nome]) => !publicas.has(nome)),
  );
  // Os segredos com versão levam o número na frente, e cada parte não pode aparecer só.
  const versoes = [secretos.EMAIL_SEGREDO, secretos.CONEXOES_CHAVES].flatMap(
    (valor) => valor?.split(",").map((v) => v.replace(/^\d+:/, "")) ?? [],
  );
  return [migrador, ...Object.values(secretos), ...versoes].flatMap((valor) =>
    URL.canParse(valor) ? [valor, decodeURIComponent(new URL(valor).password)] : [valor],
  );
}

/** A nova atende e não passou: volta a anterior ou, sendo a primeira, sai do domínio. */
async function tirarDoAr(
  opcoes: Publicar,
  anotacao: Anotacao,
  versao: string,
  atendia: Publicacao | null,
  registro: Migrador,
) {
  const { alvo, hospedagem, dizer, espera, conferirSaude } = opcoes;
  const anterior = atendia?.versao ?? null;
  const agora = await consultar(hospedagem, espera);
  if (!agora.sabe) {
    dizer("  não deu para saber o que está no ar: confira antes de repetir");
    // Sendo a primeira, tirar do domínio não derruba nada que já existisse.
    if (anterior) return;
  } else if (agora.publicacao?.versao !== versao) {
    return;
  } else if (agora.publicacao.implantacao === atendia?.implantacao) {
    // Repetindo a versão, o nome não diz: continua atendendo a implantação de antes.
    return;
  }

  // A nova pode já ter sido aprovada: a saúde reprovada desfaz a aprovação também.
  try {
    if (await hospedagem.aprovacao(versao)) {
      await pedirMudanca(
        anotacao,
        ["revogar", versao],
        () => hospedagem.revogarConferencia(versao),
        async () => !(await hospedagem.aprovacao(versao)),
        { desfazendo: true },
      );
    }
  } catch (erro) {
    dizer(`  ${(erro as Error).message}`);
  }
  try {
    if (atendia) {
      await passo(dizer, "voltar", async () => {
        await pedirMudanca(
          anotacao,
          ["voltar", atendia.versao],
          () => hospedagem.voltar(alvo.servico),
          async () => (await hospedagem.atual())?.implantacao === atendia.implantacao,
          { desfazendo: true },
        );
        await conferirSaude(atendia.versao, undefined, atendia.implantacao);
        dizer(`  voltou para ${atendia.versao}; o banco fica no esquema novo`);
      });
      // A aprovação dela pode ter saído, por ser a mesma versão ou por a nova ter tomado o
      // lugar: volta pela mesma regra.
      if (!(await atendeAprovada(hospedagem, atendia))) {
        await aprovarNoAr(opcoes, anotacao, atendia, registro);
      }
    } else {
      await passo(dizer, "tirar do ar", () =>
        pedirMudanca(
          anotacao,
          ["retirar", null],
          () => hospedagem.retirar(),
          async () => !(await hospedagem.atual()) && !(await hospedagem.responde()),
          { desfazendo: true },
        ),
      );
    }
  } catch (erro) {
    dizer(`  ${(erro as Error).message}`);
  } finally {
    // O retorno automático não é alguém mandando tirar: a versão pode ser publicada de novo.
    const troca = await hospedagem.ultimaTroca().catch(() => null);
    if (troca?.tipo === "voltar" && troca.origem === versao) {
      await registro.retornoVisto(troca.marca, null).catch(() => {});
    }
  }
}

/** A conferência pela implantação reprovou. É o que separa isto de só não gravar a aprovação. */
class SaudeReprovada extends Error {}

/** A conferência pela implantação, anotando que reprovou. */
function vigiada({ conferirSaude }: Publicar) {
  const vigia = {
    reprovou: false,
    conferirSaude: (versao: string, implantacao?: string) =>
      conferirSaude(versao, undefined, implantacao).catch((erro) => {
        vigia.reprovou = true;
        throw erro;
      }),
  };
  return vigia;
}

/** Aprova o que o domínio atende, pela regra, ou diz por que não. */
async function aprovarNoAr(
  opcoes: Publicar,
  anotacao: Anotacao,
  noAr: Publicacao,
  registro: Migrador,
) {
  const { alvo, hospedagem, dizer } = opcoes;
  await passo(dizer, "aprovar", async () => {
    const { conferidaAntes } = opcoes;
    const vigia = vigiada(opcoes);
    const motivo = await aprovar(
      {
        registro,
        hospedagem,
        anotacao,
        conferirSaude: vigia.conferirSaude,
        conferidaAntes: alvo.ambiente.depoisDe ? conferidaAntes : undefined,
      },
      noAr,
    );
    if (motivo) throw new (vigia.reprovou ? SaudeReprovada : Error)(motivo.frase);
  });
}

/** Instalar, conferir, promover, conferir pelo domínio e aprovar. */
async function subir(
  opcoes: Publicar,
  anotacao: Anotacao,
  pacote: { versao: string; pasta: string },
  atendia: Publicacao | null,
  registro: Migrador,
  desfazer: () => Promise<void>,
) {
  const anterior = atendia?.versao ?? null;
  const { alvo, hospedagem, dizer, espera } = opcoes;
  const { versao } = pacote;
  // O que passou antes não vale para esta publicação.
  await pedirMudanca(
    anotacao,
    ["revogar", versao],
    () => hospedagem.revogarConferencia(versao),
    async () => !(await hospedagem.aprovacao(versao)),
  );

  const { nome, depoisDe } = alvo.ambiente;
  const aprovarNova = async () => {
    const noAr = await hospedagem.atual();
    if (noAr?.versao !== versao) throw new Error("O domínio não atende essa versão.");
    await aprovarNoAr(opcoes, anotacao, noAr, registro);
  };

  let candidata: Candidata | undefined;
  try {
    candidata = await passo(dizer, "publicar", () => hospedagem.publicar(pacote, alvo.servico));
    const instalada = candidata;
    await passo(dizer, "conferir a candidata", () => opcoes.conferirSaude(versao, instalada));
    await passo(dizer, "promover", async () => {
      // Lido de novo aqui: o anterior pode ter mudado enquanto se compilava.
      if (depoisDe && !(await opcoes.conferidaAntes(versao))) {
        throw new Error(`${depoisDe} já não atende ${versao} aprovada: ${nome} não a recebe.`);
      }
      const erro = await pedirMudanca(
        anotacao,
        ["promover", versao],
        () => instalada.promover(),
        async (falha) => {
          // Repetindo a que atendia, o nome não diz se é esta ou a de antes.
          if (anterior === versao) return !falha;
          const agora = await consultar(hospedagem, espera, versao);
          return agora.sabe && agora.publicacao?.versao === versao;
        },
        // Sem anotação no banco, a hospedagem ainda pode estar trocando: nada vai por cima.
        { recusarEmTroca: true },
      );
      if (erro) dizer("  a promoção não respondeu como devia, e a nova está no ar: conferindo");
    });
    await passo(dizer, "saúde", () => opcoes.conferirSaude(versao));
    // Na primeira publicação, sem aprovação gravada não há prova: ela sai do endereço.
    if (anterior === null) await aprovarNova();
  } catch (erro) {
    candidata?.descartar();
    await desfazer();
    throw erro;
  }
  // Havendo anterior, a nova passou e fica: não gravando a aprovação, ela fica pendente. Só a
  // saúde reprovada desfaz.
  if (anterior === null) return;
  await aprovarNova().catch(async (erro: Error) => {
    if (erro.cause instanceof SaudeReprovada) {
      await desfazer();
    }
    throw erro;
  });
}

export async function publicar(opcoes: Publicar): Promise<{ versao: string }> {
  const { alvo, oficina, hospedagem, dizer } = opcoes;
  const { nome, depoisDe } = alvo.ambiente;
  const valores = valoresDe(alvo);
  // Antes de tudo: variável do Google pela metade subiria desligada sem ninguém saber.
  await passo(dizer, "variáveis do Google", async () =>
    conferirGoogle([...(await hospedagem.nomesDasVariaveis()), ...Object.keys(alvo.servico)]),
  );
  const migrador = await passo(dizer, "alvo", () =>
    (opcoes.tomarTrava ?? tomarPublicacao)(alvo.migrador),
  );

  try {
    const pendencia = await lerPendencia(migrador);
    if (pendencia) {
      const falta = pendencia.falta ? ` Falta: ${pendencia.falta}.` : "";
      throw new Error(
        `Recusado: uma publicação anterior ficou indeterminada (${descrever(pendencia)}).` +
          `${falta} Antes, rode: ${CONSERTAR}`,
      );
    }
    // Só repõe o que está registrado: religa o que caiu. Troca pela metade teria pendência.
    const conserto = await hospedagem.consertar(alvo.servico);
    if (conserto) dizer(`  ${conserto}`);
    const versao = oficina.resolver(opcoes.versao);
    const curta = versao.slice(0, 12);
    await reconciliar(migrador, hospedagem);
    if ((await migrador.tiradas()).includes(curta)) {
      throw new Error(
        `Recusado: ${curta} foi tirada do ar por um voltar. Publique uma correção, ou confirme ` +
          `que quer essa versão: ${CONSERTAR} --liberar-versao ${curta}`,
      );
    }
    const copia = await passo(dizer, `versão ${curta}`, async () => {
      if (depoisDe && !(await opcoes.conferidaAntes(curta))) {
        throw new Error(`${nome} só recebe versão que passou em ${depoisDe}.`);
      }
      return oficina.obter(versao);
    });

    await passo(dizer, "verificar", () => oficina.verificar(copia));
    await passo(dizer, "segredos", () =>
      exigirSemSegredo(buscarSegredos(copia, { valores, partes: ["arquivos", "historico"] })),
    );
    await passo(dizer, "compilar", async () => {
      await oficina.compilar(copia);
      exigirSemSegredo(buscarSegredos(copia, { valores, partes: ["entregue"] }));
    });

    const pendentes = await passo(dizer, "prévia da migração", async () => {
      const novas = await migrador.pendentes(copia);
      dizer(novas.length ? `  a aplicar: ${novas.join(", ")}` : "  nenhuma migração pendente");
      const pasta = `${copia}/infra/banco/migracoes`;
      avisarDasFuncoes((aviso) => dizer(`  ${aviso}`), pasta, novas);
      // Depois da primeira publicação na produção, linha nova na lista de exceções não vale.
      const listaFechada = depoisDe !== undefined && (await migrador.jaPublicou());
      const recusas = conferirMigracoes(pasta, novas, { listaFechada });
      if (recusas.length) {
        const lista = recusas.map((r) => `${r.arquivo}:${r.linha} ${r.motivo}`);
        const fechou = listaFechada
          ? `Já há publicação em ${nome}: a lista de exceções fechou.\n`
          : "";
        throw new Error(
          `a migração não é só aditiva.\n${lista.join("\n")}\n${fechou}${DUAS_ETAPAS}`,
        );
      }
      return novas;
    });

    // Antes de migrar: sem saber o que está no ar, não há como provar que ele convive.
    const atendia = await passo(dizer, "o que está no ar", async () => {
      const agora = await consultar(hospedagem, opcoes.espera);
      const noAr = agora.sabe ? (agora.publicacao?.versao ?? null) : null;
      // Atender sem aprovação é uma troca que não terminou, mesmo sem anotação: o banco pode
      // ter voltado de uma cópia, ou o retorno ter rodado sem ele.
      const publicacao = agora.sabe ? agora.publicacao : null;
      if (agora.sabe && (!publicacao || (await atendeAprovada(hospedagem, publicacao)))) {
        return publicacao;
      }
      await anotar(migrador, hospedagem, { operacao: "publicar", anterior: noAr });
      const motivo = agora.sabe ? `${noAr} atende sem aprovação.` : agora.motivo;
      throw new Error(`${motivo} Nada foi migrado nem publicado. Rode: ${CONSERTAR}`);
    });
    const anterior = atendia?.versao ?? null;
    if (pendentes.length && anterior && anterior !== curta) {
      await passo(dizer, `compatibilidade com ${anterior}`, async () =>
        oficina.compatibilidade(await oficina.obter(oficina.resolver(anterior)), copia),
      );
    }

    await passo(dizer, "migrar", () => (pendentes.length ? migrador.migrar(copia) : []));
    // Daqui em diante muda o que está fora do banco: a pendência nasce antes.
    const anotacao = await anotar(migrador, hospedagem, {
      operacao: "publicar",
      alvo: curta,
      anterior,
      ...(anterior === null && { estreia: curta }),
    });
    let desfeita = false;
    const desfazer = () => {
      desfeita = true;
      return tirarDoAr(opcoes, anotacao, curta, atendia, migrador);
    };
    let falha: Error | null = null;
    try {
      const nova = { versao: curta, pasta: copia };
      await subir(opcoes, anotacao, nova, atendia, migrador, desfazer);
    } catch (erro) {
      falha = erro as Error;
    }
    const fechar = async () => {
      const vigia = vigiada(opcoes);
      const { conferirSaude } = vigia;
      const falta = await liberar({ registro: migrador, hospedagem, conferirSaude });
      return { falta, reprovou: vigia.reprovou };
    };
    let { falta, reprovou } = await fechar();
    // A leitura que fecha também confere a saúde pela implantação: reprovando, volta como nas
    // outras. A retirada é tentada uma vez só: se já foi, o que faltar fica para o conserto.
    if (reprovou && !desfeita) {
      await desfazer();
      falha ??= new SaudeReprovada(`${curta} não passa na saúde pelo domínio.`);
      ({ falta } = await fechar());
    }
    if (falta) {
      const antes = falha ? `${falha.message}\n` : "";
      throw new Error(`${antes}A publicação ficou indeterminada: ${falta}. Rode: ${CONSERTAR}`);
    }
    if (falha) throw falha;
    return { versao: curta };
  } finally {
    await migrador.soltar();
  }
}

if (import.meta.main) {
  await executar(async () => {
    const comando = preparar(process.argv.slice(2));
    const { alvo, dizer } = comando;
    const hospedagem = comando.hospedagemDe(alvo.ambiente.nome);
    const inicio = Date.now();
    // O que foi digitado só aparece depois de virar um commit: pode ter sido colado por engano.
    let versao = "versão inválida";
    let resultado = "falhou";
    try {
      const oficina = oficinaLocal({
        repositorio: comando.repositorio,
        copias: `${comando.estado}/copias`,
        semRede: comando.semRede,
      });
      versao = oficina.resolver(comando.versao).slice(0, 12);
      await publicar({
        alvo,
        versao,
        oficina,
        hospedagem,
        conferidaAntes: (v) => passouEm(comando.hospedagemDe(alvo.ambiente.depoisDe as string), v),
        conferirSaude: (v, candidata, implantacao) =>
          conferirSaudeNoAr(
            candidata?.endereco ?? alvo.ambiente.origem,
            v,
            alvo.servico.SAUDE_SEGREDO as string,
            candidata?.cabecalhos,
            implantacao,
          ),
        dizer,
      });
      resultado = "publicada";
    } finally {
      const duracaoMs = Date.now() - inicio;
      comando.registrar({ acao: "publicar", versao, resultado, duracaoMs });
      dizer(`${alvo.ambiente.nome}: ${versao} ${resultado} em ${(duracaoMs / 1000).toFixed(1)} s`);
    }
  });
}
