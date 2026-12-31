/**
 * CLI do Neon de mentira: guarda cada pedido e responde no formato do `neon` 9.23.0 com
 * `--output json`, com um projeto em memória que começa só com a branch de produção.
 *
 * Como o de verdade, `roles create` e `databases create` sem `--branch` agem na branch padrão,
 * que é a produção.
 */
import type { Executar, Saida } from "../cli.ts";

export const PROJETO = "projeto-sintetico-123";
/** A branch padrão do projeto de mentira. O código não conhece o id: pergunta ao Neon. */
export const PRODUCAO = "br-producao-sintetica";
/** O nome que o Neon dá ao projeto. Escrever pede que se diga qual é. */
export const NOME_DO_PROJETO = "ensaio-sintetico";
/** Tem a cara da senha que o Neon gera. Não pode aparecer em lugar nenhum. */
export const MARCADOR = "npg_MarcadorSintetico0";

export interface Ramo {
  id: string;
  project_id: string;
  name: string;
  default: boolean;
  primary: boolean;
  protected: boolean;
  parent_id?: string;
  expires_at?: string;
  created_at: string;
  endpoint: string;
  compute_time_seconds: number;
  active_time_seconds: number;
  data_transfer_bytes: number;
  papeis: string[];
  bancos: string[];
}

export interface Defeitos {
  /** Troca a resposta de um verbo antes de ela sair. */
  adulterar?: (verbo: string, resposta: unknown) => unknown;
  /** Faz um verbo falhar. `depois` falha com o efeito já feito, como uma rede que cai. */
  falhar?: (verbo: string) => { erro: string; depois?: boolean } | undefined;
  /** O pedido de criação ou de volta é aceito, e o efeito só aparece em `chegar()`. */
  atrasar?: (verbo: string) => boolean;
  relogio?: () => Date;
}

const novoRamo = (id: string, name: string, extras: Partial<Ramo> = {}): Ramo => ({
  id,
  project_id: PROJETO,
  name,
  default: false,
  primary: false,
  protected: false,
  endpoint: `ep-${id.slice(3)}`,
  created_at: new Date().toISOString(),
  compute_time_seconds: 0,
  active_time_seconds: 0,
  data_transfer_bytes: 0,
  papeis: ["neondb_owner"],
  bancos: ["neondb"],
  ...extras,
});

/** `branches get` é `get`; `roles create` é `roles`; o resto é o primeiro argumento. */
const verboDe = (argumentos: readonly string[]) =>
  argumentos[0] === "branches" ? (argumentos[1] ?? "") : (argumentos[0] ?? "");

export interface Guardado {
  ramos: Ramo[];
  criadas: number;
}

