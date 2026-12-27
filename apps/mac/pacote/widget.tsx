import { canalDoApp } from "@app/cliente/mac";
import { Bloco, Botao } from "@app/ui";
import { useEffect, useState } from "react";

export function AjustesDoWidget() {
  const [disponivel, setDisponivel] = useState(false);
  const [falha, setFalha] = useState(false);
  useEffect(() => {
    let ativo = true;
    void canalDoApp()
      .postMessage({ contract: "ponte-mac/v1", type: "widget", action: "situacao" })
      .then((resposta: unknown) => {
        if (
          ativo &&
          resposta &&
          typeof resposta === "object" &&
          "data" in resposta &&
          resposta.data &&
          typeof resposta.data === "object" &&
          "disponivel" in resposta.data
        ) {
          setDisponivel(resposta.data.disponivel === true);
        }
      })
      .catch(() => {});
    return () => {
      ativo = false;
    };
  }, []);
  if (!disponivel) return null;
  async function ajustar() {
    try {
      const resposta = await canalDoApp().postMessage({
        contract: "ponte-mac/v1",
        type: "widget",
        action: "ajustes",
      });
      if (!resposta || typeof resposta !== "object" || !("ok" in resposta) || resposta.ok !== true)
        throw new Error();
      setFalha(false);
    } catch {
      setFalha(true);
    }
  }
  return (
    <Bloco titulo="Widget neste Mac" icone="aparencia">
      <p>Escolha se o widget mostra só contagens ou também títulos.</p>
      {falha && <p role="alert">Não foi possível abrir os ajustes. Tente de novo.</p>}
      <Botao variante="contorno" onClick={() => void ajustar()}>
        Ajustar widget…
      </Botao>
    </Bloco>
  );
}
