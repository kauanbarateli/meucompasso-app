/**
 * Quem ligou um serviço de verdade (o Google, ou o ClickUp por chave) pode ter contas do simulado
 * guardadas. A credencial delas não vale lá fora e não sai desta máquina: a resposta é dada aqui,
 * como o serviço responderia a uma credencial morta. A conexão passa a pedir reconexão e se
 * desconecta como qualquer outra.
 *
 * Só entra onde há simulador (`instrumentation.desenvolvimento.ts`): a produção recusa este código.
 */
const MARCA = "segredo-simulado-";

type Transporte = (pedido: Request) => Promise<Response>;

export const barrarCredencialSimulada =
  (transportar: Transporte): Transporte =>
  async (pedido) => {
    // O Google recebe `Bearer <credencial>`; o ClickUp, a credencial sozinha.
    if (
      pedido.headers
        .get("authorization")
        ?.replace(/^Bearer /, "")
        .startsWith(MARCA)
    )
      return new Response(null, { status: 401 });
    if (pedido.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")) {
      const campos = new URLSearchParams(await pedido.clone().text());
      // A renovação e a revogação levam a credencial no corpo.
      if (campos.get("refresh_token")?.startsWith(MARCA))
        return Response.json({ error: "invalid_grant" }, { status: 400 });
      if (campos.get("token")?.startsWith(MARCA))
        return Response.json({ error: "invalid_token" }, { status: 400 });
    }
    return transportar(pedido);
  };
