import { lerProduto } from "@app/base/produto";
import { criarOpenLibrary, type OpenLibrary } from "@app/conectores/open-library";
import { contaComAceite, type FontesDaApi, Recusa } from "@app/servidor/api";

// Capas de livros (ADR 0147): quem fala com a Open Library é o servidor. A busca só liga por
// configuração, e o contato que o serviço pede vem do ambiente, porque o repositório é público.

export function openLibraryDoAmbiente(
  env: Record<string, string | undefined> = process.env,
): OpenLibrary | undefined {
  const contato = env.OPEN_LIBRARY_CONTATO?.trim();
  if (env.BUSCA_DE_CAPAS !== "ligada" || !contato) return undefined;
  return criarOpenLibrary({ agente: `${lerProduto().nome} (${contato})` });
}

const vazia = (status: number) => new Response(null, { status });

/**
 * A imagem passa por aqui para o navegador da pessoa não falar com a Open Library. A sessão e o
 * aceite vêm antes de tudo: a rota não serve de ponte para quem não entrou.
 */
export async function tratarCapa(
  pedido: Request,
  { coverId }: { coverId: string },
  fontes: Pick<FontesDaApi, "sessoes" | "relogio" | "banco" | "conta" | "aceitesExigidos">,
  openLibrary: OpenLibrary | undefined,
): Promise<Response> {
  const sessao = await fontes.sessoes.sessaoDe(pedido, fontes.relogio.agora(), { renovar: false });
  if (!sessao) return vazia(401);
  try {
    await fontes.banco.lerComoPessoa(sessao.titular, (banco) =>
      contaComAceite(fontes, banco, sessao.titular),
    );
  } catch (erro) {
    if (!(erro instanceof Recusa)) throw erro;
    return Response.json({ error: { code: erro.codigo } }, { status: erro.status });
  }
  if (!openLibrary || !/^[1-9][0-9]{0,9}$/.test(coverId) || Number(coverId) > 2_147_483_647)
    return vazia(404);
  try {
    const imagem = await openLibrary.imagem(Number(coverId));
    if (!imagem) return vazia(404);
    return new Response(imagem.bytes, {
      headers: {
        "content-type": imagem.tipo,
        // O número da capa nunca muda de imagem.
        "cache-control": "private, max-age=31536000, immutable",
        "x-content-type-options": "nosniff",
      },
    });
  } catch {
    return vazia(503);
  }
}
