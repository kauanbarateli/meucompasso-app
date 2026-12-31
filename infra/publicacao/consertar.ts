/**
 * Resolve uma publicação que ficou indeterminada, ou confere um ambiente depois de restaurar o
 * banco: olha o que está no ar, aprova o que passa na saúde pelo domínio, tira do ar a primeira
 * publicação que não passa, retira aprovação que sobrou e só então libera, pela regra de
 * `lib/pendencia.ts`. Não aprova o que um retorno mandou tirar nem, em ambiente que depende de
 * outro, o que não passou lá.
 *
 * `node infra/publicacao/consertar.ts --alvo ensaio --confirmar ensaio --hospedagem vercel`
 */
import type { Motivo } from "./lib/aprovacao.ts";
import { aprovar, type Conferida, passouEm, reconciliar } from "./lib/aprovar.ts";
import { type Migrador, tomarPublicacao } from "./lib/banco-do-alvo.ts";
import { executar, preparar } from "./lib/comando.ts";
import { atendeAprovada, type Hospedagem, NoArDesconhecido } from "./lib/hospedagem.ts";
import { consultar, type Espera } from "./lib/no-ar.ts";
import { type Dizer, passo } from "./lib/passos.ts";
import { anotar, descrever, liberar, pedirMudanca } from "./lib/pendencia.ts";
import { lerPendencia } from "./lib/registro.ts";
import { conferirSaude } from "./lib/saude.ts";

export interface Consertar {
  hospedagem: Hospedagem;
  registro: Migrador;
  variaveis: Record<string, string>;
  conferirSaude: (versao: string, implantacao?: string) => Promise<void>;
  dizer: Dizer;
  espera?: Espera;
  /** Só em ambiente que depende de outro. */
  conferidaAntes: Conferida | undefined;
  /** Confirmação explícita, com o nome exato, de uma versão que um retorno mandou tirar. */
  liberarVersao?: string | undefined;
}

/** Devolve a versão no ar, ou vazio se não há nenhuma. */
export async function consertar(opcoes: Consertar): Promise<string> {
  const { hospedagem, registro, dizer, espera, conferidaAntes, liberarVersao } = opcoes;
  await reconciliar(registro, hospedagem).catch((erro) => dizer(`  ${(erro as Error).message}`));
  if (liberarVersao) {
    const tiradas = await registro.tiradas();
    if (!tiradas.includes(liberarVersao)) {
      throw new Error(
        `Recusado: ${liberarVersao} não está entre as versões mandadas sair por um voltar ` +
          `(${tiradas.join(", ") || "não há nenhuma"}).`,
      );
    }
  }
  const antes = await lerPendencia(registro);
  const anotacao = await anotar(registro, hospedagem);
  const conserto = await hospedagem.consertar(opcoes.variaveis);
  if (conserto) dizer(`  ${conserto}`);
  const lido = await consultar(hospedagem, espera);
  if (!lido.sabe) throw new Error(`${lido.motivo} A publicação segue indeterminada.`);

  const { estreia, reprovadas, tirarSemNome } = anotacao.pendencia;
  const { publicacao } = lido;
  if (tirarSemNome) {
    if (publicacao) await registro.tirar(publicacao.versao);
    await anotacao.mudar({ tirarSemNome: false });
  }
  if (liberarVersao) {
    await registro.aceitar(liberarVersao);
    dizer(`  ${liberarVersao} aceita de novo por confirmação explícita (--liberar-versao)`);
  }
  let motivo: Motivo | null = null;
  const saude = (versao: string, implantacao?: string) =>
    passo(dizer, "saúde", () => opcoes.conferirSaude(versao, implantacao));
  /** A primeira publicação que não se prova sai do endereço: não há para onde voltar. */
  const retirarEstreia = () =>
    passo(dizer, "tirar do ar", () =>
      pedirMudanca(
        anotacao,
        ["retirar", null],
        () => hospedagem.retirar(),
        async () => !(await hospedagem.atual()) && !(await hospedagem.responde()),
        { desfazendo: true },
      ),
    );
  try {
    if (publicacao && !(await atendeAprovada(hospedagem, publicacao))) {
      try {
        motivo = await aprovar(
          { registro, hospedagem, anotacao, conferirSaude: saude, conferidaAntes },
          publicacao,
        );
      } catch (erro) {
        if (publicacao.versao !== estreia || erro instanceof NoArDesconhecido) throw erro;
        await retirarEstreia();
      }
      const semProva = motivo?.causa === "prova" || motivo?.causa === "saude";
      if (semProva && publicacao.versao === estreia) await retirarEstreia();
    }
  } catch (erro) {
    dizer(`  ${(erro as Error).message}`);
  }
  try {
    const ficou = (await hospedagem.atual())?.versao ?? null;
    for (const versao of reprovadas) {
      if (versao !== ficou && (await hospedagem.aprovacao(versao))) {
        await pedirMudanca(
          anotacao,
          ["revogar", versao],
          () => hospedagem.revogarConferencia(versao),
          async () => !(await hospedagem.aprovacao(versao)),
        );
      }
    }
  } catch (erro) {
    dizer(`  ${(erro as Error).message}`);
  }

  const falta = await liberar({ registro, hospedagem, conferirSaude: saude });
  if (falta) throw new Error(`A publicação segue indeterminada: ${motivo?.frase ?? falta}.`);
  dizer(antes ? `  resolvida: ${descrever(antes)}` : "  não havia pendência");
  const fim = (await hospedagem.atual())?.versao ?? null;
  dizer(`  ${fim ? `no ar: ${fim}` : "nada no ar"}. A próxima publicação está liberada`);
  return fim ?? "";
}

if (import.meta.main) {
  await executar(async () => {
    const comando = preparar(process.argv.slice(2), { confirmaVersao: true });
    const { alvo, dizer, liberarVersao } = comando;
    const { depoisDe } = alvo.ambiente;
    const migrador = await tomarPublicacao(alvo.migrador);
    const inicio = Date.now();
    let versao = "";
    let resultado = "falhou";
    try {
      versao = await consertar({
        hospedagem: comando.hospedagemDe(alvo.ambiente.nome),
        registro: migrador,
        variaveis: alvo.servico,
        conferirSaude: (v, implantacao) => {
          const segredo = alvo.servico.SAUDE_SEGREDO as string;
          return conferirSaude(alvo.ambiente.origem, v, segredo, {}, implantacao);
        },
        dizer,
        conferidaAntes: depoisDe ? (v) => passouEm(comando.hospedagemDe(depoisDe), v) : undefined,
        liberarVersao,
      });
      resultado = "resolvida";
    } finally {
      await migrador.soltar();
      const duracaoMs = Date.now() - inicio;
      const liberada = liberarVersao ? { liberada: liberarVersao } : {};
      comando.registrar({ acao: "consertar", versao, resultado, duracaoMs, ...liberada });
      dizer(`${alvo.ambiente.nome}: pendência ${resultado}`);
    }
  });
}
