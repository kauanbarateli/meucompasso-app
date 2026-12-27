/**
 * Hábitos sobre o motor do Mac: a rotina sai da cópia com a fila por cima, e marcar ou desfazer
 * entra na fila. Divide o motor com as tarefas, sem mexer na lista nem na contagem delas.
 */
import { type Id, identificador } from "@app/base/identificadores";
import type { Relogio } from "@app/base/relogio";
import { type DiaCivil, diaCivilDe } from "@app/base/tempo";
import type { PortaDeDados } from "@app/cliente/dados";
import { campoDoDia, diaDoCampo } from "@app/habitos/contrato";
import type { DiaConfirmado } from "@app/habitos/dominio";
import type { EscritaDeHabitosNoMac, EstadoDosHabitosNoMac } from "@app/habitos/interface";
import {
  detalheDoHabito,
  leituraDosHabitosDoMotor,
  listaDeHabitos,
  marcasNaFila,
  motivoDaMarcaPresa,
  rotinaDeHabitos,
} from "@app/habitos/local";
import type { Visao } from "@app/sync/motor";
import type { Comando, Recibo } from "@app/sync/protocolo";
import type { criarSincronizacaoDoMac } from "./sincronizacao.ts";

const CONSULTAS_LOCAIS = new Set(["rotinaDeHabitos", "listaDeHabitos", "detalheDoHabito"]);
/** O que dá para mandar de novo sem mudar nada. O resto a pessoa refaz no próprio dia. */
const TENTAVEIS = new Set(["conferir", "atencao"]);

type Motor = ReturnType<typeof criarSincronizacaoDoMac>;

export interface FonteDosHabitos {
  dados: PortaDeDados;
  motor: Motor;
  observar(ouvir: () => void): () => void;
  observarRecibos(ouvir: (comando: Comando, recibo: Recibo) => void): () => void;
}

