import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type BancoDasSuites, conexaoDaSuite, conexaoDeManutencao } from "../ambiente.ts";
import { exigirBancoLocal } from "../banco-local.ts";

const local: BancoDasSuites = {
  host: "127.0.0.1",
  porta: 55_432,
  usuario: "postgres",
  senha: "",
  banco: "modelo_x",
};
const PAPEIS = ["postgres", "app_migrator", "app_service", "app_person"];

describe("sem os campos do caminho do Neon, nada muda", () => {
  it.each(PAPEIS)("%s conecta no banco informado", (usuario) => {
    expect(conexaoDaSuite(local, usuario, "teste_y")).toEqual({
      host: "127.0.0.1",
      port: 55_432,
      user: usuario,
      password: "",
      database: "teste_y",
    });
  });

  it("as bases de teste são criadas pela base postgres", () => {
    expect(conexaoDeManutencao(local)).toMatchObject({ user: "postgres", database: "postgres" });
  });
});

describe("com os campos", () => {
  const neon: BancoDasSuites = {
    ...local,
    hostDoServico: "ep-x-pooler.neon.tech",
    bancoDeManutencao: "ensaio",
  };

  it("só o serviço vai pela conexão compartilhada", () => {
    expect(PAPEIS.map((usuario) => conexaoDaSuite(neon, usuario, "b").host)).toEqual([
      "127.0.0.1",
      "127.0.0.1",
      "ep-x-pooler.neon.tech",
      "127.0.0.1",
    ]);
  });

  it("a base de manutenção é a informada", () => {
    expect(conexaoDeManutencao(neon).database).toBe("ensaio");
  });
});

describe("a suíte comum continua só local", () => {
  it.each(["ep-x.sa-east-1.aws.neon.tech", "ep-x-pooler.sa-east-1.aws.neon.tech"])(
    "recusa %s",
    (host) => {
      expect(() => exigirBancoLocal(`postgresql://postgres@${host}/ensaio`)).toThrow(/não é local/);
    },
  );

  it("nenhum comando do package.json chega ao Neon", () => {
    const { scripts } = JSON.parse(
      readFileSync(new URL("../../../package.json", import.meta.url), "utf8"),
    );

    expect(JSON.stringify(scripts)).not.toMatch(/neon/i);
  });
});
