/** A conta que a sessão usa e o cadastro pela pessoa. */
import type { Id } from "@app/base/identificadores";
import { fuso, type Instante, instante } from "@app/base/tempo";
import { exportarAtividadeDaConta } from "@app/servidor/atividade";
import type { Banco } from "@app/servidor/banco";
import type { Identidade } from "@app/servidor/identidade";
import {
  type Comando,
  type Contexto,
  definirServidor,
  type LeitorDeConta,
  type Transacao,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import {
  type Cadastro,
  RECUPERACAO_SEGUNDOS,
  recusaDeFuso,
  semEntrada,
  trocaDeFuso,
} from "./contrato.ts";
import {
  type Conta,
  capaEscolhida,
  escolhasDoTopo,
  FUSO_DE_RESERVA,
  formatosDoMenu,
  nomesDasCenas,
  recusaDaSenha,
  regiaoConhecida,
} from "./dominio.ts";
import { type Aceite, gravarAceites } from "./lib/aceites.ts";
import {
  type AoEncerrarAgente,
  agentesConectados,
  criarEncerrarAgente,
} from "./lib/agentes-servidor.ts";
import { aparelhosNaCopia } from "./lib/aparelhos-na-copia.ts";
import { aparelhosDaConta, desconectarOutrosAparelhos } from "./lib/aparelhos-servidor.ts";
import { mudarAparencia } from "./lib/aparencia-servidor.ts";
import {
  alterarCapaDoPainel,
  apagarFotoDaCapa,
  escolherCapaDoPainel,
  lerCapa,
  montadorDaCapa,
} from "./lib/capa-servidor.ts";
import { conta } from "./lib/entidade.ts";
import { fusoDaConta } from "./lib/fuso-da-conta.ts";
import { inventario } from "./lib/inventario.ts";
import {
  lerPreferenciaDoMenu,
  montarPreferenciaDoMenu,
  mudarPreferenciaDoMenu,
} from "./lib/menu-servidor.ts";
import { minhaConta } from "./lib/minha-conta.ts";
import { lerOnboarding, montarOnboarding, salvarOnboarding } from "./lib/onboarding.ts";
import { editarPerfil, lerPerfil } from "./lib/perfil.ts";
import { ehComumNoBrasil } from "./lib/senhas-comuns-br.ts";
import { SENHAS_VAZADAS } from "./lib/senhas-vazadas.ts";
import { tabelas } from "./lib/tabelas.ts";

/** Estado visível nos Ajustes; não substitui a conferência na reserva. */
export async function emailConfirmadoDaConta(contexto: Contexto): Promise<boolean> {
  const { rows } = await sql<{
    confirmado: boolean;
  }>`SELECT current_owner_email_confirmed() AS confirmado`.execute(contexto.banco);
  return rows[0]?.confirmado === true;
}

/** Endereço atual para preparar o envio; a autorização é conferida na reserva. */
export async function enderecoDaContaParaAviso(
  consultar: (
    consulta: string,
    parametros: readonly unknown[],
  ) => Promise<{ rows: { email: string }[] }>,
  titular: string,
): Promise<string | null> {
  const { rows } = await consultar('SELECT email FROM identity."user" WHERE id = $1', [titular]);
  return rows[0]?.email ?? null;
}

/** Conferida na mesma transação que reserva a entrega, inclusive a suspensão. */
export async function contaPodeReceberAviso(
  consultar: (
    consulta: string,
    parametros: readonly unknown[],
  ) => Promise<{ rows: { pode: boolean }[] }>,
  titular: string,
  endereco: string,
  resumosDoEndereco: readonly string[],
  agora: Instante,
): Promise<boolean> {
  const { rows } = await consultar(
    `SELECT EXISTS (
      SELECT 1 FROM identity."user" u
      WHERE u.id = $1 AND u.email = $2 AND u."emailVerified"
        AND public.conta_ativa_para_limpeza(u.id)
        AND identity.email_owner($2) = u.id
        AND NOT EXISTS (
          SELECT 1 FROM identity.email_suppression s
          WHERE s.address_hash = ANY($3::text[]) AND s.expires_at > $4::timestamptz
        )
    ) AS pode`,
    [titular, endereco, resumosDoEndereco, agora],
  );
  return rows[0]?.pode === true;
}

const ler: LeitorDeConta["ler"] = async (banco, titular) => {
  const linha = await tabelas(banco)
    .selectFrom("accounts")
    .select([
      "timezone",
      "created_at",
      // Na mesma ida ao banco: a trava do aceite é conferida a cada pedido.
      sql<Record<string, number> | null>`(
        SELECT json_object_agg(document, ultima) FROM (
          SELECT document, max(text_version) AS ultima FROM policy_acceptances
          WHERE owner_id = ${titular} GROUP BY document
        ) AS aceites
      )`.as("aceitos"),
    ])
    .where("owner_id", "=", titular)
    .executeTakeFirst();
  if (!linha) return null;
  // Região que o sistema deixou de conhecer não derruba a conta: a tela diz e oferece trocar.
  const regiao = regiaoConhecida(linha.timezone) ? fuso(linha.timezone) : FUSO_DE_RESERVA;
  return {
    fuso: regiao,
    aceitos: linha.aceitos ?? {},
    cadastro: instante(new Date(linha.created_at).toISOString()),
  };
};

/** O fuso é obrigatório: sem ele não há dia civil. */
async function criar(banco: Transacao, { titular, fuso: regiao }: Conta, agora: Instante) {
  await tabelas(banco)
    .insertInto("accounts")
    .values({ owner_id: titular, version: 1, timezone: fuso(regiao), created_at: agora })
    .execute();
  await sql`INSERT INTO account_profiles (owner_id) VALUES (${titular})`.execute(banco);
}

async function lerPerfilParaCopia(contexto: Parameters<typeof lerPerfil>[0]) {
  const perfil = await lerPerfil(contexto);
  return perfil
    ? {
        name: perfil.name,
        preferred_name: perfil.preferred_name,
        photo_id: perfil.photo_id,
        // A escolha que vale, também para quem nunca escolheu.
        panel_cover_choice: capaEscolhida({
          choice: perfil.panel_cover_choice,
          photo_id: perfil.panel_cover_id,
          focus_x: perfil.panel_focus_x,
          focus_y: perfil.panel_focus_y,
        }).choice,
        panel_cover_id: perfil.panel_cover_id,
        panel_focus_x: perfil.panel_focus_x,
        panel_focus_y: perfil.panel_focus_y,
      }
    : null;
}

/** Remove os dados deste módulo; a exclusão da conta é responsabilidade do fluxo completo. */
export async function excluirDoTitular({ banco, titular }: Pick<Contexto, "banco" | "titular">) {
  await sql`DELETE FROM account_onboarding WHERE owner_id = ${titular}`.execute(banco);
  await sql`DELETE FROM account_profiles WHERE owner_id = ${titular}`.execute(banco);
  await sql`UPDATE stored_objects SET current_key = NULL, current_version_id = NULL, current_sequence = NULL
    WHERE owner_id = ${titular} AND purpose IN ('foto_perfil', 'capa_painel')`.execute(banco);
  await sql`DELETE FROM stored_versions WHERE owner_id = ${titular} AND object_id IN
    (SELECT id FROM stored_objects WHERE owner_id = ${titular} AND purpose IN ('foto_perfil', 'capa_painel'))`.execute(
    banco,
  );
  await sql`DELETE FROM stored_keys WHERE owner_id = ${titular} AND object_id IN
    (SELECT id FROM stored_objects WHERE owner_id = ${titular} AND purpose IN ('foto_perfil', 'capa_painel'))`.execute(
    banco,
  );
  await sql`DELETE FROM stored_objects WHERE owner_id = ${titular} AND purpose IN ('foto_perfil', 'capa_painel')`.execute(
    banco,
  );
}

/** Trocar de fuso e recusar a sugestão são só do aplicativo: nenhum cliente autorizado faz. */
const editarConta = (campos: Comando["campos"]): Comando => ({
  operacao: "editar",
  entidade: conta,
  soNoAplicativo: true,
  escreveNaConta: true,
  ...(campos && { campos }),
});

export const contaNoServidor = {
  ...definirServidor({
    id: "conta",
    desativacao: {
      desativavel: false,
      motivo: "A Conta guarda o seu acesso e não pode ser desativada.",
    },
    nuncaDesliga: true,
    inventario,
    rotulosDeCapacidade: {
      "conta.ler": "Ler os dados da conta",
      "conta.escrever": "Alterar os dados e dispositivos da conta",
    },
    finalidadesDeArquivo: {
      capa_painel: {
        tamanhoMaximo: 10_000_000,
        imagem: true,
        tipos: ["image/jpeg", "image/png"],
        ladoMaximo: 4096,
        larguraMinima: 1224,
      },
      foto_perfil: {
        tamanhoMaximo: 10_000_000,
        imagem: true,
        tipos: ["image/jpeg", "image/png"],
        ladoMaximo: 1024,
      },
    },
    comandos: {
      mudarAparencia,
      mudarPreferenciaDoMenu,
      alterarCapaDoPainel,
      // Sem arquivos no servidor, a foto própria fica fora da escolha: `contaComArquivos` liga.
      escolherCapaDoPainel: escolherCapaDoPainel(false),
      apagarFotoDaCapa,
      editarPerfil,
      salvarOnboarding,
      encerrarAgente: criarEncerrarAgente(),
      desconectarOutrosAparelhos,
      trocarFuso: editarConta(trocaDeFuso),
      recusarFuso: editarConta(recusaDeFuso),
    },
    consultas: {
      minhaConta,
      fusoDaConta,
      agentesConectados,
      aparelhosDaConta,
      capaDoPainel: {
        soNoAplicativo: true,
        capacidadeDoAplicativo: "conta.ler",
        entrada: semEntrada,
        carregar: lerCapa,
        montar: montadorDaCapa(false),
      },
      onboarding: {
        soNoAplicativo: true,
        capacidadeDoAplicativo: "conta.ler",
        entrada: semEntrada,
        carregar: lerOnboarding,
        montar: montarOnboarding,
      },
      preferenciaDoMenu: {
        soNoAplicativo: true,
        capacidadeDoAplicativo: "conta.ler",
        entrada: semEntrada,
        carregar: lerPreferenciaDoMenu,
        montar: montarPreferenciaDoMenu,
      },
      perfilDaConta: {
        soNoAplicativo: true,
        entrada: semEntrada,
        carregar: lerPerfil,
        montar: (perfil) =>
          perfil
            ? {
                id: perfil.owner_id,
                version: perfil.version,
                name: perfil.name,
                preferred_name: perfil.preferred_name,
                email: perfil.email,
                fuso: perfil.fuso,
                photo_id: perfil.photo_id,
                links: perfil.links,
              }
            : null,
      },
    },
    copia: [
      { tipo: "onboarding_conta", consulta: "onboarding", vista: "sync_account_onboarding" },
      { tipo: "perfilDaConta", consulta: "perfilDaConta", vista: "sync_account_profile" },
      {
        tipo: "preferencia_do_menu",
        consulta: "preferenciaDoMenu",
        vista: "sync_menu_preferences",
      },
      { tipo: "capaDoPainel", consulta: "capaDoPainel", vista: "sync_panel_cover" },
    ],
    dadosDaConta: {
      partesAdicionais: [aparelhosNaCopia],
      leitura: {
        atividade: {
          titulo: "Dias de atividade",
          arquivo: "dias-de-atividade",
          campos: {
            day: { rotulo: "Dia", formato: "dia" },
            series: { rotulo: "Versão da lista de ações" },
          },
        },
        conta: {
          titulo: "Conta",
          arquivo: "conta",
          campos: {
            timezone: { rotulo: "Fuso horário" },
            declined_timezones: { rotulo: "Fusos que você recusou usar" },
            created_at: { rotulo: "Criada em", formato: "instante" },
          },
        },
        estadoDoEmail: {
          titulo: "Estado do e-mail",
          arquivo: "estado-do-email",
          campos: {
            pending_address: { rotulo: "Novo endereço pendente" },
            pending_at: { rotulo: "Pedido em", formato: "instante" },
            separated_at: { rotulo: "Separada em", formato: "instante" },
            expires_at: { rotulo: "Prazo", formato: "instante" },
            expired_at: { rotulo: "Marcada como vencida em", formato: "instante" },
          },
        },
        aparencia: {
          titulo: "Aparência",
          arquivo: "aparencia",
          campos: {
            theme: {
              rotulo: "Tema",
              codigos: ["sistema", "claro", "grafite"],
              valores: { sistema: "Igual ao sistema", claro: "Claro", grafite: "Grafite" },
            },
            transparency: { rotulo: "Transparência" },
            reduce_motion: { rotulo: "Reduzir movimento" },
          },
        },
        menu: {
          titulo: "Menu",
          arquivo: "menu",
          campos: {
            format: {
              rotulo: "Formato",
              codigos: [...formatosDoMenu],
              valores: { indice: "Índice", capsula: "Cápsula", veleiro: "Veleiro", borda: "Borda" },
            },
            menu_shortcuts: { rotulo: "Atalhos do menu, em ordem" },
            collapsed_groups: { rotulo: "Grupos recolhidos" },
            summaries: { rotulo: "Resumos no menu" },
          },
        },
        perfil: {
          titulo: "Perfil",
          arquivo: "perfil",
          campos: {
            name: { rotulo: "Nome de exibição" },
            preferred_name: { rotulo: "Nome para a saudação" },
            photo_id: { rotulo: "Foto", formato: "arquivo-da-copia" },
            panel_cover_choice: {
              rotulo: "Imagem do topo do Painel",
              codigos: [...escolhasDoTopo],
              valores: {
                ...nomesDasCenas,
                gravura_1: "Gravura 1",
                gravura_2: "Gravura 2",
                sem_imagem: "Sem imagem",
                foto_propria: "Foto própria",
              },
            },
            panel_cover_id: { rotulo: "Imagem do Painel", formato: "arquivo-da-copia" },
            panel_focus_x: { rotulo: "Foco horizontal da imagem" },
            panel_focus_y: { rotulo: "Foco vertical da imagem" },
          },
        },
        onboarding: {
          titulo: "Configuração inicial",
          arquivo: "configuracao-inicial",
          campos: {
            current_step: { rotulo: "Etapa atual" },
            completed_steps: { rotulo: "Etapas concluídas" },
            skipped_steps: { rotulo: "Etapas puladas" },
            finished_at: { rotulo: "Concluída em", formato: "instante" },
            resume_seen: { rotulo: "Convite de retomada mostrado" },
          },
        },
        atalhos: {
          titulo: "Atalhos pessoais",
          arquivo: "atalhos-pessoais",
          campos: {
            type: {
              rotulo: "Tipo",
              codigos: ["portfolio", "linkedin", "instagram"],
              valores: { portfolio: "Portfólio", linkedin: "LinkedIn", instagram: "Instagram" },
            },
            url: { rotulo: "Endereço" },
          },
        },
        aceites: {
          titulo: "Textos aceitos",
          arquivo: "textos-aceitos",
          campos: {
            document: {
              rotulo: "Documento",
              codigos: ["privacidade", "termos"],
              valores: { privacidade: "Política de privacidade", termos: "Termos de uso" },
            },
            text_version: { rotulo: "Versão do texto" },
            accepted_at: { rotulo: "Aceito em", formato: "instante" },
          },
        },
      },
      async exportar(contexto) {
        const { banco, titular } = contexto;
        const menu = (await lerPreferenciaDoMenu({ banco, titular })).linha;
        return {
          atividade: await exportarAtividadeDaConta(contexto),
          estadoDoEmail: (await sql`SELECT * FROM current_owner_email_state()`.execute(banco)).rows,
          conta: await tabelas(banco)
            .selectFrom("accounts")
            .select([
              "timezone",
              sql<string>`array_to_string(declined_timezones, ', ')`.as("declined_timezones"),
              "created_at",
            ])
            .where("owner_id", "=", titular as Id)
            .executeTakeFirst(),
          aparencia:
            (
              await sql`SELECT theme, transparency, reduce_motion FROM appearance WHERE owner_id = ${titular}`.execute(
                banco,
              )
            ).rows[0] ?? null,
          menu: menu
            ? {
                format: menu.format,
                menu_shortcuts: menu.menu_shortcuts.join(", "),
                collapsed_groups: menu.collapsed_groups.join(", "),
                summaries: menu.summaries,
              }
            : null,
          aceites: await tabelas(banco)
            .selectFrom("policy_acceptances")
            .select(["document", "text_version", "accepted_at"])
            .where("owner_id", "=", titular as Id)
            .orderBy("accepted_at")
            .orderBy("document")
            .execute(),
          perfil: await lerPerfilParaCopia({ banco, titular }),
          onboarding: await lerOnboarding({ banco, titular }).then((linha) =>
            linha
              ? {
                  current_step: linha.current_step,
                  completed_steps: linha.completed_steps.join(", "),
                  skipped_steps: linha.skipped_steps.join(", "),
                  finished_at: linha.finished_at?.toISOString() ?? null,
                  resume_seen: linha.resume_seen,
                }
              : null,
          ),
          atalhos: (await lerPerfil({ banco, titular }))?.links ?? [],
        };
      },
      // A linha da conta não sai aqui: ela é a última, na etapa final da exclusão, e leva
      // junto os aceites, a aparência e o menu.
      excluirDoTitular,
    },
  }),
  ler,
  criar,
};

/**
 * Grava o aceite e, se o acesso ainda não virou conta, cria a conta junto: ou os dois, ou nada.
 * Devolve só o que foi gravado agora.
 */
export const aceitar = (
  banco: Banco,
  titular: Id,
  textos: Readonly<Record<string, number>>,
  conta?: { fuso: string; agora: Instante },
) =>
  banco.comoPessoa(titular, async (transacao) => {
    if (conta) await criarSeFaltar(transacao, titular, conta);
    return gravarAceites(transacao, titular, textos);
  });

/**
 * Segura o acesso antes: a limpeza apaga o que não virou conta, e não pode levar este. Repetir
 * não cria outra nem muda a que existe.
 */
async function criarSeFaltar(
  banco: Transacao,
  titular: Id,
  { fuso: regiao, agora }: { fuso: string; agora: Instante },
) {
  const { rows } = await sql<{ existe: boolean }>`SELECT hold_current_access() AS existe`.execute(
    banco,
  );
  if (!rows[0]?.existe) throw new Error("O acesso não existe mais.");
  await tabelas(banco)
    .insertInto("accounts")
    .values({ owner_id: titular, version: 1, timezone: fuso(regiao), created_at: agora })
    .onConflict((conflito) => conflito.column("owner_id").doNothing())
    .execute();
  await sql`INSERT INTO account_profiles (owner_id) VALUES (${titular}) ON CONFLICT DO NOTHING`.execute(
    banco,
  );
}

const RECUSADAS = {
  has: (senha: string) => SENHAS_VAZADAS.has(senha) || ehComumNoBrasil(senha),
};

export function validarSenhaDaConta(senha: string, email: string) {
  return recusaDaSenha(senha, email, RECUSADAS);
}

/**
 * O que se recusa sem olhar o banco nem o e-mail de ninguém. A rota o usa antes da lista de quem
 * pode criar conta, para o e-mail da lista não responder diferente dos outros.
 */
export function recusaAntesDoAcesso(
  textos: Readonly<Record<string, number>>,
  { email, senha, aceite }: Pick<Cadastro, "email" | "senha" | "aceite">,
) {
  if (Object.keys(textos).some((documento) => !Object.hasOwn(aceite, documento))) {
    return { situacao: "sem_aceite" } as const;
  }
  const outros = Object.entries(aceite).some(([documento, versao]) => textos[documento] !== versao);
  if (outros) return { situacao: "texto_mudou" } as const;
  const motivo = recusaDaSenha(senha, email, RECUSADAS);
  return motivo ? ({ situacao: "senha_recusada", motivo } as const) : null;
}

export type ResultadoDoCadastro =
  | { situacao: "entrou"; conta: Id; cookies: string[]; aceitos: Aceite[] }
  | { situacao: "sem_aceite" }
  | { situacao: "texto_mudou" }
  | { situacao: "senha_recusada"; motivo: string }
  | { situacao: "email_em_uso" };

/**
 * Cria a conta e abre a sessão. Repetir com o mesmo e-mail e a mesma senha entra na conta já
 * criada, sem mudar nada nela: é como se recupera a resposta que se perdeu, ou o cadastro
 * que parou entre o acesso e a conta.
 */
export async function cadastrar(
  {
    identidade,
    banco,
    agora,
    textos,
    titularExistente,
    titularAcesso,
  }: {
    identidade: Pick<Identidade, "cadastrar"> & Partial<Pick<Identidade, "abrirSessao">>;
    banco: Banco;
    agora: Instante;
    /** A versão de agora de cada texto que se aceita para criar a conta. */
    textos: Readonly<Record<string, number>>;
    /** Se presente, retoma somente esta conta sem criar outra. */
    titularExistente?: string;
    titularAcesso?: string;
  },
  { nome, email, senha, fuso: regiao, aceite }: Cadastro,
): Promise<ResultadoDoCadastro> {
  // Antes de criar qualquer coisa: sem aceite não nasce nem o acesso. E antes de olhar o
  // e-mail: a recusa da senha não diz se ele existe.
  const recusa = recusaAntesDoAcesso(textos, { email, senha, aceite });
  if (recusa) return recusa;

  const titularEsperado = titularExistente ?? titularAcesso;
  const sessao = titularEsperado
    ? await identidade.abrirSessao?.({ email, senha })
    : await identidade.cadastrar({ nome, email, senha });
  if (!sessao || (titularEsperado && sessao.titular !== titularEsperado))
    return { situacao: "email_em_uso" };

  const { titular, cookies } = sessao;
  const aceitos = await aceitar(
    banco,
    titular,
    textos,
    titularExistente ? undefined : { fuso: regiao, agora },
  );
  return { situacao: "entrou", conta: titular, cookies, aceitos };
}

export async function solicitarRecuperacao(
  {
    identidade,
    origem,
    agora,
    enviar,
  }: {
    identidade: Pick<Identidade, "senhas">;
    origem: string;
    agora: Instante;
    enviar: (para: string, link: string) => void;
  },
  email: string,
) {
  const para = email.toLowerCase();
  const token = await identidade.senhas.emitirRecuperacao(para, agora, RECUPERACAO_SEGUNDOS);
  if (!token) return;
  const link = new URL("/nova-senha", origem);
  link.hash = token;
  enviar(para, link.href);
}

export async function mudarSenha(
  {
    identidade,
    agora,
    enviar,
  }: {
    identidade: Pick<Identidade, "senhas">;
    agora: Instante;
    enviar?: ((para: string, conta: string) => void) | undefined;
  },
  dados: { token: string; senha: string } | { pedido: Request; senhaAtual: string; senha: string },
) {
  const validar = (email: string) => recusaDaSenha(dados.senha, email, RECUSADAS);
  const resultado = await ("token" in dados
    ? identidade.senhas.redefinirSenha({ ...dados, agora }, validar)
    : identidade.senhas.trocarSenha(
        dados.pedido,
        { senha: dados.senha, senhaAtual: dados.senhaAtual, agora },
        validar,
      ));
  if (resultado.situacao === "trocada" && resultado.email) {
    enviar?.(resultado.email, resultado.titular);
  }
  return resultado;
}

/** Emite a prova pela identidade; falha de entrega não interfere no cadastro. */
export async function solicitarConfirmacao(
  {
    identidade,
    origem,
    agora,
    enviar,
  }: {
    identidade: Pick<Identidade, "confirmacaoDeEmail">;
    origem: string;
    agora: Instante;
    enviar: (
      para: string,
      link: string,
      codigo: string,
      tipo: "confirmacao" | "troca",
    ) => void | Promise<void>;
  },
  titular: Id,
) {
  const prova = await identidade.confirmacaoDeEmail.emitir(titular, agora);
  if (!prova) return false;
  const link = new URL("/confirmar-email", origem);
  link.hash = prova.token;
  await enviar(prova.email, link.href, prova.codigo, prova.tipo);
  return true;
}

/** A Conta de um servidor com os arquivos ligados: só aí a foto própria pode ser escolhida. */
export const contaComArquivos = (conta: typeof contaNoServidor): typeof contaNoServidor => ({
  ...conta,
  comandos: { ...conta.comandos, escolherCapaDoPainel: escolherCapaDoPainel(true) },
  consultas: {
    ...conta.consultas,
    capaDoPainel: { ...conta.consultas.capaDoPainel, montar: montadorDaCapa(true) },
  },
});

/** A mesma Conta, com o que a montagem faz sair junto quando a pessoa revoga um agente. */
export const contaComRevogacaoDeAgente = (aoEncerrar: AoEncerrarAgente) => ({
  ...contaNoServidor,
  comandos: { ...contaNoServidor.comandos, encerrarAgente: criarEncerrarAgente(aoEncerrar) },
});
