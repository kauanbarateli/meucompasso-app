/**
 * Ocultar atalho e desativar módulo, por pessoa (MC04-03, ADR 0095). Os comandos gravam a escolha
 * na tabela única; quem responde se o módulo está ligado é `exigirModuloLigado`, ao lado do
 * interruptor da operação. Nada aqui toca os dados do módulo.
 */
import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import { sql } from "kysely";
import { z } from "zod";
import {
  type ComandoComImpedimento,
  type Contexto,
  type Desativacao,
  definirServidor,
  type Entidade,
  type Impedimento,
  type ModuloDeclarado,
  type ModuloNoServidor,
  parteDaContaPorId,
} from "./modulo.ts";

export const MODULO_DAS_ESCOLHAS = "modulos";

/** O Painel não é um módulo do serviço, mas a tela precisa dizer por que ele fica. */
const PAINEL = {
  modulo: "painel",
  nome: "Painel",
  motivo: "O Painel é a página inicial e não pode ser desativado.",
};

const nomeDoModulo = z.string().regex(/^[a-z0-9_-]{1,40}$/);
const escolhaNova = z.strictObject({
  module: nomeDoModulo,
  hidden: z.boolean(),
  disabled: z.boolean(),
});
const escolhaEditada = z.strictObject({ hidden: z.boolean(), disabled: z.boolean() }).partial();

export interface EscolhaDeModulo {
  modulo: string;
  nome: string;
  /** Nulos enquanto a pessoa não mexeu neste módulo: o primeiro ajuste cria o registro. */
  id: Id | null;
  version: number | null;
  oculto: boolean;
  desativado: boolean;
  desativavel: boolean;
  /** Por que não dá para desativar. Nulo em quem dá. */
  motivo: string | null;
  /** O que para ao desativar. Nulo em quem não dá para desativar. */
  para: Extract<Desativacao, { desativavel: true }>["para"] | null;
  /** O que acontece antes de desativar, como trancar. */
  antes: string | null;
}

export interface EscolhasDeModulos {
  modulos: readonly EscolhaDeModulo[];
}

interface Linha {
  id: Id;
  version: number;
  module: string;
  hidden: boolean;
  disabled: boolean;
  changed_at: Date;
  changed_channel: "web" | "mac";
}

async function linhaPorId({ banco, titular }: Contexto, id: Id) {
  const { rows } = await sql<Linha>`
    SELECT id, version, module, hidden, disabled, changed_at, changed_channel
      FROM module_settings WHERE owner_id = ${titular} AND id = ${id}
  `.execute(banco);
  return rows[0];
}

async function linhas({ banco, titular }: Contexto) {
  const { rows } = await sql<Linha>`
    SELECT id, version, module, hidden, disabled, changed_at, changed_channel
      FROM module_settings WHERE owner_id = ${titular} ORDER BY module
  `.execute(banco);
  return rows;
}

/**
 * O que estava na fila do módulo termina cancelado, sem efeito de fora, e marcado para a retomada
 * saber o que era. O que já começou confere a situação antes do efeito, na própria fila.
 */
async function cancelarPendentes(
  contexto: Contexto,
  modulo: string,
  segue: Extract<Desativacao, { desativavel: true }>["segue"],
) {
  const { banco, titular, agora } = contexto;
  const { rows } = await sql<{ id: Id; entity_type: string; entity_id: Id }>`
    SELECT id, entity_type, entity_id FROM jobs
     WHERE owner_id = ${titular} AND kind = ${modulo} AND status = 'pending'
  `.execute(banco);
  for (const trabalho of rows) {
    if (await segue?.(contexto, { tipo: trabalho.entity_type, id: trabalho.entity_id })) continue;
    await sql`
      UPDATE jobs SET status = 'canceled', finished_at = ${agora}, version = version + 1,
        error_type = 'Desativado', error_code = 'modulo_desativado'
       WHERE owner_id = ${titular} AND id = ${trabalho.id} AND status = 'pending'
    `.execute(banco);
  }
}

