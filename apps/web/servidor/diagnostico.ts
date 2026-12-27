import type { Relogio } from "@app/base/relogio";
import { criarBanco } from "@app/servidor/banco";
import {
  catalogoDeDiagnostico,
  criarEntregaDiagnostica,
  criarGuardaDiagnostica,
  type EnviarAlerta,
  filtrarDiagnostico,
} from "@app/servidor/diagnostico";
import type { ModuloNoServidor } from "@app/servidor/modulo";
import { after } from "next/server.js";
import { TELAS_DO_DIAGNOSTICO } from "../telas/telas-do-diagnostico.ts";

export function montarDiagnostico({
  connectionString,
  modulos,
  relogio,
  enviarAlerta,
}: {
  connectionString: string;
  modulos: readonly ModuloNoServidor[];
  relogio: Relogio;
  enviarAlerta?: EnviarAlerta;
}) {
  const ativo = process.env.DIAGNOSTICO_ATIVO === "1";
  const banco = criarBanco({
    connectionString,
    max: 1,
    connectionTimeoutMillis: 500,
    query_timeout: 2_000,
    statement_timeout: 2_000,
  });
  const catalogo = catalogoDeDiagnostico(modulos);
  catalogo.interface = new Set(Object.keys(TELAS_DO_DIAGNOSTICO));
  catalogo.comando = new Set([...(catalogo.comando ?? []), "arquivos"]);
  catalogo.consulta = new Set([...(catalogo.consulta ?? []), "arquivos"]);
  const guarda = criarGuardaDiagnostica({
    banco,
    catalogo,
    ...(enviarAlerta && { enviarAlerta }),
  });
  let falhasDeManutencao = 0;
  const registrarNoProcesso = (entrada: unknown) => {
    const registro = filtrarDiagnostico(entrada, catalogo);
    if (registro) console.error(JSON.stringify(registro));
  };
  const entrega = criarEntregaDiagnostica({
    relogio,
    depois: after,
    async salvar(registros) {
      try {
        await guarda.gravar(registros, relogio.agora());
      } catch (erro) {
        for (const { registro } of registros) registrarNoProcesso(registro);
        throw erro;
      }
    },
  });
  return {
    ativo,
    /** O mesmo destino para os alertas que não nascem na guarda. */
    ...(enviarAlerta && { enviarAlerta }),
    registrar: ativo ? entrega.registrar : registrarNoProcesso,
    contadores: () => ({ falhasDeManutencao }),
    metadados: {
      versao: process.env.DIAGNOSTICO_VERSAO ?? "local",
    },
    manter(limpar: boolean) {
      after(async () => {
        const agora = relogio.agora();
        if (ativo) {
          await guarda.conferirFila(agora).catch(() => {
            falhasDeManutencao++;
          });
        }
        await guarda.conferirCopia(agora).catch(() => {
          falhasDeManutencao++;
        });
        if (limpar)
          await guarda.limpar(agora).catch(() => {
            falhasDeManutencao++;
          });
      });
    },
  };
}
