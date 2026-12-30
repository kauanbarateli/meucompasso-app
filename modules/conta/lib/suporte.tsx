"use client";

import { useMemoriaDaConta } from "@app/cliente/interface";
import { Bloco, Botao, Campo } from "@app/ui";
import { useState } from "react";
import "./suporte.css";

/** Só o que a pessoa vê no quadro abaixo: nada da conta entra sozinho. */
export function mensagemDeSuporte(codigo: string) {
  return [
    "Preciso de ajuda.",
    `Código do pedido: ${codigo.trim() || "não apareceu"}`,
    "O que eu estava fazendo: ",
  ].join("\n");
}

/**
 * O pedido de ajuda é escrito e enviado por quem usa. O aplicativo prepara o texto com o código
 * que aparece na mensagem de erro, e não manda nada.
 */
export function SecaoDeSuporte({
  contato,
  situacao,
}: {
  /** Endereços das páginas públicas. Sem eles, a seção só prepara o texto. */
  contato?: string;
  situacao?: string;
}) {
  const [memoria, avisar] = useMemoriaDaConta(
    "conta-suporte",
    () => ({ codigo: "" }),
    () => false,
  );
  const codigo = memoria.codigo;
  const [copia, setCopia] = useState<"feita" | "falhou" | null>(null);
  const mensagem = mensagemDeSuporte(codigo);

  async function copiar() {
    try {
      await navigator.clipboard.writeText(mensagem);
      setCopia("feita");
    } catch {
      setCopia("falhou");
    }
  }

  return (
    <Bloco titulo="Ajuda e suporte" icone="informacao" className="conta-suporte">
      <p>
        Quando algo der errado, a mensagem traz um código do pedido. Com ele dá para achar a falha
        sem captura de tela e sem ver o que você escreveu.
      </p>
      <Campo
        id="suporte-codigo"
        rotulo="Código do pedido (se apareceu)"
        value={codigo}
        maxLength={64}
        autoComplete="off"
        spellCheck={false}
        onChange={(evento) => {
          memoria.codigo = evento.currentTarget.value;
          avisar();
          setCopia(null);
        }}
      />
      <label htmlFor="suporte-mensagem">Mensagem que você vai enviar</label>
      <textarea id="suporte-mensagem" readOnly rows={4} value={mensagem} />
      <Botao variante="contorno" onClick={() => void copiar()}>
        Copiar mensagem
      </Botao>
      <p role="status">
        {copia === "feita" && "Mensagem copiada."}
        {copia === "falhou" && "Não deu para copiar. Selecione o texto acima e copie."}
      </p>
      <p>Envie do e-mail da sua conta. Não mande senhas, códigos de acesso nem seus registros.</p>
      {contato && (
        <p>
          <a href={contato}>Ver para onde enviar</a>
        </p>
      )}
      {situacao && (
        <p>
          <a href={situacao}>Ver a situação do serviço</a>
        </p>
      )}
    </Bloco>
  );
}
