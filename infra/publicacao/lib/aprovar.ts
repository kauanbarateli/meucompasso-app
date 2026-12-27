/**
 * O único lugar que aprova, e o que alimenta a regra: lê os fatos, julga por `aprovacao.ts`,
 * aprova e grava a prova. Também traz para o banco o que só a hospedagem guardou.
 */
import { julgar, type Motivo } from "./aprovacao.ts";
import { atendeAprovada, type Hospedagem, type Publicacao } from "./hospedagem.ts";
import {
  type Anotacao,
  emAberto,
  type Liberar,
  oQueEspera,
  passa,
  pedirMudanca,
} from "./pendencia.ts";
import { lerPendencia, type Registro } from "./registro.ts";

/** Se a versão está no ar e aprovada no ambiente anterior. */
export type Conferida = (versao: string) => boolean | Promise<boolean>;

export interface Aprovar extends Liberar {
  anotacao: Anotacao;
  /** Só em ambiente que depende de outro. */
  conferidaAntes: Conferida | undefined;
}

/** Aprova o que o domínio atende, se a regra deixar. Devolve `null`, ou por que não aprovou. */
export async function aprovar(opcoes: Aprovar, publicacao: Publicacao): Promise<Motivo | null> {
  const { registro, hospedagem, anotacao, conferirSaude, conferidaAntes } = opcoes;
  const { versao, implantacao } = publicacao;
  if (await atendeAprovada(hospedagem, publicacao)) return null;
  const troca = await hospedagem.ultimaTroca();
  const provaAqui = await registro.provada(versao, implantacao);
  const motivo = julgar({
    versao,
    emAndamento: troca?.emAndamento === true,
    aberto: await oQueEspera(await emAberto(anotacao.pendencia, opcoes, troca), registro),
    tiradas: await registro.tiradas(),
    provaAqui,
    noAnterior: conferidaAntes ? !provaAqui && (await conferidaAntes(versao)) : null,
    saudavel: await passa(conferirSaude, publicacao),
  });
  if (motivo) return motivo;
  await pedirMudanca(
    anotacao,
    ["aprovar", versao],
    () => hospedagem.marcarConferida(publicacao),
    () => atendeAprovada(hospedagem, publicacao),
    { implantacao, aoVer: () => registro.provar(versao, implantacao) },
  );
  return null;
}

/**
 * O que vale para o ambiente seguinte: atendendo aqui, aprovada nesta implantação, e sem troca
 * em andamento nem retorno que falhou.
 */
export async function passouEm(hospedagem: Hospedagem, versao: string): Promise<boolean> {
  try {
    const noAr = await hospedagem.atual();
    if (noAr?.versao !== versao || !(await atendeAprovada(hospedagem, noAr))) return false;
    const troca = await hospedagem.ultimaTroca();
    return !(troca?.emAndamento || (troca?.tipo === "voltar" && troca.falhou));
  } catch (erro) {
    throw new Error(`Não dá para saber se ${versao} passou: ${(erro as Error).message}`);
  }
}

/**
 * O que a hospedagem guardou e o banco não: o retorno feito sem ele manda a origem para as
 * tiradas, e a aprovação que ficou sem prova, por um corte, ganha a prova se for a da mesma
 * implantação que se pediu. Todo comando com banco começa por aqui.
 */
export async function reconciliar(registro: Registro, hospedagem: Hospedagem): Promise<void> {
  const troca = await hospedagem.ultimaTroca();
  if (troca?.tipo === "voltar" && troca.origem && troca.origem !== troca.destino) {
    await registro.retornoVisto(troca.marca, troca.origem);
  }
  const pendencia = await lerPendencia(registro);
  for (const { tipo, destino, implantacao } of pendencia?.pedidos ?? []) {
    if (tipo !== "aprovar" || !destino || !implantacao) continue;
    if ((await hospedagem.aprovacao(destino)) === implantacao) {
      await registro.provar(destino, implantacao);
    }
  }
}
