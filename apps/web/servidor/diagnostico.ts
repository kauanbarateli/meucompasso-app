import type { Relogio } from "@app/base/relogio";
import { criarBanco } from "@app/servidor/banco";
import {
  catalogoDeDiagnostico,
  criarEntregaDiagnostica,
  criarGuardaDiagnostica,
  type EnviarAlerta,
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
  const entrega = criarEntregaDiagnostica({
    relogio,
    depois: after,
    salvar: (registros) => guarda.gravar(registros, relogio.agora()),
  });
  return {
    ativo,
    registrar: ativo ? entrega.registrar : () => {},
    metadados: {
      versao: process.env.DIAGNOSTICO_VERSAO ?? "local",
    },
    manter(limpar: boolean) {
      if (!ativo && !limpar) return;
      after(async () => {
        const agora = relogio.agora();
        if (ativo) await guarda.conferirFila(agora).catch(() => {});
        if (limpar) await guarda.limpar(agora).catch(() => {});
      });
    },
  };
}
