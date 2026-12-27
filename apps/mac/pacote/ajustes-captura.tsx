import { canalDoApp } from "@app/cliente/mac";
import { Bloco, Botao } from "@app/ui";
import { useState } from "react";

export function AjustesDaCapturaNoMac() {
  const [falha, setFalha] = useState(false);
  async function abrir() {
    try {
      const resposta = await canalDoApp().postMessage({
        contract: "ponte-mac/v1",
        type: "ajustesDaCaptura",
      });
      if (!resposta || typeof resposta !== "object" || !("ok" in resposta) || resposta.ok !== true)
        throw new Error();
      setFalha(false);
    } catch {
      setFalha(true);
    }
  }
  return (
    <Bloco titulo="Captura neste Mac" icone="lista">
      <p>Escolha o atalho global ou desligue a captura rápida neste Mac.</p>
      {falha && <p role="alert">Não foi possível abrir os ajustes da captura. Tente de novo.</p>}
      <Botao variante="contorno" onClick={() => void abrir()}>
        Escolher atalho…
      </Botao>
    </Bloco>
  );
}
