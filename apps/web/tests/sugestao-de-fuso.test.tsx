/**
 * O Painel chega do servidor com o fuso da conta pronto. O fuso do servidor não é o do aparelho:
 * a sugestão não pode sair no HTML. Aqui o "servidor" está em Kiritimati, e a conta em São Paulo.
 */
import { identificador } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import { ProvedorDoCliente } from "@app/cliente/interface";
import { SugestaoDeFuso } from "@app/conta/interface";
import { renderToString } from "react-dom/server";
import { expect, it, vi } from "vitest";

const titular = identificador("0198c3a0-0000-7000-8000-0000000000aa");

it("no servidor, com o fuso pronto, não há sugestão nenhuma", () => {
  expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe("Pacific/Kiritimati");

  const html = renderToString(
    <ProvedorDoCliente
      dados={{ conta: titular, consultar: vi.fn(), enviar: vi.fn() }}
      navegacao={{ endereco: "/", irPara: vi.fn() }}
      relogio={{ agora: () => instante("2026-12-26T12:00:00Z") }}
      ids={{ novo: () => titular }}
      iniciais={{
        fusoDaConta: {
          id: titular,
          version: 1,
          fuso: "America/Sao_Paulo",
          reconhecido: true,
          recusados: [],
        },
      }}
    >
      <SugestaoDeFuso />
    </ProvedorDoCliente>,
  );

  expect(html).not.toContain("Sugestão de fuso");
});