export function criarEscolhasDeModulos({
  modulos,
  nomes,
}: {
  /** O registro já montado: a pausa e a retomada são as dos módulos configurados. */
  modulos: () => readonly ModuloNoServidor[];
  nomes: Readonly<Record<string, string>>;
}): ModuloDeclarado {
  const doRegistro = (id: string) => modulos().find((modulo) => modulo.id === id);

  async function mudar(contexto: Contexto, id: string, desativado: boolean) {
    const desativacao = doRegistro(id)?.desativacao;
    if (!desativacao?.desativavel) return;
    if (desativado) {
      await cancelarPendentes(contexto, id, desativacao.segue);
      await desativacao.pausar(contexto);
    } else await desativacao.retomar(contexto);
  }

  const entidade: Entidade = {
    tipo: "modulo",
    async ler(contexto, id) {
      const linha = await linhaPorId(contexto, id);
      return linha
        ? {
            versao: linha.version,
            campos: { module: linha.module, hidden: linha.hidden, disabled: linha.disabled },
            alteradoEm: instante(linha.changed_at.toISOString()),
            canal: linha.changed_channel,
          }
        : null;
    },
    async inserir(contexto, id, { versao, campos, agora, canal }) {
      const { module, hidden, disabled } = escolhaNova.parse(campos);
      await sql`
        INSERT INTO module_settings (owner_id, id, version, module, hidden, disabled, created_at, changed_at, changed_channel)
        VALUES (${contexto.titular}, ${id}, ${versao}, ${module}, ${hidden}, ${disabled}, ${agora}, ${agora}, ${canal})
      `.execute(contexto.banco);
      if (disabled) await mudar(contexto, module, true);
    },
    async atualizar(contexto, id, { versao, campos, agora, canal }) {
      const antes = await linhaPorId(contexto, id);
      if (!antes) throw new Error("Escolha sem registro.");
      const hidden = (campos.hidden as boolean | undefined) ?? antes.hidden;
      const disabled = (campos.disabled as boolean | undefined) ?? antes.disabled;
      await sql`
        UPDATE module_settings SET hidden = ${hidden}, disabled = ${disabled},
          version = ${versao}, changed_at = ${agora}, changed_channel = ${canal}
         WHERE owner_id = ${contexto.titular} AND id = ${id}
      `.execute(contexto.banco);
      if (disabled !== antes.disabled) await mudar(contexto, antes.module, disabled);
    },
    async remover() {
      throw new Error("A escolha se desfaz mudando-a.");
    },
  };

  const recusa = (code: string, message: string): Impedimento => ({ code, message });

  /** Módulo desconhecido ou fechado para o titular é o mesmo que não existir. */
  async function impedimento(
    contexto: Contexto,
    id: Id,
    campos: Record<string, unknown>,
  ): Promise<Impedimento | null> {
    const atual = await linhaPorId(contexto, id);
    const nome = (campos.module as string | undefined) ?? atual?.module;
    const modulo = nome ? doRegistro(nome) : undefined;
    if (!modulo?.desativacao || modulo.liberado?.(contexto.titular) === false) {
      return recusa("modulo_desconhecido", "Esta área não existe.");
    }
    if (campos.disabled === true && !modulo.desativacao.desativavel) {
      return recusa("nao_desativavel", modulo.desativacao.motivo);
    }
    if (atual) return null;
    const outra = (await linhas(contexto)).some((linha) => linha.module === nome);
    return outra
      ? recusa("escolha_existente", "Esta área já foi ajustada. Atualize a tela.")
      : null;
  }

  const escrita = {
    soNoAplicativo: true,
    capacidadeDoAplicativo: "conta.escrever",
    entidade,
    impedimento,
  } as const;
  const criarEscolhaDeModulo: ComandoComImpedimento = {
    ...escrita,
    operacao: "criar",
    campos: escolhaNova,
  };
  const mudarEscolhaDeModulo: ComandoComImpedimento = {
    ...escrita,
    operacao: "editar",
    campos: escolhaEditada,
  };

  async function carregar(contexto: Contexto) {
    const escolhas = new Map((await linhas(contexto)).map((linha) => [linha.module, linha]));
    const listados = modulos().filter(
      ({ desativacao, liberado }) =>
        desativacao && !("foraDaLista" in desativacao) && liberado?.(contexto.titular) !== false,
    );
    return { escolhas, listados };
  }

  function montar({ escolhas, listados }: Awaited<ReturnType<typeof carregar>>) {
    const doModulo = ({ id, desativacao }: ModuloNoServidor): EscolhaDeModulo => {
      const escolha = escolhas.get(id);
      const dados = desativacao as Desativacao;
      return {
        modulo: id,
        nome: nomes[id] ?? id,
        id: escolha?.id ?? null,
        version: escolha?.version ?? null,
        oculto: escolha?.hidden ?? false,
        desativado: dados.desativavel && (escolha?.disabled ?? false),
        desativavel: dados.desativavel,
        motivo: dados.desativavel ? null : dados.motivo,
        para: dados.desativavel ? dados.para : null,
        antes: (dados.desativavel && dados.antes) || null,
      };
    };
    const painel: EscolhaDeModulo = {
      ...PAINEL,
      id: null,
      version: null,
      oculto: false,
      desativado: false,
      desativavel: false,
      para: null,
      antes: null,
    };
    return { modulos: [painel, ...listados.map(doModulo)] } satisfies EscolhasDeModulos;
  }

  const naCopia = parteDaContaPorId(
    "escolhas_de_modulo",
    ({ banco, titular }) =>
      banco
        .selectFrom("module_settings")
        .select(["id", "module", "hidden", "disabled", "changed_at"])
        .where("owner_id", "=", titular),
    "id",
    {
      leitura: {
        titulo: "Áreas do menu e áreas desativadas",
        arquivo: "areas",
        omitir: ["id"],
        campos: {
          module: { rotulo: "Área" },
          hidden: { rotulo: "Fora do menu" },
          disabled: { rotulo: "Desativada" },
          changed_at: { rotulo: "Alterada em", formato: "instante" },
        },
      },
    },
  );

  return definirServidor({
    id: MODULO_DAS_ESCOLHAS,
    nuncaDesliga: true,
    desativacao: {
      desativavel: false,
      motivo: "As escolhas de área continuam sempre.",
      foraDaLista: true,
    },
    rotulosDeCapacidade: {},
    comandos: { criarEscolhaDeModulo, mudarEscolhaDeModulo },
    consultas: {
      escolhasDeModulos: {
        soNoAplicativo: true,
        capacidadeDoAplicativo: "conta.ler",
        entrada: z.strictObject({}),
        carregar,
        montar,
      },
    },
    inventario: [
      {
        tabela: "public.module_settings",
        colunas: {
          owner_id: "identificacao",
          id: "tecnico",
          version: "tecnico",
          module: "texto",
          hidden: "texto",
          disabled: "texto",
          created_at: "tecnico",
          changed_at: "tecnico",
          changed_channel: "tecnico",
        },
        guarda: "Quais áreas você tirou do menu e quais desativou.",
        para: "Montar o seu menu e parar o que você desativou.",
        prazo: "Enquanto a conta existir.",
        recebe: ["hospedagem", "banco"],
      },
    ],
    dadosDaConta: {
      partes: [naCopia],
      async exportar(contexto: Contexto) {
        return { escolhas: await linhas(contexto) };
      },
      async excluirDoTitular({ banco, titular }: Contexto) {
        await sql`DELETE FROM module_settings WHERE owner_id = ${titular}`.execute(banco);
      },
    },
  });
}
