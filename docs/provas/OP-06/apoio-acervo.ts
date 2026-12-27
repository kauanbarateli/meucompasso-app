import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { criarArmazem } from "../../../infra/recuperacao/armazem.ts";
import {
  prepararExclusoes,
  registrarExclusao,
  resumoDaIdentidade,
} from "../../../infra/recuperacao/exclusoes.ts";
import {
  guardarPonto,
  numeroDoUltimoPonto,
  type VersaoDeArquivo,
} from "../../../infra/recuperacao/ponto.ts";
import { criarArmazenamentoSimulado } from "../../../infra/recuperacao/simulado.ts";
import { DIA_MS, resumo } from "./acervo-simulado.ts";

export async function amostraDoAcervo(t: TestContext) {
  const raiz = await mkdtemp(join(tmpdir(), "cor2-op06-acervo-"));
  t.after(() => rm(raiz, { recursive: true, force: true }));
  const pasta = join(raiz, "preparo");
  const cifra = randomBytes(32);
  const origem = randomUUID();
  const dono = randomUUID();
  let diaDaMaquina = 0;
  let diaDoAcervo = 0;
  const noDia = (dia: number) => new Date(Date.UTC(2026, 11, 26) + dia * DIA_MS);
  const agora = () => noDia(diaDaMaquina);
  const armazem = criarArmazem({ pasta, chave: cifra, origem });
  const acervo = criarArmazenamentoSimulado(() => noDia(diaDoAcervo));
  const op = { pasta, cifra, origem, acervo, agora };
  await prepararExclusoes(armazem, true);
  function arquivo(nome: string, bytes: Buffer = Buffer.from(nome)): VersaoDeArquivo {
    const versao = {
      key: nome,
      owner_id: dono,
      object_id: randomUUID(),
      object_version: "1",
      version_id: randomUUID(),
      size: bytes.length,
      sha256: resumo(bytes),
      current: true,
      object: `arquivos/${nome}`,
    };
    armazem.guardar(versao.object, bytes);
    return versao;
  }
  async function ponto(files: VersaoDeArquivo[]) {
    const anterior = numeroDoUltimoPonto(armazem);
    const number = (anterior ?? 0) + 1;
    const full = `completas/base-${number}`;
    armazem.guardar(full, Buffer.from(`Base sintética ${number}`));
    const { nomes, eventos, inicio, identidadeInicio } = await prepararExclusoes(armazem, false);
    const ultimo = eventos.at(-1);
    const exclusion_anchor = {
      number: inicio + eventos.length,
      identity: ultimo ? resumoDaIdentidade(ultimo) : identidadeInicio,
    };
    return guardarPonto(
      armazem,
      {
        number,
        origin: origem,
        covered_until: agora().toISOString(),
        marker: `m${number}`,
        schema: "s",
        capture: "c",
        full,
        segments: [],
        roles: [],
        exclusions: nomes,
        exclusion_anchor,
        files,
      },
      anterior,
    );
  }
  const excluir = (versao: VersaoDeArquivo) =>
    registrarExclusao(
      armazem,
      {
        kind: "record",
        table: "stored_objects",
        owner_id: dono,
        id: versao.object_id,
        version: versao.object_version,
      },
      agora(),
    );
  return {
    raiz,
    op,
    armazem,
    acervo,
    arquivo,
    ponto,
    excluir,
    irPara: (valor: number) => {
      diaDaMaquina = valor;
      diaDoAcervo = valor;
    },
    adiantarMaquinaPara: (valor: number) => {
      diaDaMaquina = valor;
    },
  };
}