export function simuladorDoNeon(defeitos: Defeitos = {}, guardado?: Guardado) {
  const inicial = guardado?.ramos ?? [
    novoRamo(PRODUCAO, "production", {
      default: true,
      primary: true,
      created_at: "2026-01-01T00:00:00.000Z",
    }),
  ];
  const ramos = new Map<string, Ramo>(inicial.map((ramo) => [ramo.id, ramo]));
  const pedidos: string[][] = [];
  let criadas = guardado?.criadas ?? 0;
  const atrasados: (() => void)[] = [];
  const nascida = () => ({ created_at: (defeitos.relogio?.() ?? new Date()).toISOString() });
  /** O efeito de um pedido aceito: agora, ou quando o teste mandar. */
  const fazer = (verbo: string, efeito: () => void) => {
    if (defeitos.atrasar?.(verbo)) atrasados.push(efeito);
    else efeito();
  };
  const chegar = () => {
    for (const efeito of atrasados.splice(0)) efeito();
  };

  const ok = (resposta: unknown): Saida => ({
    codigo: 0,
    saida: typeof resposta === "string" ? resposta : `${JSON.stringify(resposta, null, 2)}\n`,
    erro: "",
  });
  const falha = (erro: string): Saida => ({ codigo: 1, saida: "", erro: `ERROR: ${erro}\n` });

  function opcao(argumentos: readonly string[], nome: string) {
    const em = argumentos.indexOf(nome);
    return em === -1 ? undefined : argumentos[em + 1];
  }

  function atender(verbo: string, argumentos: readonly string[]): Saida {
    const responder = (resposta: unknown) =>
      ok(defeitos.adulterar ? defeitos.adulterar(verbo, resposta) : resposta);

    if (verbo === "list") return responder([...ramos.values()]);

    if (verbo === "projects") {
      const id = argumentos[2];
      return responder({ id, name: id === PROJETO ? NOME_DO_PROJETO : "outro-qualquer" });
    }

    if (verbo === "create") {
      const id = `br-temporaria-${++criadas}`;
      const cu = Number(opcao(argumentos, "--cu"));
      const ramo = novoRamo(id, opcao(argumentos, "--name") ?? "", {
        parent_id: opcao(argumentos, "--parent") ?? PRODUCAO,
        expires_at: opcao(argumentos, "--expires-at") ?? "",
        ...nascida(),
      });
      fazer(verbo, () => ramos.set(id, ramo));
      return responder({
        branch: ramo,
        endpoints: [
          { id: ramo.endpoint, autoscaling_limit_min_cu: cu, autoscaling_limit_max_cu: cu },
        ],
        // Sem `--no-secrets`, o CLI devolve o endereço com a senha.
        ...(argumentos.includes("--no-secrets")
          ? {}
          : {
              connection_uris: [{ connection_uri: `postgresql://neondb_owner:${MARCADOR}@x/y` }],
            }),
      });
    }

    if (verbo === "roles" || verbo === "databases") {
      const ramo = ramos.get(opcao(argumentos, "--branch") ?? PRODUCAO);
      const nome = opcao(argumentos, "--name") ?? "";
      if (!ramo) return falha("Branch not found");
      if (verbo === "roles") {
        ramo.papeis.push(nome);
        // A API devolve a senha do papel novo na própria resposta.
        return responder({ name: nome, password: MARCADOR, branch_id: ramo.id });
      }
      const dono = opcao(argumentos, "--owner-name") ?? "";
      if (!ramo.papeis.includes(dono)) return falha(`role ${dono} not found`);
      ramo.bancos.push(nome);
      return responder({ name: nome, owner_name: dono, branch_id: ramo.id });
    }

    const ramo = ramos.get(argumentos[verbo === "connection-string" ? 1 : 2] ?? "");
    if (!ramo) return falha("Branch not found");

    if (verbo === "get") return responder(ramo);

    if (verbo === "connection-string") {
      const papel = opcao(argumentos, "--role-name") ?? "neondb_owner";
      const banco = opcao(argumentos, "--database-name") ?? "neondb";
      if (!ramo.papeis.includes(papel)) return falha(`role ${papel} not found`);
      if (!ramo.bancos.includes(banco)) return falha(`database ${banco} not found`);
      const host = argumentos.includes("--pooled") ? `${ramo.endpoint}-pooler` : ramo.endpoint;
      return responder(
        `postgresql://${papel}:${MARCADOR}@${host}.sa-east-1.aws.neon.tech/${banco}?sslmode=require&channel_binding=require\n`,
      );
    }

    if (verbo === "restore") {
      const nome = opcao(argumentos, "--preserve-under-name");
      if (!nome) return falha("preserve_under_name is required");
      const id = `br-copia-${++criadas}`;
      const mae = ramo.parent_id ? { parent_id: ramo.parent_id } : {};
      const copia = novoRamo(id, nome, { ...mae, ...nascida() });
      fazer(verbo, () => {
        ramos.set(id, copia);
        if (ramos.has(ramo.id)) ramo.parent_id = id;
      });
      return responder({ restored_branch: ramo, backup_branch: copia });
    }

    if (verbo === "delete") {
      if (ramo.default) return falha("cannot delete the default branch");
      if ([...ramos.values()].some((outro) => outro.parent_id === ramo.id)) {
        return falha("cannot delete branch with children");
      }
      ramos.delete(ramo.id);
      return responder(ramo);
    }

    return falha(`comando que o simulador não conhece: ${verbo}`);
  }

  const executar: Executar = async (argumentos) => {
    pedidos.push([...argumentos]);
    const verbo = verboDe(argumentos);
    const defeito = defeitos.falhar?.(verbo);
    if (defeito && !defeito.depois) return falha(defeito.erro);
    const saida = atender(verbo, argumentos);
    return defeito ? falha(defeito.erro) : saida;
  };

  const verbos = () => pedidos.map(verboDe);

  /** Uma branch que já estava no projeto, criada por outra pessoa. */
  const acrescentar = (id: string, name: string, extras: Partial<Ramo> = {}) =>
    ramos.set(id, novoRamo(id, name, { parent_id: PRODUCAO, ...nascida(), ...extras }));

  const guardar = (): Guardado => ({ ramos: [...ramos.values()], criadas });

  return { executar, ramos, pedidos, verbos, acrescentar, guardar, chegar };
}
