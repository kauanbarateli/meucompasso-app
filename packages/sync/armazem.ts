import type { Armazem, Marcos, Pendencia, RegistroLocal, Transacao } from "./motor.ts";

interface EntradaDaFila {
  ordem: number;
  pendencia: Pendencia;
}

export interface EstadoDoArmazem {
  copia: Record<string, RegistroLocal>;
  carga: Record<string, RegistroLocal>;
  fila: Record<string, EntradaDaFila>;
  marcos: Marcos;
}

export interface LinhaDoArmazem {
  id: string;
  valor: RegistroLocal | EntradaDaFila | Marcos;
}

export type AlteracaoDoArmazem =
  | ({ tipo: "gravar" } & LinhaDoArmazem)
  | { tipo: "apagar"; id: string }
  | { tipo: "descartar_carga" | "publicar_carga" };

export interface PortaDoArmazem {
  carregar(): Promise<{ revisao: string; linhas: LinhaDoArmazem[] }>;
  gravar(revisao: string, alteracoes: readonly AlteracaoDoArmazem[]): Promise<string>;
}

export function estadoVazio(): EstadoDoArmazem {
  return {
    copia: {},
    carga: {},
    fila: {},
    marcos: { cursor: null, epoca: null, horaDoServidor: null, restaurando: false, paginas: 0 },
  };
}

function restaurar(linhas: readonly LinhaDoArmazem[]): EstadoDoArmazem {
  const estado = estadoVazio();
  for (const { id, valor } of linhas) {
    if (id === "marcos") estado.marcos = valor as Marcos;
    else {
      const separador = id.indexOf(".");
      const parte = id.slice(0, separador);
      const chave = id.slice(separador + 1);
      if (parte === "copia" || parte === "carga") estado[parte][chave] = valor as RegistroLocal;
      if (parte === "fila") estado.fila[chave] = valor as EntradaDaFila;
    }
  }
  return estado;
}

export function transacaoSobre(
  estado: EstadoDoArmazem,
  anotar: (alteracao: AlteracaoDoArmazem) => void = () => {},
): Transacao {
  const chaveDoRegistro = (registro: Pick<RegistroLocal, "type" | "entity_id">) =>
    `${encodeURIComponent(registro.type)}~${registro.entity_id}`;
  // Com o tipo, a chave é a atual ou a antiga, sem ele: procura só nas duas. Percorrer a cópia a
  // cada gravação fica caro quando um pedido grava milhares.
  const chavesDe = (parte: "copia" | "carga", entityId: string, type?: string) =>
    (type === undefined
      ? Object.keys(estado[parte])
      : [chaveDoRegistro({ type, entity_id: entityId }), entityId]
    ).filter((chave) => {
      const registro = estado[parte][chave];
      return registro?.entity_id === entityId && (type === undefined || registro.type === type);
    });
  const apagarRegistro = (parte: "copia" | "carga") => (entityId: string, type?: string) => {
    for (const chave of chavesDe(parte, entityId, type)) {
      delete estado[parte][chave];
      anotar({ tipo: "apagar", id: `${parte}.${chave}` });
    }
  };
  const gravarRegistro = (parte: "copia" | "carga") => (registro: RegistroLocal) => {
    // Substitui também a chave antiga, que não incluía o tipo.
    apagarRegistro(parte)(registro.entity_id, registro.type);
    const chave = chaveDoRegistro(registro);
    estado[parte][chave] = registro;
    anotar({ tipo: "gravar", id: `${parte}.${chave}`, valor: registro });
  };
  function guardarPendencia(pendencia: Pendencia, ordem: number) {
    const id = pendencia.comando.operation_id;
    const valor = { ordem, pendencia };
    estado.fila[id] = valor;
    anotar({ tipo: "gravar", id: `fila.${id}`, valor });
  }
  return {
    registro: (entityId, type) => {
      const chaves = chavesDe("copia", entityId, type);
      if (chaves.length > 1) throw new Error("Identificador ambíguo: informe o tipo.");
      return chaves[0] === undefined ? undefined : estado.copia[chaves[0]];
    },
    registros: () => Object.values(estado.copia),
    gravar: gravarRegistro("copia"),
    apagar: apagarRegistro("copia"),
    descartarCarga: () => {
      estado.carga = {};
      anotar({ tipo: "descartar_carga" });
    },
    gravarNaCarga: gravarRegistro("carga"),
    apagarDaCarga: apagarRegistro("carga"),
    trocarCopiaPelaCarga: () => {
      estado.copia = estado.carga;
      estado.carga = {};
      anotar({ tipo: "publicar_carga" });
    },
    fila: () =>
      Object.values(estado.fila)
        .sort((a, b) => a.ordem - b.ordem)
        .map(({ pendencia }) => pendencia),
    enfileirar: (pendencia) => {
      const ultima = Object.values(estado.fila).reduce(
        (maximo, { ordem }) => Math.max(maximo, ordem),
        0,
      );
      guardarPendencia(pendencia, ultima + 1);
    },
    atualizar: (pendencia) => {
      const entrada = estado.fila[pendencia.comando.operation_id];
      if (entrada) guardarPendencia(pendencia, entrada.ordem);
    },
    retirar: (operationId) => {
      delete estado.fila[operationId];
      anotar({ tipo: "apagar", id: `fila.${operationId}` });
    },
    marcos: () => ({ ...estado.marcos }),
    marcar: (novos) => {
      estado.marcos = { ...estado.marcos, ...novos };
      anotar({ tipo: "gravar", id: "marcos", valor: estado.marcos });
    },
  };
}

/**
 * O armazém nativo aplica o conjunto de mudanças em uma única transação e confirma a revisão.
 *
 * Por padrão cada transação trabalha sobre uma cópia inteira do que está salvo. Com `copiaRasa`,
 * copia só as listas, para não percorrer a cada pedido o que ele nem lê: a transação entrega o
 * próprio registro salvo, e quem a usa grava um novo, sem nunca mudar o que leu.
 */
export function armazemPersistente(
  titular: string,
  porta: PortaDoArmazem,
  { copiaRasa = false } = {},
): Armazem {
  const rascunhar = ({ copia, carga, fila, marcos }: EstadoDoArmazem): EstadoDoArmazem => ({
    copia: { ...copia },
    carga: { ...carga },
    fila: { ...fila },
    marcos,
  });
  let salvo: { estado: EstadoDoArmazem; revisao: string } | undefined;
  let anterior: Promise<unknown> = Promise.resolve();
  return {
    titular,
    transacao(trabalho) {
      const resultado = anterior.then(async () => {
        if (!salvo) {
          const { revisao, linhas } = await porta.carregar();
          salvo = { estado: restaurar(linhas), revisao };
        }
        const rascunho = (copiaRasa ? rascunhar : structuredClone)(salvo.estado);
        const alteracoes: AlteracaoDoArmazem[] = [];
        const valor = trabalho(transacaoSobre(rascunho, (alteracao) => alteracoes.push(alteracao)));
        if (alteracoes.length) {
          try {
            salvo = { estado: rascunho, revisao: await porta.gravar(salvo.revisao, alteracoes) };
          } catch (erro) {
            // Sem resposta, a próxima leitura confere o que de fato ficou no disco.
            salvo = undefined;
            throw erro;
          }
        }
        return structuredClone(valor);
      });
      anterior = resultado.catch(() => {});
      return resultado;
    },
  };
}
