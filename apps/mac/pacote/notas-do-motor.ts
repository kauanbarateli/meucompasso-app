/** Cadernos e notas sem rede no Mac: o envio guardado e a leitura sobre a cópia. */
import type { PortaDeDados } from "@app/cliente/dados";
import {
  cadernos,
  catalogoLocalDeNotas,
  comAsPorSair,
  comFila,
  haNotaPorSair,
  nota,
  notas,
  notasDoMotor,
} from "@app/notas/local";
import { criarEnvioGuardado, type MotorDoEnvio, semServico } from "./envio-guardado.ts";

type Nome = "cadernos" | "notas" | "nota";
const LOCAIS = new Set<string>(["cadernos", "notas", "nota"] satisfies Nome[]);

export function ligarNotasAoMotor<Porta extends PortaDeDados>(
  base: Porta,
  motor: MotorDoEnvio & { temLeituraConferida(): Promise<boolean> },
  aceitaDadosLocais: () => boolean,
  semRede: () => boolean,
): PortaDeDados & { retomar(): Promise<void> } {
  const { retomar, tentarSoltar, enviar } = criarEnvioGuardado({
    base,
    motor,
    aceitaDadosLocais,
    comandos: catalogoLocalDeNotas,
    temTexto: (changes) =>
      ["content", "title", "name"].some((campo) => Object.hasOwn(changes, campo)),
    textoParado: "Há um texto desta nota esperando você em Envio deste Mac. Resolva lá primeiro.",
    emOrdem: true,
  });

  async function lerLocal(nome: Nome, parametros?: Record<string, string>) {
    if (!aceitaDadosLocais()) return;
    const visao = await motor.visao();
    const linhas = notasDoMotor(visao);
    const temAlgo = linhas.notas.length > 0 || linhas.cadernos.length > 0;
    // Sem cópia conferida e sem nada daqui, "nenhuma nota" enganaria.
    if (!temAlgo && !(await motor.temLeituraConferida())) return;
    if (!aceitaDadosLocais()) return;
    if (nome === "cadernos") return { valor: cadernos(linhas) };
    if (nome === "notas") return { valor: notas(linhas, parametros) };
    const achada = nota(linhas, { id: parametros?.id ?? "" });
    // Fora da cópia, quem sabe é o serviço.
    if (achada) return { valor: comFila(achada, visao) };
  }

  /** A resposta do serviço com o que ainda está por sair. */
  async function somar(nome: Nome, resposta: unknown, parametros?: Record<string, string>) {
    if (!aceitaDadosLocais()) return resposta;
    const visao = await motor.visao();
    if (!aceitaDadosLocais()) return resposta;
    const somada = haNotaPorSair(visao)
      ? comAsPorSair(nome, resposta, visao, parametros)
      : resposta;
    return nome === "nota" ? comFila(somada, visao) : somada;
  }

  return {
    ...base,
    retomar,
    async consultar(nome, parametros, opcoes) {
      if (!LOCAIS.has(nome) || opcoes?.somenteServico) {
        return base.consultar(nome, parametros, opcoes);
      }
      const daqui = nome as Nome;
      await tentarSoltar();
      const local = () => lerLocal(daqui, parametros).catch(() => undefined);
      if (semRede()) {
        const lida = await local();
        if (lida) return lida.valor;
      }
      try {
        const resposta = await base.consultar(nome, parametros);
        // Sem o armazém, a resposta do serviço vale sozinha.
        return await somar(daqui, resposta, parametros).catch(() => resposta);
      } catch (erro) {
        const lida = semRede() || semServico(erro) ? await local() : undefined;
        if (lida) return lida.valor;
        throw erro;
      }
    },
    enviar,
  };
}
