/** O aviso curto depois de pagar ou excluir, com o desfazer. Fica até a pessoa dispensar. */
import { Botao, Icone } from "@app/ui";
import { useState } from "react";
import { useEnvio } from "./envio.ts";
import type { Desfazivel } from "./janela.tsx";

export function useDesfazer(aoMudar: () => void) {
  const [desfazivel, setDesfazivel] = useState<Desfazivel | null>(null);
  const { enviar, enviando, falha } = useEnvio();
  async function desfazer() {
    if (!desfazivel || !(await enviar(desfazivel.comando))) return;
    setDesfazivel(null);
    aoMudar();
  }
  return {
    guardar: setDesfazivel,
    aviso: (
      <div role="status" className="financas-desfazer">
        {desfazivel && (
          <>
            <span>{desfazivel.texto}</span>
            <Botao variante="suave" disabled={enviando} onClick={() => void desfazer()}>
              Desfazer
            </Botao>
            <Botao
              variante="texto"
              className="botao-icone"
              aria-label="Dispensar"
              onClick={() => setDesfazivel(null)}
            >
              <Icone nome="fechar" />
            </Botao>
            {falha && <span className="erro">{falha}</span>}
          </>
        )}
      </div>
    ),
  };
}
