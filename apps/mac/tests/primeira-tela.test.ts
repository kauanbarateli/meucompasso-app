/**
 * O tempo até a primeira tela com dados locais, com volume alto e o serviço fora do ar. Só roda
 * pelo `scripts/medir-primeira-tela.sh`, no app de ensaio compilado só com o endereço do serviço.
 * Conta do início do processo até o texto de uma tarefa guardada estar na página; o desenho na
 * tela não é medido. O identificador e o item do Chaveiro são só daqui.
 */
import { execFileSync } from "node:child_process";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type App, abertos, abrir, arquivo, binario, clicar, pausa } from "./janela.ts";
import { servicoDeMentira } from "./servico-de-mentira.ts";

const PASTA = process.env.ENSAIO_DA_MEDIDA ?? "";
const TAREFAS = Number(process.env.TAREFAS ?? 10_000);
const VEZES = Number(process.env.VEZES ?? 10);
const RAIZ = fileURLToPath(new URL("../../../", import.meta.url));
const SAIDA = join(RAIZ, "dist/mac/provas");
const ID = "br.organizacaopessoal.mac.medida.ensaio";
const MARCA = "Tarefa local 00001";
const LSREGISTER =
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";

const dito = (comando: string, ...argumentos: string[]) =>
  execFileSync(comando, argumentos, { encoding: "utf8" }).trim();

describe.skipIf(!PASTA)("a primeira tela com dados locais", { timeout: 900_000 }, () => {
  let servico: ReturnType<typeof servicoDeMentira>;
  let app: App;
  const instalada = join(PASTA, "Applications");

  beforeAll(async () => {
    const { api } = JSON.parse(await readFile(join(PASTA, "conta.json"), "utf8"));
    servico = servicoDeMentira(Number(new URL(api).port), { tarefas: TAREFAS });
    await servico.ligar();
    await rm(instalada, { recursive: true, force: true });
    await cp(join(PASTA, "app"), instalada, { recursive: true, verbatimSymlinks: true });
    const pacote = join(instalada, `${arquivo}.app`);
    const info = join(pacote, "Contents/Info.plist");
    execFileSync("plutil", ["-replace", "CFBundleIdentifier", "-string", ID, info]);
    execFileSync("codesign", [
      ...["--force", "--sign", "-", "--options", "runtime", "--identifier", ID],
      ...["--entitlements", join(RAIZ, "apps/mac/App/entitlements.plist")],
      `-r=designated => identifier "${ID}"`,
      pacote,
    ]);
  }, 120_000);

  afterAll(async () => {
    for (const processo of abertos) processo.kill();
    await servico?.desligar().catch(() => {});
    execFileSync(binario(instalada), ["--apagar-dados"], { timeout: 60_000 });
    execFileSync(LSREGISTER, ["-u", join(instalada, `${arquivo}.app`)]);
  }, 120_000);

  async function esperar(oque: string, condicao: () => Promise<boolean>, limiteMs: number) {
    const fim = performance.now() + limiteMs;
    while (performance.now() < fim) {
      if (await condicao()) return;
      await pausa(10);
    }
    throw new Error(`Não chegou em ${limiteMs / 1000} s: ${oque}`);
  }
  /** Erro da página, como no meio de uma carga, é "ainda não". */
  const naTela = (texto: string) => async () =>
    app
      .js<boolean>(`return document.body.innerText.includes(${JSON.stringify(texto)});`)
      .catch(() => false);

  it(`abre em até 1 s com ${TAREFAS} tarefas guardadas`, async () => {
    app = await abrir(instalada);
    await esperar(
      "a tela de entrada",
      async () =>
        app
          .js<boolean>('return document.querySelector("main h1")?.textContent === "Entrar";')
          .catch(() => false),
      30_000,
    );
    await app.js(clicar("Entrar pelo navegador"));
    await esperar("a espera do navegador", naTela("Continue no navegador"), 10_000);
    // O "navegador": o aceite simulado devolve direto ao app.
    const aceite = new URL((await app.estado()).abertosFora.at(-1) as string);
    aceite.pathname = "/aceitar";
    expect((await fetch(aceite)).ok).toBe(true);
    await esperar("a carga inteira", async () => servico.estado.entregues >= TAREFAS, 600_000);
    // A cópia e a fila da página pedem cada uma as suas páginas: espera as duas pararem, e a
    // última ser gravada.
    const pedidos = () =>
      servico.estado.enderecos.filter((url) => url.endsWith("/sync/recebimento")).length;
    let antes = -1;
    await esperar(
      "o fim dos pedidos",
      async () => {
        if (pedidos() === antes) return true;
        antes = pedidos();
        await pausa(5_000);
        return false;
      },
      600_000,
    );
    await servico.desligar();
    await app.menu("Recarregar");
    await esperar("a tarefa guardada, sem o serviço", naTela(MARCA), 120_000);
    await app.fechar();

    const tempos: number[] = [];
    for (let vez = 0; vez < VEZES; vez++) {
      const antes = performance.now();
      app = await abrir(instalada);
      await esperar("a tarefa guardada", naTela(MARCA), 60_000);
      tempos.push(Math.round(performance.now() - antes) / 1000);
      await app.fechar();
      await pausa(1_000);
    }

    const ordenados = [...tempos].sort((a, b) => a - b);
    const relatorio = {
      modelo: dito("/usr/sbin/sysctl", "-n", "hw.model"),
      chip: dito("/usr/sbin/sysctl", "-n", "machdep.cpu.brand_string"),
      sistema: dito("/usr/bin/sw_vers", "-productVersion"),
      tarefas: TAREFAS,
      segundos: tempos,
      primeira: tempos[0],
      mediana: ordenados[Math.floor(ordenados.length / 2)],
      pior: ordenados.at(-1),
    };
    console.log(JSON.stringify(relatorio, null, 2));
    await mkdir(SAIDA, { recursive: true });
    await writeFile(join(SAIDA, "primeira-tela.json"), `${JSON.stringify(relatorio, null, 2)}\n`);
    expect(relatorio.pior, "a pior abertura, em segundos").toBeLessThanOrEqual(1);
  });
});
