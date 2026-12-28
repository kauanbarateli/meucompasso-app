/**
 * Mata o próprio processo, sem aviso, antes ou depois de uma gravação escolhida em `MORRER`,
 * como `depois:estado.json`. Entra por `--require`: o código publicado não sabe dele.
 */
const fs = require("node:fs");
const { syncBuiltinESMExports } = require("node:module");

const [momento, arquivo] = (process.env.MORRER ?? "").split(":");
const renomear = fs.renameSync;
const morrer = () => {
  process.kill(process.pid, "SIGKILL");
  for (;;);
};
fs.renameSync = (de, para) => {
  const aqui = String(para).endsWith(`/${arquivo}`);
  if (aqui && momento === "antes") morrer();
  renomear(de, para);
  if (aqui && momento === "depois") morrer();
};
syncBuiltinESMExports();
