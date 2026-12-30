import { identificador } from "@app/base/identificadores";
import type { Fuso } from "@app/base/tempo";
import { type FonteDaExportacao, nomeDeRegistro } from "../exportacao-dados.ts";
import type { CampoDaCopia, LeituraDaCopia } from "../modulo.ts";
import type { FragmentosDeTar } from "./exportacao-fragmentos.ts";
import { escapar, INICIO_DO_HTML } from "./exportacao-tar.ts";

export function leituras(fonte: FonteDaExportacao): Readonly<Record<string, LeituraDaCopia>> {
  if (fonte.modo === "legado") return fonte.leitura ?? {};
  return fonte.parte.leitura ? { [fonte.parte.tipo]: fonte.parte.leitura } : {};
}

export const paginaDeArquivo = (objeto: string) => `arquivo-${identificador(objeto)}`;

type Avisar = (campo: string) => void;
function valorLegivel(
  valor: unknown,
  campo: CampoDaCopia,
  dataHora: Intl.DateTimeFormat,
  avisar: () => void,
): string {
  if (valor == null || valor === "" || (Array.isArray(valor) && !valor.length)) return "—";
  if (campo.formato === "instante") return dataHora.format(new Date(String(valor)));
  if (campo.formato === "dia" && typeof valor === "string")
    return valor.split("-").reverse().join("/");
  if (Array.isArray(valor))
    return valor.map((item) => valorLegivel(item, campo, dataHora, avisar)).join(", ");
  if (campo.valores) {
    const codigo = String(valor);
    const rotulo = Object.hasOwn(campo.valores, codigo) ? campo.valores[codigo] : undefined;
    if (rotulo?.trim() && rotulo.trim() !== codigo) return rotulo;
    avisar();
    return codigo;
  }
  if (typeof valor === "boolean") return valor ? "Sim" : "Não";
  return typeof valor === "object" ? JSON.stringify(valor) : String(valor);
}

function registroLegivel(
  registro: object,
  leitura: LeituraDaCopia,
  dataHora: Intl.DateTimeFormat,
  avisar: Avisar,
) {
  const omitidos = new Set(["id", "version", ...(leitura.omitir ?? [])]);
  for (const nome of Object.keys(registro)) {
    if (omitidos.has(nome)) continue;
    if (!Object.hasOwn(leitura.campos, nome) || !leitura.campos[nome]?.rotulo.trim())
      throw new Error(`Campo sem rótulo na cópia: ${leitura.arquivo}.${nome}`);
  }
  const valores = registro as Record<string, unknown>;
  const campos = Object.entries(leitura.campos)
    .filter(([nome]) => !omitidos.has(nome) && Object.hasOwn(valores, nome))
    .map(([nome, campo]) => {
      const valor = valores[nome];
      if (campo.formato === "arquivo-da-copia")
        return typeof valor === "string"
          ? `<dt>${escapar(campo.rotulo)}</dt><dd><a href="${paginaDeArquivo(valor)}.html">Abrir em Arquivos</a></dd>`
          : "";
      const legivel = valorLegivel(valor, campo, dataHora, () => avisar(nome));
      const protegido =
        campo.protegerPlanilha && typeof valor === "string" && /^\s*[=+\-@]/u.test(legivel)
          ? `'${legivel}`
          : legivel;
      const formatado = escapar(protegido).replace(/\r?\n/g, "<br>");
      if (campo.formato === "arquivos" && Array.isArray(valor) && valor.length) {
        const itens = valor.map((caminho, indice) => {
          if (typeof caminho !== "string" || !/^arquivos\/[a-z0-9][a-z0-9.-]*$/.test(caminho))
            throw new Error("Local inválido para arquivo na leitura da cópia.");
          const acao =
            valor.length === 1
              ? "Baixar arquivo"
              : `Baixar trecho ${indice + 1} de ${valor.length}`;
          return `<li><a href="../${caminho}">${acao}</a></li>`;
        });
        return `<dt>${escapar(campo.rotulo)}</dt><dd><ul>${itens.join("")}</ul></dd>`;
      }
      if (nome === "deleted_at" && valor != null)
        return `<dt>${escapar(campo.rotulo)}</dt><dd>Excluída em ${formatado}</dd>`;
      return `<dt>${escapar(campo.rotulo)}</dt><dd>${formatado}</dd>`;
    });
  return `<article><dl>${campos.join("")}</dl></article>`;
}

const nomeDaPagina = (arquivo: string, numero: number) =>
  numero === 1 ? `${arquivo}.html` : `${arquivo}-${numero}.html`;

export function paginaDeLeitura(
  escrita: FragmentosDeTar,
  leitura: LeituraDaCopia,
  fuso: Fuso,
  primeira = 1,
  avisar: Avisar = () => {},
) {
  if (!nomeDeRegistro(leitura.arquivo)) throw new Error("Nome inválido na leitura da cópia.");
  const dataHora = new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: fuso,
  });
  const limite = Math.min(escrita.limiteDaEntrada, 64 * 1024);
  let numero = primeira;
  let registros: string[] = [];
  let bytesDosRegistros = 0;
  const montar = (temProxima: boolean) => {
    const { arquivo, titulo } = leitura;
    const anterior =
      numero > 1 ? ` · <a href="${nomeDaPagina(arquivo, numero - 1)}">Página anterior</a>` : "";
    const proxima = temProxima
      ? ` · <a href="${nomeDaPagina(arquivo, numero + 1)}">Próxima página</a>`
      : "";
    return `${INICIO_DO_HTML}<h2>${escapar(titulo)}${numero > 1 ? ` · página ${numero}` : ""}</h2><nav><a href="../inicio.html">Índice</a>${anterior}${proxima}</nav>`;
  };

  async function gravar(temProxima: boolean) {
    const conteudo = registros.length ? registros.join("") : "<p>Nenhum registro.</p>";
    await escrita.texto(
      `leitura/${nomeDaPagina(leitura.arquivo, numero)}`,
      `${montar(temProxima)}${conteudo}</main></html>`,
    );
    numero++;
    registros = [];
    bytesDosRegistros = 0;
  }

  return {
    async adicionar(registro: object) {
      const artigo = registroLegivel(registro, leitura, dataHora, avisar);
      const bytes = Buffer.byteLength(artigo);
      const moldura = Buffer.byteLength(montar(true)) + "</main></html>".length;
      if (
        registros.length &&
        (registros.length >= 50 || moldura + bytesDosRegistros + bytes > limite)
      )
        await gravar(true);
      registros.push(artigo);
      bytesDosRegistros += bytes;
    },
    concluir: (temProxima = false) => gravar(temProxima),
    proximaPagina: () => numero,
  };
}

export function indiceDaCopia(entradas: readonly LeituraDaCopia[]) {
  const arquivos = entradas.map(({ arquivo, titulo }) => {
    if (!nomeDeRegistro(arquivo)) throw new Error("Nome inválido na leitura da cópia.");
    return `<li><a href="leitura/${arquivo}.html">${escapar(titulo)}</a></li>`;
  });
  return `${INICIO_DO_HTML}<h2>Índice</h2><ul>${arquivos.join("")}</ul></main></html>`;
}
