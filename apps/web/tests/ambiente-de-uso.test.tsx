import { identificador } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import { ProvedorDoCliente } from "@app/cliente/interface";
import { AvisoDeEmailPendente, CriarConta, RecuperarSenha } from "@app/conta/interface";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  AmbienteDeUso,
  AvisoDeEnsaioDasConexoes,
  AvisoDoCofreDeTeste,
} from "../telas/ambiente-de-uso.tsx";

vi.mock("@app/cliente/interface", async (importar) => ({
  ...(await importar<typeof import("@app/cliente/interface")>()),
  useConsulta: () => ({
    dados: {
      email: "pessoa@exemplo.invalid",
      emailConfirmado: false,
      trocaEmailPendente: false,
    },
    erro: null,
    revalidar: vi.fn(),
    tentarDeNovo: vi.fn(),
  }),
}));

const titular = identificador("0198c3a0-0000-7000-8000-0000000000aa");

const AVISO = "Só para teste. Não guarde senha de verdade ainda.";
const desenhar = (ligado: boolean) =>
  renderToStaticMarkup(
    <AmbienteDeUso ligado={ligado}>
      <AvisoDoCofreDeTeste />
    </AmbienteDeUso>,
  );

describe("aviso do Cofre no ambiente de uso", () => {
  it("aparece fixo no ambiente de uso", () => {
    expect(desenhar(true)).toContain(AVISO);
  });

  it("não existe fora dele", () => {
    expect(desenhar(false)).not.toContain(AVISO);
    expect(renderToStaticMarkup(<AvisoDoCofreDeTeste />)).toBe("");
  });
});

describe("aviso de e-mail por confirmar", () => {
  const aviso = (ligado: boolean) =>
    renderToStaticMarkup(
      <ProvedorDoCliente
        dados={{ conta: titular, consultar: vi.fn(), enviar: vi.fn() }}
        navegacao={{ endereco: "/painel", irPara: vi.fn() }}
        relogio={{ agora: () => instante("2026-12-27T12:00:00Z") }}
        ids={{ novo: () => titular }}
      >
        <AmbienteDeUso ligado={ligado}>
          <AvisoDeEmailPendente />
        </AmbienteDeUso>
      </ProvedorDoCliente>,
    );

  it("no ambiente de uso, diz onde o código está", () => {
    expect(aviso(true)).toContain('href="/uso/caixa"');
  });

  it("fora dele, não fala em caixa nenhuma", () => {
    expect(aviso(false)).toContain("Confirme seu e-mail.");
    expect(aviso(false)).not.toContain("/uso/caixa");
  });
});

describe("sem envio de e-mail, as telas não prometem mensagem", () => {
  const tela = (semEmail: boolean, conteudo: ReactNode) =>
    renderToStaticMarkup(
      <AmbienteDeUso ligado={false} semEmail={semEmail}>
        {conteudo}
      </AmbienteDeUso>,
    );
  const promessa = "Vamos enviar um link de confirmação.";

  it("criar conta só promete o link quando há envio", () => {
    const criar = <CriarConta marca="Marca" textos={{}} documentos={null} criar={async () => {}} />;
    expect(tela(false, criar)).toContain(promessa);
    expect(tela(true, criar)).not.toContain(promessa);
    expect(tela(true, criar)).toContain("Use um e-mail ao qual você tenha acesso.");
  });

  it("esqueci a senha diz antes de a pessoa preencher", () => {
    const esqueci = <RecuperarSenha marca="Marca" pedirLink={async () => {}} />;
    expect(tela(false, esqueci)).toContain("Recupere seu acesso");
    expect(tela(false, esqueci)).toContain("<input");
    expect(tela(true, esqueci)).toContain("Ainda não enviamos e-mail");
    expect(tela(true, esqueci)).not.toContain("<input");
  });
});

describe("conexões no ambiente de uso", () => {
  const linha = "o Google daqui é simulado";
  const conexoes = (ligado: boolean, google = false) =>
    renderToStaticMarkup(
      <AmbienteDeUso ligado={ligado} google={google}>
        <AvisoDeEnsaioDasConexoes />
      </AmbienteDeUso>,
    );

  it("diz que é um ensaio só no ambiente de uso", () => {
    expect(conexoes(true)).toContain(linha);
    expect(conexoes(false)).toBe("");
  });

  it("com o Google simulado ou de verdade, diz que o ClickUp muda de verdade", () => {
    for (const google of [false, true])
      expect(conexoes(true, google)).toContain("uma alteração confirmada muda o seu ClickUp");
  });

  it("com o Google de verdade ligado, não diz que ele é simulado", () => {
    expect(conexoes(true, true)).not.toContain(linha);
    expect(conexoes(true, true)).toContain("o Google daqui é de verdade");
    expect(conexoes(false, true)).toBe("");
  });
});
