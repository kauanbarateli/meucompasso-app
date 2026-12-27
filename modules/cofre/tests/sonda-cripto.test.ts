// biome-ignore-all lint/suspicious/noExplicitAny: a sonda reproduz mensagens do trabalhador e vetores heterogêneos.
/**
 * REV-MC27-01 · itens 1, 2 e 5. Vai em modules/cofre/tests (projeto `unidade`).
 * O produto é conferido contra uma segunda conta, feita aqui só com node:crypto (Argon2id, HKDF,
 * SHA-256 e AES-GCM do OpenSSL), e contra o arquivo de vetores aprovado, sem cópia.
 */
import c from "node:crypto";
import { readFileSync } from "node:fs";
import { Worker as Fio } from "node:worker_threads";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { configuracaoDoCofre } from "../contrato.ts";
import { criptografiaDoCofre } from "../interface.tsx";

const vetores = JSON.parse(
  readFileSync(
    new URL("../../../docs/provas/PR-08/vetores/cofre-v1.json", import.meta.url),
    "utf8",
  ),
);
const { a, b } = vetores.cofres;

// ---------- segunda implementação ----------
type Dono = { conta: string; cofre: string };
const donoDe = (x: any): Dono => ({ conta: x.account_id, cofre: x.vault_id });
const le64 = (n: number) => {
  const s = Buffer.alloc(8);
  s.writeBigUInt64LE(BigInt(n));
  return s;
};
const pae = (...p: (string | Buffer)[]) =>
  Buffer.concat([
    le64(p.length),
    ...p.flatMap((x) => [le64(Buffer.byteLength(x)), Buffer.from(x as any)]),
  ]);
const de = (t: string) => Buffer.from(t, "base64url");
const sha = (x: Buffer) => c.createHash("sha256").update(x).digest();
const hk = (raiz: Buffer, r: string, d: Dono) =>
  Buffer.from(c.hkdfSync("sha256", raiz, Buffer.alloc(0), pae(r, d.conta, d.cofre), 32));
const argon = (senha: string, sal: Buffer, d: Dono) =>
  c.argon2Sync("argon2id", {
    message: Buffer.from(senha.replace(/\p{Zs}/gu, " ").normalize("NFC")),
    nonce: sha(pae("cofre/1/senha/sal", d.conta, d.cofre, sal)),
    parallelism: 1,
    tagLength: 32,
    memory: 131072,
    passes: 3,
  });
function decifrar(chave: Buffer, aad: Buffer, env: Buffer) {
  const x = c.createDecipheriv("aes-256-gcm", chave, env.subarray(1, 13));
  x.setAAD(aad);
  x.setAuthTag(env.subarray(-16));
  return Buffer.concat([x.update(env.subarray(13, -16)), x.final()]);
}
const abrirEnvelope = (via: string, raiz: Buffer, d: Dono, env: Buffer) =>
  decifrar(
    hk(raiz, `cofre/1/${via}/chave`, d),
    pae(`cofre/1/${via}/envelope`, d.conta, d.cofre),
    env,
  );
const ALF = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
function escrever(segredo: Buffer, d: Dono) {
  const conf = sha(pae("cofre/1/recuperacao/conferencia", d.conta, d.cofre, segredo));
  const bits = [...segredo, ...conf]
    .map((x) => x.toString(2).padStart(8, "0"))
    .join("")
    .slice(0, 180);
  return (bits.match(/.{5}/g) as string[])
    .map((x) => ALF[parseInt(x, 2)])
    .join("")
    .replace(/(.{4})(?=.)/g, "$1-");
}
function ler(texto: string) {
  const bits = [...texto.replace(/-/g, "")]
    .map((x) => ALF.indexOf(x).toString(2).padStart(5, "0"))
    .join("");
  return Buffer.from((bits.slice(0, 160).match(/.{8}/g) as string[]).map((x) => parseInt(x, 2)));
}

// ---------- trabalhador real, em outro fio ----------
const trafego: { ida: any; volta: any; entradaViva: boolean; encerrado: boolean; url: string }[] =
  [];
