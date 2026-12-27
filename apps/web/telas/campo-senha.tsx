"use client";

import { Botao, Campo, Icone } from "@app/ui";
import { type ComponentProps, useState } from "react";

export function CampoSenha(props: Omit<ComponentProps<typeof Campo>, "type" | "acao">) {
  const [visivel, mostrar] = useState(false);
  return (
    <Campo
      {...props}
      type={visivel ? "text" : "password"}
      acao={
        <Botao
          type="button"
          variante="texto"
          className="campo-senha-revelar"
          aria-label={visivel ? "Ocultar caracteres" : "Mostrar caracteres"}
          aria-controls={props.id}
          disabled={props.disabled}
          onClick={() => mostrar(!visivel)}
        >
          <Icone nome={visivel ? "eye-off" : "eye"} tamanho={18} />
        </Botao>
      }
    />
  );
}
