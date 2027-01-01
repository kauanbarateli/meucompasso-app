/**
 * Volta à versão imediatamente anterior. O banco fica como está: as migrações são aditivas e o
 * código antigo convive com o esquema novo. Segue a regra de `lib/pendencia.ts`, e não recusa
 * por causa de uma pendência: é o comando da emergência.
 *
 * `node infra/publicacao/voltar.ts --alvo producao --confirmar producao --hospedagem local`
 */
import { aprovar, type Conferida, passouEm, reconciliar } from "./lib/aprovar.ts";
import { type Migrador, PublicacaoEmCurso, tomarPublicacao } from "./lib/banco-do-alvo.ts";
import { executar, preparar } from "./lib/comando.ts";
import { atendeAprovada, type Hospedagem } from "./lib/hospedagem.ts";
import { consultar, type Espera } from "./lib/no-ar.ts";
import { type Dizer, passo } from "./lib/passos.ts";
import { anotar, CONSERTAR, emAberto, liberar, pedirMudanca } from "./lib/pendencia.ts";
import { registroNaMemoria, registroTolerante } from "./lib/registro.ts";
import { conferirSaude } from "./lib/saude.ts";

/**
 * Volta um degrau, e diz qual versão ficou. Se uma troca ficou pela metade, quem atende é uma
 * versão que nunca constou: desfazer a troca já é o retorno, e `trocar` nem é chamada.
 */
export async function retornar(
  hospedagem: Hospedagem,
  variaveis: Record<string, string>,
  dizer: Dizer,
  trocar = async () => (await hospedagem.voltar(variaveis)).versao,
): Promise<string> {
  const conserto = await hospedagem.consertar(variaveis);
  if (!conserto) return trocar();
  dizer(`  ${conserto}`);
  const ficou = await hospedagem.atual();
  if (!ficou) throw new Error("Não há versão anterior para voltar: nada no ar.");
  return ficou.versao;
}

export interface Voltar {
  hospedagem: Hospedagem;
  /** Sem o banco, o retorno segue, e nada fica anotado. */
  registro: Migrador | null;
  variaveis: Record<string, string>;
  conferirSaude: (versao: string, implantacao?: string) => Promise<void>;
  dizer: Dizer;
  espera?: Espera;
  /** Só em ambiente que depende de outro. */
  conferidaAntes: Conferida | undefined;
}

/**
 * Retirar a aprovação da que sai, trocar, conferir pelo domínio e aprovar a que voltou. Sem
 * prova dela, a troca acontece assim mesmo, porque sair da versão ruim é urgente, e fica a
 * pendência.
 */