export function ligarHabitosAoMotor(
  { dados: base, motor, observar, observarRecibos }: FonteDosHabitos,
  relogio: Relogio,
  aceitaDadosLocais: () => boolean,
  semRede: () => boolean,
) {
  const ouvintes = new Set<() => void>();
  let estado: EstadoDosHabitosNoMac = { revisao: 0, presas: [] };
  let escrito = "";
  let porEnviar = false;
  let diasNaFila = new Set<string>();
  let ultimaMarca: Promise<unknown> = Promise.resolve();
  let confirmados: DiaConfirmado[] = [];
  let encerrada = false;

  const hoje = () => diaCivilDe(relogio.agora(), motor.fuso());

  async function atualizar() {
    let visao: Visao;
    try {
      visao = await motor.visao();
    } catch {
      // A leitura da tela apresenta a falha se o armazém não tiver aberto.
      return;
    }
    if (encerrada) return;
    const marcas = marcasNaFila(visao);
    porEnviar = marcas.some((marca) => !marca.presa);
    diasNaFila = new Set(marcas.map(({ id, dia }) => `${id}:${dia}`));
    const agora = JSON.stringify([visao.registros.filter(({ type }) => type === "habito"), marcas]);
    if (agora === escrito) return;
    escrito = agora;
    const dia = hoje();
    estado = {
      revisao: estado.revisao + 1,
      presas: marcas.flatMap(({ operacao, id, dia: marcadoEm, marcado, presa, estado }) =>
        presa
          ? [
              {
                operacao,
                id,
                dia: marcadoEm,
                marcado,
                motivo: motivoDaMarcaPresa(visao, operacao, dia) ?? "",
                podeTentar: TENTAVEIS.has(estado),
              },
            ]
          : [],
      ),
    };
    for (const ouvir of ouvintes) ouvir();
  }

  const soltarVisao = observar(() => void atualizar());
  const soltarRecibos = observarRecibos((comando, recibo) => {
    const [campo] = Object.keys(comando.changes);
    if (comando.command !== "marcarDia" && comando.command !== "desmarcarDia") return;
    if (!campo || recibo.result !== "applied" || recibo.version === null) return;
    confirmados.push({
      id: comando.entity_id,
      dia: diaDoCampo(campo),
      marcado: comando.command === "marcarDia",
      versao: recibo.version,
    });
  });
  const primeiraLeitura = atualizar();

  async function lerLocal(nome: string, parametros?: Record<string, string>) {
    if (!aceitaDadosLocais()) return;
    const visao = await motor.visao();
    // Sem nenhum hábito, a cópia não diz que não há: logo depois de atualizar o app ela só tem
    // tarefas. Melhor a falta de leitura do que "nenhum hábito" para quem tem.
    if (!visao.registros.some(({ type }) => type === "habito") || !aceitaDadosLocais()) return;
    const leitura = leituraDosHabitosDoMotor(visao);
    const quando = { agora: relogio.agora(), fuso: motor.fuso() };
    if (nome === "rotinaDeHabitos") return rotinaDeHabitos(leitura, quando);
    if (nome === "listaDeHabitos") return listaDeHabitos(leitura);
    if (!parametros?.id) return null;
    return detalheDoHabito(leitura, { id: identificador(parametros.id) as Id }, quando);
  }

  async function lerSeDisponivel(nome: string, parametros?: Record<string, string>) {
    const leitura = await lerLocal(nome, parametros).catch(() => undefined);
    if (aceitaDadosLocais()) return leitura;
  }

  const dados: PortaDeDados = {
    ...base,
    async consultar(nome, parametros, opcoes) {
      if (!CONSULTAS_LOCAIS.has(nome) || opcoes?.somenteServico)
        return base.consultar(nome, parametros, opcoes);
      await primeiraLeitura;
      if (aceitaDadosLocais() && (semRede() || porEnviar)) {
        const local = await lerSeDisponivel(nome, parametros);
        if (local !== undefined) return local;
      }
      try {
        const resposta = await base.consultar(nome, parametros);
        if (semRede()) return (await lerSeDisponivel(nome, parametros)) ?? resposta;
        return resposta;
      } catch (erro) {
        if (semRede()) {
          const local = await lerSeDisponivel(nome, parametros);
          if (local !== undefined) return local;
        }
        throw erro;
      }
    },
  };

  async function registroDe(id: string) {
    return (await motor.visao()).registros.find(
      (registro) => registro.entity_id === id && registro.type === "habito",
    );
  }

  async function marcarAgora(id: string, dia: DiaCivil, marcado: boolean) {
    if (encerrada || !aceitaDadosLocais()) return false;
    // O hábito criado há pouco pode não ter chegado à cópia.
    if (!(await registroDe(id))) await motor.retomar();
    if (!(await registroDe(id))) return false;
    const presa = marcasNaFila(await motor.visao()).find(
      (marca) => marca.presa && marca.id === id && marca.dia === dia,
    );
    // O clique novo no mesmo dia é a escolha da pessoa sobre a marca que tinha parado.
    if (presa) await motor.resolver(id, { tipo: "descartar", operacao: presa.operacao }, "habito");
    const visto = await registroDe(id);
    if (!visto || encerrada || !aceitaDadosLocais()) return false;
    const campo = campoDoDia(dia);
    await motor.registrar({
      command: marcado ? "marcarDia" : "desmarcarDia",
      entityId: id,
      // "Visto" é o que o botão mostrava: o dia sem marca não tem campo na cópia.
      visto: { ...visto, fields: { ...visto.fields, [campo]: !marcado } },
      changes: { [campo]: marcado },
    });
    porEnviar = true;
    confirmados = confirmados.filter((outro) => outro.id !== id || outro.dia !== dia);
    await atualizar();
    return true;
  }

  /** Um clique de cada vez: cada um parte do que o anterior gravou. */
  function marcar(id: string, dia: DiaCivil, marcado: boolean) {
    const feita = ultimaMarca.then(() => marcarAgora(id, dia, marcado));
    ultimaMarca = feita.catch(() => {});
    return feita;
  }

  async function presaDe(operacao: string) {
    const visao = await motor.visao();
    const pendencia = visao.pendencias.find((outra) => outra.operationId === operacao);
    if (!pendencia || !aceitaDadosLocais()) throw new Error("A marca mudou. Confira de novo.");
    return pendencia;
  }

  const escrita: EscritaDeHabitosNoMac = {
    marcar,
    async tentar(operacao) {
      const { entityId, atual } = await presaDe(operacao);
      await motor.resolver(entityId, { tipo: "enviar", operacao, visto: atual }, "habito");
      await atualizar();
      void motor.retomar();
    },
    async descartar(operacao) {
      const { entityId } = await presaDe(operacao);
      await motor.resolver(entityId, { tipo: "descartar", operacao }, "habito");
      await atualizar();
      void motor.retomar();
    },
    estado: () => estado,
    observar(ouvir) {
      ouvintes.add(ouvir);
      return () => {
        ouvintes.delete(ouvir);
      };
    },
    recolherConfirmados() {
      // O recibo chega antes de a fila se mexer: enquanto o dia estiver nela, ele espera aqui.
      const naFila = ({ id, dia }: DiaConfirmado) => diasNaFila.has(`${id}:${dia}`);
      const recolhidos = confirmados.filter((outro) => !naFila(outro));
      if (recolhidos.length > 0) confirmados = confirmados.filter(naFila);
      return recolhidos;
    },
  };

  return {
    dados,
    escrita,
    encerrar() {
      encerrada = true;
      ouvintes.clear();
      soltarVisao();
      soltarRecibos();
    },
  };
}
