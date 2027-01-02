"use client";

import { observarErrosDaInterface } from "@app/cliente/diagnostico";
import { useEffect } from "react";
import { telaDoDiagnostico } from "./telas-do-diagnostico.ts";

export function DiagnosticoDaWeb() {
  useEffect(
    () =>
      observarErrosDaInterface(
        window,
        () => telaDoDiagnostico(window.location.pathname),
        (aviso) =>
          fetch("/api/operacao/diagnostico", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ code: aviso.code, screen: aviso.screen }),
            credentials: "omit",
            keepalive: true,
            referrerPolicy: "no-referrer",
            signal: AbortSignal.timeout(2_000),
          }),
      ),
    [],
  );
  return null;
}