export async function voltar(opcoes: Voltar): Promise<string> {
  const { hospedagem, dizer, espera, conferidaAntes, conferirSaude: saudavel } = opcoes;
  const registro = opcoes.registro
    ? registroTolerante(opcoes.registro, () =>
        dizer(
          "  o banco não aceitou a anotação: quando ele voltar, rode voltar de novo se a troca " +
            "não aconteceu, e depois consertar",
        ),
      )
    : registroNaMemoria();
  // Não podendo ler a hospedagem, o retorno segue: o próximo comando reconcilia.
  await reconciliar(registro, hospedagem).catch(() => {});
  const antes = await consultar(hospedagem, espera);
  let saindo = antes.sabe ? (antes.publicacao?.versao ?? null) : null;
  const anotacao = await anotar(registro, hospedagem, {
    operacao: "voltar",
    alvo: saindo,
    anterior: saindo,
  });

  /** A que continua aprovada depois de se tentar retirar. */
  let presa: string | null = null;
  /** Alguém a mandou sair: entra na lista, e a aprovação dela não vale mais. */
  async function mandarSair(versao: string) {
    await registro.tirar(versao);
    try {
      await pedirMudanca(
        anotacao,
        ["revogar", versao],
        () => hospedagem.revogarConferencia(versao),
        async () => !(await hospedagem.aprovacao(versao)),
        { desfazendo: true },
      );
    } catch (erro) {
      presa = versao;
      dizer(`  não deu para retirar a aprovação de ${versao}: ${(erro as Error).message}`);
    }
  }

  let versao = "";
  let pedida = false;
  /** O domínio já está no destino: voltar de novo desceria outro degrau. */
  let trocou = false;
  /** A versão que ficou é a que se queria fora, por outra publicação dela: não é recusa. */
  let mesmaDeNovo = false;
  let falha: Error | null = null;
  try {
    await passo(dizer, "voltar", async () => {
      const trocar = async () => {
        pedida = true;
        const destino = await hospedagem.anterior().catch(() => null);
        // O que ainda podia chegar quando mandaram voltar também foi mandado sair.
        const troca = await hospedagem.ultimaTroca().catch(() => null);
        for (const pedido of await emAberto(anotacao.pendencia, { registro, hospedagem }, troca)) {
          if (pedido.tipo !== "promover" && pedido.tipo !== "voltar") continue;
          if (pedido.destino && pedido.destino !== destino) await registro.tirar(pedido.destino);
        }
        // Antes de pedir a troca: ela pode não acontecer, e a que fica não pode seguir aprovada.
        if (saindo && destino !== saindo) await mandarSair(saindo);
        await anotacao.mudar({ tirarSemNome: !saindo && !antes.sabe });

        await pedirMudanca(
          anotacao,
          ["voltar", destino],
          async () => {
            versao = (await hospedagem.voltar(opcoes.variaveis)).versao;
          },
          async (erro) => {
            const ficou = (await hospedagem.atual())?.versao;
            if (!erro) return ficou === versao;
            // Resposta perdida: só conta se o que atende mudou.
            versao = ficou ?? "";
            return saindo !== null && ficou !== undefined && ficou !== saindo;
          },
        );
        trocou = true;
        await anotacao.mudar({ tirarSemNome: false });
        return versao;
      };
      versao = await retornar(hospedagem, opcoes.variaveis, dizer, trocar);
      mesmaDeNovo = !pedida || versao === saindo;
    });
    await passo(dizer, "saúde", () => saudavel(versao));
    const noAr = await hospedagem.atual();
    if (noAr && !(await atendeAprovada(hospedagem, noAr))) {
      await passo(dizer, "aprovar", async () => {
        const motivo = await aprovar(
          {
            registro,
            hospedagem,
            anotacao,
            conferirSaude: saudavel,
            conferidaAntes,
          },
          noAr,
        );
        if (motivo) throw new Error(motivo.frase);
      });
    }
  } catch (erro) {
    falha = erro as Error;
  }

  try {
    // Não se soube o nome e a troca não aconteceu: o que atende é o que se queria fora.
    if (falha && anotacao.pendencia.tirarSemNome) {
      const agoraNoAr = await consultar(hospedagem, espera);
      if (agoraNoAr.sabe && agoraNoAr.publicacao) {
        saindo = agoraNoAr.publicacao.versao;
        await mandarSair(saindo);
        await anotacao.mudar({ tirarSemNome: false });
      }
    } else if (falha && !pedida && !mesmaDeNovo && saindo) {
      // Nem se chegou a pedir a troca, e continua valendo que a mandaram sair.
      await mandarSair(saindo);
    }
  } catch (erro) {
    dizer(`  ${(erro as Error).message}`);
  }

  const falta = await liberar({ registro, hospedagem, conferirSaude: saudavel });
  if (falta) {
    const porque = falha ? `${falha.message}\n` : "";
    const aprovada = presa
      ? ` ${presa} continua aprovada: não publique na produção antes de consertar.`
      : "";
    const depois = trocou
      ? ", e o domínio já está no destino. Quando o banco voltar, rode o consertar."
      : ": quando ele voltar, rode voltar de novo antes.";
    const sem = opcoes.registro ? "" : ` Sem o banco, nada ficou anotado${depois}`;
    throw new Error(
      `${porque}O retorno ficou indeterminado: ${falta}.${aprovada}${sem} Rode: ${CONSERTAR}`,
    );
  }
  if (falha) throw falha;
  return versao;
}

if (import.meta.main) {
  await executar(async () => {
    const comando = preparar(process.argv.slice(2));
    const { alvo, dizer } = comando;
    const { depoisDe } = alvo.ambiente;
    const inicio = Date.now();
    // Banco fora do ar não pode impedir o retorno. Publicação em curso, sim.
    const migrador = await tomarPublicacao(alvo.migrador).catch((erro) => {
      if (erro instanceof PublicacaoEmCurso) throw erro;
      dizer("Sem o banco para travar publicações. O retorno segue.");
      return null;
    });
    let versao = "";
    let resultado = "falhou";
    try {
      versao = await voltar({
        hospedagem: comando.hospedagemDe(alvo.ambiente.nome),
        registro: migrador,
        variaveis: alvo.servico,
        conferirSaude: (v, implantacao) => {
          const segredo = alvo.servico.SAUDE_SEGREDO as string;
          return conferirSaude(alvo.ambiente.origem, v, segredo, {}, implantacao);
        },
        dizer,
        conferidaAntes: depoisDe ? (v) => passouEm(comando.hospedagemDe(depoisDe), v) : undefined,
      });
      resultado = "no ar";
    } finally {
      await migrador?.soltar();
      const duracaoMs = Date.now() - inicio;
      comando.registrar({ acao: "voltar", versao, resultado, duracaoMs });
      dizer(`${alvo.ambiente.nome}: retorno para ${versao} ${resultado} em ${duracaoMs} ms`);
    }
  });
}