class TrabalhadorDeProva {
  onmessage: any = null;
  onerror: any = null;
  onmessageerror: any = null;
  #fio: Fio;
  #nota = { ida: null, volta: undefined, entradaViva: true, encerrado: false, url: "" } as any;
  constructor(url: URL) {
    this.#nota.url = String(url);
    trafego.push(this.#nota);
    this.#fio = new Fio(
      `const {parentPort,workerData}=require("node:worker_threads");
       const proibidos=[];
       for (const n of ["localStorage","indexedDB","caches","fetch","XMLHttpRequest","WebSocket"])
         Object.defineProperty(globalThis,n,{configurable:true,get(){proibidos.push(n);return undefined}});
       for (const n of ["log","warn","error","info","debug"]) console[n]=()=>proibidos.push("console."+n);
       let entrada;
       globalThis.self={onmessage:null,postMessage:(d,o)=>parentPort.postMessage({d,proibidos,
         zerada:entrada.senha.every(x=>x===0)&&entrada.sal.every(x=>x===0)},o.transfer)};
       import(workerData).then(()=>parentPort.on("message",(data)=>{entrada=data;self.onmessage({data})}));`,
      { eval: true, workerData: String(url) },
    );
    this.#fio.on("message", ({ d, proibidos, zerada }) => {
      this.#nota.volta = d && Uint8Array.from(d);
      this.#nota.proibidos = proibidos;
      this.#nota.zerada = zerada;
      this.onmessage?.({ data: d });
    });
    this.#fio.on("error", () => this.onerror?.({ preventDefault() {} }));
  }
  postMessage(d: any, t: any) {
    this.#nota.ida = {
      senha: Uint8Array.from(d.senha),
      sal: Uint8Array.from(d.sal),
      chaves: Object.keys(d),
    };
    this.#fio.postMessage(d, t);
    this.#nota.entradaViva = d.senha.byteLength > 0 || d.sal.byteLength > 0;
  }
  terminate() {
    this.#nota.encerrado = true;
    void this.#fio.terminate();
  }
}

