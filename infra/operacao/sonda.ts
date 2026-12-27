import { readFile, rename, writeFile } from "node:fs/promises";
import { setTimeout } from "node:timers/promises";
import { instante } from "../../packages/base/tempo.ts";
import { criarSondaDeSaude } from "../../packages/servidor/diagnostico.ts";

const relogio = { agora: () => instante(new Date().toISOString()) };

if (import.meta.main) {
  const origem = process.argv[2];
  if (!origem) throw new Error("Informe a origem HTTP da aplicação.");
  const endereco = new URL("/api/operacao/vivo", origem);
  if (
    endereco.protocol !== "https:" &&
    !(endereco.protocol === "http:" && ["127.0.0.1", "localhost"].includes(endereco.hostname))
  )
    throw new Error("A sonda requer HTTPS ou o servidor local.");

  const arquivo = process.argv[3];
  if (!arquivo) throw new Error("Informe o arquivo de estado da sonda.");
  const provisoria = `${arquivo}.${process.pid}.tmp`;
  const estado = {
    async ler() {
      const texto = await readFile(arquivo, "utf8").catch((erro: NodeJS.ErrnoException) => {
        if (erro.code === "ENOENT") return "0";
        throw new Error("Não foi possível ler o estado da sonda.");
      });
      const valor = texto.trim();
      if (!/^[0-3]$/.test(valor)) throw new Error("Estado da sonda inválido.");
      return Number(valor);
    },
    async guardar(falhasSeguidas: number) {
      try {
        await writeFile(provisoria, String(falhasSeguidas), { mode: 0o600 });
        await rename(provisoria, arquivo);
      } catch {
        throw new Error("Não foi possível guardar o estado da sonda.");
      }
    },
  };
  const sonda = criarSondaDeSaude({
    endereco: endereco.href,
    relogio,
    estado,
    enviarAlerta: (alerta) =>
      console.log(
        JSON.stringify({
          codigo: alerta.codigo,
          contagem: alerta.contagem,
          horario: alerta.horario,
        }),
      ),
  });
  for (;;) {
    await sonda.conferir();
    await setTimeout(60_000);
  }
}