const sorteios: Uint8Array[] = [];
const copias: Buffer[] = [];
const consolas: string[] = [];
beforeAll(() => {
  vi.stubGlobal("Worker", TrabalhadorDeProva);
  const real = c.webcrypto.getRandomValues.bind(c.webcrypto);
  vi.spyOn(globalThis.crypto, "getRandomValues").mockImplementation((x: any) => {
    real(x);
    sorteios.push(x);
    copias.push(Buffer.from(x));
    return x;
  });
  vi.spyOn(Math, "random").mockImplementation(() => {
    throw new Error("Math.random não serve");
  });
  for (const n of ["log", "warn", "error", "info", "debug"] as const)
    vi.spyOn(console, n).mockImplementation((...x) => void consolas.push(x.join(" ")));
});
afterEach(() => expect(consolas).toEqual([]));
afterAll(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const meta = (x: any, extra = {}) => ({
  format: vetores.format,
  vault_id: x.vault_id,
  kdf: vetores.kdf,
  password_salt: x.senha.salt,
  ...extra,
});
const FRASE = "Marca-sintética do Cofre ☆ 27";

describe("vetores aprovados no código do produto", () => {
  it.each([
    ["a", a],
    ["b", b],
  ] as const)(
    "Cofre %s pelas duas vias, até os itens",
    async (_n, x) => {
      const d = donoDe(x);
      const antes = trafego.length;
      for (const [via, envelope, verificador] of [
        [
          await criptografiaDoCofre(d.conta).porSenha(meta(x), x.senha.password),
          x.senha.envelope,
          x.senha.verifier,
        ],
        [
          await criptografiaDoCofre(d.conta).porChave(meta(x), x.recuperacao.written),
          x.recuperacao.envelope,
          x.recuperacao.verifier,
        ],
      ] as const) {
        expect(via.verificador).toBe(verificador);
        const aberto = await via.abrir(envelope, { provaDeTroca: true });
        expect(aberto.provaDaChave).toBe(x.key_proof);
        const passe = hk(de(x.vault_key), "cofre/1/chave/passe", d);
        expect(aberto.provaDoPasse).toBe(passe.toString("base64url"));
        expect(aberto.resumoDoPasse).toBe(sha(passe).toString("base64url"));
        expect(aberto.itens.extractable).toBe(false);
        // O teste do construtor não confere a chave dos itens: aqui ela abre os itens dos vetores.
        for (const item of x.itens) {
          const env = de(item.envelope);
          const claro = await crypto.subtle.decrypt(
            {
              name: "AES-GCM",
              iv: env.subarray(1, 13),
              additionalData: pae(
                "cofre/1/item",
                d.conta,
                d.cofre,
                item.item_id,
                String(item.version),
              ),
            },
            aberto.itens,
            env.subarray(13),
          );
          expect(
            Buffer.from(claro)
              .toString("utf8")
              .replace(/\u0080?\0*$/u, ""),
          ).toContain(item.plaintext_utf8.slice(0, 40));
        }
      }
      const nota = trafego[antes] as any;
      expect(Buffer.from(nota.ida.sal).toString("base64url")).toBe(x.senha.argon_salt);
      expect(Buffer.from(nota.volta).toString("base64url")).toBe(x.senha.root);
      expect(nota).toMatchObject({
        encerrado: true,
        entradaViva: false,
        zerada: true,
        proibidos: [],
      });
      expect(nota.ida.chaves.sort()).toEqual(["sal", "senha"]);
    },
    30_000,
  );

  it("senhas equivalentes e sal preso ao dono", async () => {
    for (const grupo of vetores.senhas_equivalentes) {
      const x = vetores.cofres[grupo.cofre];
      for (const senha of grupo.passwords) {
        await criptografiaDoCofre(x.account_id).porSenha(
          meta(x, { password_salt: grupo.salt }),
          senha,
        );
        expect(Buffer.from((trafego.at(-1) as any).volta).toString("base64url")).toBe(grupo.root);
      }
    }
    const s = vetores.sal_preso_ao_dono;
    for (const dono of s.donos) {
      await criptografiaDoCofre(dono.account_id).porSenha(
        { ...meta(a), vault_id: dono.vault_id, password_salt: s.salt },
        s.password,
      );
      expect(Buffer.from((trafego.at(-1) as any).volta).toString("base64url")).toBe(dono.root);
    }
  }, 30_000);

  it("as recusas aprovadas que cabem no cliente respondem com o código delas", async () => {
    let conferidas = 0;
    for (const r of vetores.recusas) {
      const x = vetores.cofres[r.cofre] ?? a;
      const cofre = () => criptografiaDoCofre(r.account_id ?? x.account_id);
      const m = meta(x, { vault_id: r.vault_id ?? x.vault_id });
      let ato: (() => Promise<unknown>) | null = null;
      if (r.operacao === "ler_chave") ato = () => cofre().porChave(m, r.written);
      if (r.operacao === "derivar_com_custo")
        ato = () =>
          cofre().porSenha(
            {
              ...m,
              kdf: r.kdf,
              password_salt: Buffer.alloc(r.salt_bytes, 7).toString("base64url"),
            },
            FRASE,
          );
      if (r.operacao === "conferir_consulta")
        ato = () => cofre().porSenha({ ...m, format: r.format, kdf: r.kdf ?? vetores.kdf }, FRASE);
      if (
        r.operacao === "abrir_envelope" &&
        r.motivo !== "identificador_invalido" &&
        de(r.root).length === 20
      ) {
        const d = { conta: r.account_id ?? x.account_id, cofre: r.vault_id ?? x.vault_id };
        ato = async () => (await cofre().porChave(m, escrever(de(r.root), d))).abrir(r.envelope);
      }
      if (
        r.operacao === "abrir_envelope" &&
        r.via === "senha" &&
        r.nome !== "raiz derivada com o sal sem o dono"
      )
        ato = async () => (await cofre().porSenha(m, x.senha.password)).abrir(r.envelope);
      if (r.operacao === "abrir_de_tamanho" && /chave/.test(r.nome))
        ato = async () =>
          (await cofre().porChave(m, x.recuperacao.written)).abrir(
            Buffer.concat([
              Buffer.from([1]),
              Buffer.alloc((r.length ?? r.envelope_length ?? (/menos/.test(r.nome) ? 60 : 62)) - 1),
            ]).toString("base64url"),
          );
      if (!ato) continue;
      const antes = trafego.length;
      await expect((async () => ato())(), r.nome).rejects.toThrow(new RegExp(`^${r.motivo}$`));
      if (
        r.motivo === "custo_recusado" ||
        (r.motivo === "versao_desconhecida" && r.operacao === "conferir_consulta")
      )
        expect(trafego.length, `${r.nome}: não pode derivar`).toBe(antes);
      conferidas++;
    }
    expect(conferidas).toBeGreaterThanOrEqual(30);
  }, 60_000);
});

describe("configuração nova", () => {
  it("abre na segunda implementação pelas duas vias, com a mesma chave do Cofre", async () => {
    const antes = sorteios.length;
    const { cofre, chave, configuracao } = await criptografiaDoCofre(a.account_id).preparar(FRASE);
    const d = { conta: a.account_id, cofre };
    const conf = configuracaoDoCofre.parse(configuracao);
    const raizSenha = argon(FRASE, de(conf.password_salt), d);
    const segredo = ler(chave);
    expect(escrever(segredo, d)).toBe(chave);
    const k1 = abrirEnvelope("senha", raizSenha, d, de(conf.password_envelope));
    const k2 = abrirEnvelope("recuperacao", segredo, d, de(conf.recovery_envelope));
    expect(k1.length).toBe(32);
    expect(k1.equals(k2)).toBe(true);
    const h = (raiz: Buffer, r: string) => sha(hk(raiz, r, d)).toString("base64url");
    expect(conf.password_verifier_hash).toBe(h(raizSenha, "cofre/1/senha/verificador"));
    expect(conf.recovery_verifier_hash).toBe(h(segredo, "cofre/1/recuperacao/verificador"));
    expect(conf.key_proof_hash).toBe(h(k1, "cofre/1/chave/prova"));
    expect(conf.pass_proof_hash).toBe(h(k1, "cofre/1/chave/passe"));
    // Tudo sai do gerador do sistema, no tamanho do desenho, e a chave não reaproveita nada.
    const novos = copias.slice(antes);
    expect(novos.map((x) => x.length)).toEqual([16, 32, 20, 12, 12]);
    expect(new Set(novos.map((x) => x.toString("hex"))).size).toBe(5);
    expect(k1.equals(novos[1] as Buffer)).toBe(true);
    // Limpeza do que dá para limpar: a chave do Cofre e a raiz de recuperação.
    const [, chaveViva, segredoVivo] = sorteios.slice(antes);
    expect(
      chaveViva?.every((x) => x === 0),
      "chave do Cofre zerada",
    ).toBe(true);
    expect(
      segredoVivo?.every((x) => x === 0),
      "raiz de recuperação zerada",
    ).toBe(true);
    // Nada que vá à rede contém a senha, a chave, as raízes, os verificadores ou as provas em claro.
    const rede = Buffer.concat(
      Object.values(conf)
        .filter((x) => typeof x === "string")
        .map((x) => de(x as string)),
    );
    const texto = JSON.stringify(conf);
    for (const s of [
      Buffer.from(FRASE),
      segredo,
      k1,
      raizSenha,
      hk(raizSenha, "cofre/1/senha/verificador", d),
      hk(segredo, "cofre/1/recuperacao/verificador", d),
      hk(k1, "cofre/1/chave/prova", d),
      hk(k1, "cofre/1/chave/passe", d),
      hk(k1, "cofre/1/itens/chave", d),
    ]) {
      expect(rede.includes(s)).toBe(false);
      expect(texto.includes(s.toString("base64url"))).toBe(false);
    }
  }, 30_000);

  it("três vezes a mesma senha: nenhum aleatório se repete, nem o nonce", async () => {
    const inicio = copias.length;
    const feitas = [];
    for (let i = 0; i < 3; i++)
      feitas.push(await criptografiaDoCofre(a.account_id).preparar(FRASE));
    const novos = copias.slice(inicio).map((x) => x.toString("hex"));
    expect(novos.length).toBe(15);
    expect(new Set(novos).size).toBe(15);
    for (const campo of [
      "password_salt",
      "password_envelope",
      "recovery_envelope",
      "password_verifier_hash",
      "recovery_verifier_hash",
      "key_proof_hash",
      "pass_proof_hash",
    ] as const)
      expect(new Set(feitas.map((x) => x.configuracao[campo])).size, campo).toBe(3);
    const nonces = feitas
      .flatMap((x) => [x.configuracao.password_envelope, x.configuracao.recovery_envelope])
      .map((x) => de(x).subarray(1, 13).toString("hex"));
    expect(new Set(nonces).size).toBe(6);
    expect(new Set(feitas.map((x) => x.cofre)).size).toBe(3);
  }, 30_000);

  it("envelope mexido em qualquer byte, de outra via, de outro Cofre ou de outra conta não abre", async () => {
    const via = await criptografiaDoCofre(a.account_id).porChave(meta(a), a.recuperacao.written);
    const bom = de(a.recuperacao.envelope);
    for (let i = 0; i < 61; i++) {
      const ruim = Buffer.from(bom);
      ruim[i] = (ruim[i] as number) ^ 1;
      await expect(via.abrir(ruim.toString("base64url"))).rejects.toThrow(
        i ? /^nao_autentico$/ : /^versao_desconhecida$/,
      );
    }
    for (const env of [a.senha.envelope, b.recuperacao.envelope, b.senha.envelope])
      await expect(via.abrir(env)).rejects.toThrow(/^nao_autentico$/);
    for (const n of [0, 28])
      await expect(via.abrir(bom.subarray(0, n).toString("base64url"))).rejects.toThrow(
        /^envelope_invalido$/,
      );
    for (const n of [29, 60])
      await expect(via.abrir(bom.subarray(0, n).toString("base64url"))).rejects.toThrow(
        /^tamanho_de_chave_invalido$/,
      );
  });

  it("a recuperação prepara duas vias novas sem trocar a chave dos itens", async () => {
    const cofre = criptografiaDoCofre(a.account_id);
    const troca = await cofre.prepararTroca(
      meta(a),
      "recuperacao",
      a.recuperacao.written,
      a.recuperacao.envelope,
      FRASE,
    );
    expect(configuracaoDoCofre.safeParse(troca.configuracao).success).toBe(true);
    expect(troca.verificadorAtual).toBe(a.recuperacao.verifier);
    expect(troca.provaDaChave).toBe(a.key_proof);
    expect(troca.configuracao.key_proof_hash).toBe(a.key_proof_hash);
    expect(troca.configuracao.recovery_envelope).not.toBe(a.recuperacao.envelope);
    expect(troca.chave).not.toBe(a.recuperacao.written);
    const nova = { ...meta(a), password_salt: troca.configuracao.password_salt };
    const porSenha = await cofre.porSenha(nova, FRASE);
    const abertaPorSenha = await porSenha.abrir(troca.configuracao.password_envelope);
    const porChave = await cofre.porChave(nova, troca.chave);
    const abertaPorChave = await porChave.abrir(troca.configuracao.recovery_envelope);
    const item = a.itens[0];
    expect(
      await cofre.decifrarItem(
        a.vault_id,
        abertaPorSenha.itens,
        item.item_id,
        item.version,
        item.envelope,
      ),
    ).toEqual(JSON.parse(item.plaintext_utf8));
    expect(
      await cofre.decifrarItem(
        a.vault_id,
        abertaPorChave.itens,
        item.item_id,
        item.version,
        item.envelope,
      ),
    ).toEqual(JSON.parse(item.plaintext_utf8));
    const antiga = await cofre.porChave(nova, a.recuperacao.written);
    await expect(antiga.abrir(troca.configuracao.recovery_envelope)).rejects.toThrow(
      "nao_autentico",
    );
    await expect(
      cofre.prepararTroca(
        meta(a),
        "recuperacao",
        b.recuperacao.written,
        a.recuperacao.envelope,
        FRASE,
      ),
    ).rejects.toThrow("conferencia_nao_bate");
  }, 30_000);

  it.each([2, 3])(
    "não entrega troca quando a abertura da via nova %i diverge",
    async (viaNova) => {
      const original = crypto.subtle.decrypt.bind(crypto.subtle);
      let chamadas = 0;
      const falha = vi.spyOn(crypto.subtle, "decrypt").mockImplementation(async (...argumentos) => {
        const claro = await original(...argumentos);
        chamadas++;
        if (chamadas === viaNova) {
          const bytes = new Uint8Array(claro);
          bytes[0] = (bytes[0] ?? 0) ^ 1;
        }
        return claro;
      });
      try {
        await expect(
          criptografiaDoCofre(a.account_id).prepararTroca(
            meta(a),
            "recuperacao",
            a.recuperacao.written,
            a.recuperacao.envelope,
            FRASE,
          ),
        ).rejects.toThrow("troca_nao_confere");
      } finally {
        falha.mockRestore();
      }
    },
    30_000,
  );

  it("cancelar e falhar não deixam a senha em erro nenhum", async () => {
    const corte = new AbortController();
    const feito = criptografiaDoCofre(a.account_id).preparar(FRASE, corte.signal);
    setTimeout(() => corte.abort(), 30);
    const erro: any = await feito.catch((x) => x);
    expect(erro.name).toBe("AbortError");
    expect((trafego.at(-1) as any).encerrado).toBe(true);
    const ja = AbortSignal.abort();
    const erros = [
      erro,
      await criptografiaDoCofre(a.account_id)
        .preparar(FRASE, ja)
        .catch((x) => x),
      await criptografiaDoCofre(a.account_id)
        .preparar("curta")
        .catch((x) => x),
      await criptografiaDoCofre(a.account_id)
        .porChave(meta(a), "ZZZZ-SEGREDO")
        .catch((x) => x),
    ];
    for (const e of erros)
      expect(`${e.name} ${e.message} ${e.stack} ${JSON.stringify(e)}`).not.toMatch(
        /Marca-sint|curta"|ZZZZ-SEGREDO/,
      );
  }, 30_000);
});
