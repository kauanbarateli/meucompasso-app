"""Segunda implementação do mesmo desenho, sem reaproveitar código da primeira.

As duas foram escritas pela mesma pessoa: a independência é de código e de
bibliotecas, não de autoria. Argon2 vem do código de
referência em C (argon2-cffi) e AES-GCM, HKDF e SHA-256 vêm do PyCryptodome,
que não usa OpenSSL.

uso: python -I conferir.py <vetores.json> <primitivas.json>
"""
import base64
import hmac
import json
import re
import sys
import unicodedata

from argon2.low_level import Type, hash_secret_raw
from Crypto.Cipher import AES
from Crypto.Hash import SHA256
from Crypto.Protocol.KDF import HKDF

ALFABETO = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
BLOCO, MAIOR_ITEM = 256, 32768
CABECALHO = 29  # versão, nonce e etiqueta


class Recusa(Exception):
    """Toda recusa carrega um motivo estável."""


def b64(texto):
    return base64.urlsafe_b64decode(texto + "=" * (-len(texto) % 4))


def le64(n):
    return n.to_bytes(8, "little")


def pae(pecas):
    return le64(len(pecas)) + b"".join(le64(len(p)) + p for p in pecas)


UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")


def uuid_canonico(valor):
    texto = valor.lower() if isinstance(valor, str) else ""
    if not UUID.fullmatch(texto):
        raise Recusa("identificador_invalido")
    return texto


def versao_canonica(valor):
    # Lógico não é número. 3.0 vale 3, porque o JSON não distingue os dois.
    if isinstance(valor, bool) or not isinstance(valor, (int, float)) or valor != valor // 1 or not 1 <= valor <= 2 ** 53 - 1:
        raise Recusa("versao_invalida")
    return str(int(valor))


def contexto(rotulo, conta, cofre, *resto):
    pecas = (rotulo, uuid_canonico(conta), uuid_canonico(cofre), *resto)
    return pae([p if isinstance(p, bytes) else p.encode("utf-8") for p in pecas])


def sha256(dados):
    return SHA256.new(dados).digest()


def derivar(segredo, rotulo, conta, cofre):
    return HKDF(segredo, 32, b"", SHA256, context=contexto(rotulo, conta, cofre))


# Custos aceitos pela versão 1: (algoritmo, versão, KiB, passagens, trilhas, sal).
CUSTOS_ACEITOS = {("argon2id", 19, 131072, 3, 1, 16)}


def normalizar_senha(senha):
    com_espaco = "".join(" " if unicodedata.category(c) == "Zs" else c for c in senha)
    return unicodedata.normalize("NFC", com_espaco)


def sal_da_senha(sal_guardado, conta, cofre):
    return sha256(contexto("cofre/1/senha/sal", conta, cofre, sal_guardado))


def numero(valor):
    """Em Python, True é igual a 1. Aqui valor lógico não é número."""
    return isinstance(valor, (int, float)) and not isinstance(valor, bool)


def conferir_custo(custo, sal):
    algoritmo = custo.get("algorithm")
    numeros = tuple(custo.get(k) for k in ("version", "memory_kib", "iterations", "parallelism", "salt_bytes"))
    aceito = isinstance(algoritmo, str) and all(numero(n) for n in numeros) and (algoritmo,) + numeros in CUSTOS_ACEITOS
    if not aceito or len(sal) != numeros[-1]:
        raise Recusa("custo_recusado")


def raiz_da_senha(senha, sal, custo, conta, cofre):
    conferir_custo(custo, sal)
    return hash_secret_raw(
        normalizar_senha(senha).encode("utf-8"), sal_da_senha(sal, conta, cofre),
        time_cost=int(custo["iterations"]), memory_cost=int(custo["memory_kib"]),
        parallelism=int(custo["parallelism"]), hash_len=32, type=Type.ID, version=19)


def cifrar(chave, nonce, aad, claro):
    c = AES.new(chave, AES.MODE_GCM, nonce=nonce, mac_len=16)
    c.update(aad)
    corpo, etiqueta = c.encrypt_and_digest(claro)
    return b"\x01" + nonce + corpo + etiqueta


def decifrar(chave, envelope, aad, conferir_tamanho):
    if len(envelope) < CABECALHO:
        raise Recusa("envelope_invalido")
    if envelope[0] != 1:
        raise Recusa("versao_desconhecida")
    conferir_tamanho(len(envelope))
    c = AES.new(chave, AES.MODE_GCM, nonce=envelope[1:13], mac_len=16)
    c.update(aad)
    try:
        return c.decrypt_and_verify(envelope[13:-16], envelope[-16:])
    except ValueError:
        raise Recusa("nao_autentico")


def preencher(claro):
    if len(claro) + 1 > MAIOR_ITEM:
        raise Recusa("item_grande_demais")
    com_marca = claro + b"\x80"
    return com_marca + b"\x00" * (-len(com_marca) % BLOCO)


def retirar_preenchimento(dados):
    sem_zeros = dados.rstrip(b"\x00")
    if not dados or len(dados) % BLOCO or not sem_zeros.endswith(b"\x80") or len(dados) - len(sem_zeros) >= BLOCO:
        raise Recusa("preenchimento_invalido")
    return sem_zeros[:-1]


def conferencia(segredo, conta, cofre):
    resumo = sha256(contexto("cofre/1/recuperacao/conferencia", conta, cofre, segredo))
    return int.from_bytes(resumo[:3], "big") >> 4


def escrever_chave(segredo, conta, cofre):
    n = (int.from_bytes(segredo, "big") << 20) | conferencia(segredo, conta, cofre)
    letras = "".join(ALFABETO[(n >> (5 * i)) & 31] for i in range(35, -1, -1))
    return "-".join(letras[i:i + 4] for i in range(0, 36, 4))


def ler_chave(texto, conta, cofre):
    limpo = "".join(texto.split()).replace("-", "").upper()
    limpo = limpo.replace("O", "0").replace("I", "1").replace("L", "1")
    if len(limpo) != 36 or any(letra not in ALFABETO for letra in limpo):
        raise Recusa("chave_malformada")
    n = 0
    for letra in limpo:
        n = (n << 5) | ALFABETO.index(letra)
    segredo = (n >> 20).to_bytes(20, "big")
    if conferencia(segredo, conta, cofre) != n & 0xFFFFF:
        raise Recusa("conferencia_nao_bate")
    return segredo


def servidor_confere(resumo_guardado, apresentado):
    if not hmac.compare_digest(resumo_guardado, sha256(apresentado)):
        raise Recusa("verificador_recusado")


def prova_da_chave(chave_do_cofre, conta, cofre):
    return derivar(chave_do_cofre, "cofre/1/chave/prova", conta, cofre)


def servidor_troca_envelope(verificador_guardado, prova_guardada, apresentado, prova):
    servidor_confere(verificador_guardado, apresentado)
    if prova is None or not hmac.compare_digest(prova_guardada, sha256(prova)):
        raise Recusa("prova_recusada")


def servidor_configura(conta, vault_id_novo):
    novo, atual = uuid_canonico(vault_id_novo), conta["atual"]
    if atual and atual["state"] == "confirmed":
        raise Recusa("cofre_ja_existe")
    if (atual and atual["vault_id"] == novo) or novo in conta["aposentados"]:
        raise Recusa("cofre_repetido")
    aposentados = conta["aposentados"] + ([atual["vault_id"]] if atual else [])
    return {"atual": {"vault_id": novo, "state": "unconfirmed"}, "aposentados": aposentados}


def servidor_recomeca(conta):
    atual = conta["atual"]
    return {"atual": None, "aposentados": conta["aposentados"] + ([atual["vault_id"]] if atual else [])}


FORMATOS_ACEITOS = (1,)


def conferir_consulta(formato, custo, sal):
    if not numero(formato) or formato not in FORMATOS_ACEITOS:
        raise Recusa("versao_desconhecida")
    conferir_custo(custo, sal)


def aad_item(conta, cofre, item, versao):
    return contexto("cofre/1/item", conta, cofre, uuid_canonico(item), versao_canonica(versao))


CHAVE = {"senha": "cofre/1/senha/chave", "recuperacao": "cofre/1/recuperacao/chave"}
VERIFICADOR = {"senha": "cofre/1/senha/verificador", "recuperacao": "cofre/1/recuperacao/verificador"}
ENVELOPE = {"senha": "cofre/1/senha/envelope", "recuperacao": "cofre/1/recuperacao/envelope"}

passou, falhou = 0, []


def igual(nome, obtido, esperado):
    global passou
    if obtido == esperado:
        passou += 1
    else:
        falhou.append(nome)
        print("FALHOU", nome)


def tentar(acao):
    """Abertura que falha vira conferência reprovada, e as demais continuam."""
    try:
        return acao()
    except Recusa as r:
        return "erro: %s" % r


def recusa(nome, motivo, acao):
    try:
        acao()
        igual(nome, "aceitou", motivo)
    except Recusa as r:
        igual(nome, str(r), motivo)


def conferir_primitivas(p):
    h = bytes.fromhex
    for i, v in enumerate(p["argon2id"]):
        igual("primitiva argon2id %d" % i, hash_secret_raw(
            v["password_utf8"].encode(), v["salt_utf8"].encode(), time_cost=v["iterations"],
            memory_cost=v["memory_kib"], parallelism=v["parallelism"], hash_len=32, type=Type.ID, version=19).hex(), v["hash_hex"])
    for i, v in enumerate(p["hkdf_sha256"]):
        igual("primitiva hkdf %d" % i, HKDF(h(v["ikm_hex"]), len(v["okm_hex"]) // 2, h(v["salt_hex"]), SHA256, context=h(v["info_hex"])).hex(), v["okm_hex"])
    for i, v in enumerate(p["aes_256_gcm"]):
        igual("primitiva aes-gcm %d" % i, cifrar(h(v["key_hex"]), h(v["nonce_hex"]), h(v["aad_hex"]), h(v["plaintext_hex"]))[13:].hex(), v["ciphertext_and_tag_hex"])
    for i, v in enumerate(p["pae"]):
        igual("primitiva pae %d" % i, pae([x.encode() for x in v["pieces_utf8"]]).hex(), v["encoded_hex"])


def exigir_conteudo(secoes):
    """Seção vazia é falha: sem isso, uma amostra vazia passaria."""
    for nome, secao in secoes.items():
        if not secao:
            falhou.append("seção vazia: " + nome)
            print("FALHOU seção vazia: " + nome)


def executar(r, cofres, custo):
    """Uma operação descrita no vetor. Devolve verdadeiro quando dá o esperado."""
    c = cofres[r["cofre"]]
    conta, cofre = r.get("account_id", c["account_id"]), r.get("vault_id", c["vault_id"])
    op = r["operacao"]

    def chave_de_itens():
        return derivar(b64(c["vault_key"]), "cofre/1/itens/chave", conta, cofre)

    if op == "abrir_envelope":
        via = r["via"]
        abrir_envelope(derivar(b64(r["root"]), CHAVE[via], conta, cofre), b64(r["envelope"]), contexto(ENVELOPE[via], conta, cofre))
    elif op == "abrir_com_senha":
        raiz = raiz_da_senha(r["password"], b64(c["senha"]["salt"]), custo, conta, cofre)
        abrir_envelope(derivar(raiz, CHAVE["senha"], conta, cofre), b64(c["senha"]["envelope"]), contexto(ENVELOPE["senha"], conta, cofre))
    elif op == "abrir_item":
        claro = abrir_item(chave_de_itens(), b64(r["envelope"]), aad_item(conta, cofre, r["item_id"], r["version"]))
        return "plaintext_utf8" not in r or claro == r["plaintext_utf8"].encode("utf-8")
    elif op == "abrir_de_tamanho":
        envelope = b"\x01" + bytes(r["length"] - 1)
        if r["tipo"] == "chave":
            abrir_envelope(derivar(b64(c["senha"]["root"]), CHAVE["senha"], conta, cofre), envelope, contexto(ENVELOPE["senha"], conta, cofre))
        else:
            abrir_item(chave_de_itens(), envelope, aad_item(conta, cofre, r["item_id"], 1))
    elif op == "ida_e_volta":
        chave, aad = chave_de_itens(), aad_item(conta, cofre, r["item_id"], r["version"])
        claro = b"a" * r["plaintext_length"]
        envelope = cifrar(chave, b64(r["nonce"]), aad, preencher(claro))
        return (len(envelope) == r["envelope_length"] and sha256(envelope) == b64(r["envelope_sha256"])
                and abrir_item(chave, envelope, aad) == claro)
    elif op == "ler_chave":
        ler_chave(r["written"], conta, cofre)
    elif op == "conferir_no_servidor":
        servidor_confere(b64(r["verifier_hash"]), derivar(b64(r["root"]), VERIFICADOR[r["via"]], conta, cofre))
    elif op == "trocar_envelope_no_servidor":
        servidor_troca_envelope(b64(c[r["via"]]["verifier_hash"]), b64(c["key_proof_hash"]), b64(r["verifier"]),
                                b64(r["proof"]) if r["proof"] else None)
    elif op == "configurar_no_servidor":
        estado = {"atual": None, "aposentados": []}
        try:
            for p in r["passos"]:
                if p["acao"] == "configurar":
                    estado = servidor_configura(estado, p["vault_id"])
                elif p["acao"] == "recomecar":
                    estado = servidor_recomeca(estado)
                else:
                    estado = {**estado, "atual": {**estado["atual"], "state": "confirmed"}}
        except Recusa as erro:  # recusa no preparo não conta como a esperada
            raise Recusa("preparo: %s" % erro)
        servidor_configura(estado, r["vault_id_novo"])
    elif op == "conferir_consulta":
        conferir_consulta(r.get("format"), r["kdf"], b64(c["senha"]["salt"])[:r["salt_bytes"]])
    elif op == "derivar_com_custo":
        raiz_da_senha(c["senha"]["password"], b64(c["senha"]["salt"])[:r["salt_bytes"]], r["kdf"], conta, cofre)
    elif op == "fechar_item":
        preencher(b"a" * r["plaintext_length"])
    else:
        raise SystemExit("operação desconhecida: " + op)
    return True


def tamanho_da_chave(total):
    if total != CABECALHO + 32:
        raise Recusa("tamanho_de_chave_invalido")


def tamanho_de_item(total):
    claro = total - CABECALHO
    if claro > MAIOR_ITEM:
        raise Recusa("item_grande_demais")
    if claro == 0 or claro % BLOCO:
        raise Recusa("tamanho_de_item_invalido")


def abrir_envelope(chave, envelope, aad):
    return decifrar(chave, envelope, aad, tamanho_da_chave)


def abrir_item(chave, envelope, aad):
    return retirar_preenchimento(decifrar(chave, envelope, aad, tamanho_de_item))


def conferir_formato(v):
    copia = v["banco_copiado"]
    exigir_conteudo({
        "cofres": v["cofres"], "senhas equivalentes": v["senhas_equivalentes"],
        "chaves equivalentes": v["chaves_equivalentes"], "recusas": v["recusas"],
        "sal preso ao dono": v.get("sal_preso_ao_dono", {}).get("donos"), "aceitas": v.get("aceitas"),
        "valores cifrados": copia["valores_cifrados"], "textos proibidos": copia["textos_que_nao_podem_aparecer"],
        "segredos proibidos": copia["segredos_que_nao_podem_aparecer"],
    })
    custo, cofres = v["kdf"], v["cofres"]
    chaves = {}

    for nome, c in cofres.items():
        conta, cofre = c["account_id"], c["vault_id"]
        vk = b64(c["vault_key"])
        itens = derivar(vk, "cofre/1/itens/chave", conta, cofre)
        igual(nome + ": chave dos itens", itens, b64(c["items_key"]))
        igual(nome + ": prova da chave", prova_da_chave(vk, conta, cofre), b64(c["key_proof"]))
        igual(nome + ": resumo da prova no servidor", sha256(b64(c["key_proof"])), b64(c["key_proof_hash"]))
        chaves[nome] = {"itens": itens}
        for via in ("senha", "recuperacao"):
            d = c[via]
            if via == "senha":
                igual(nome + ": sal preso ao dono", sal_da_senha(b64(d["salt"]), conta, cofre), b64(d["argon_salt"]))
                raiz = b64(d["root"])
                igual(nome + ": raiz da senha", raiz_da_senha(d["password"], b64(d["salt"]), custo, conta, cofre), raiz)
            else:
                raiz = b64(d["secret"])
                igual(nome + ": chave escrita", escrever_chave(raiz, conta, cofre), d["written"])
                igual(nome + ": chave lida", tentar(lambda: ler_chave(d["written"], conta, cofre)), raiz)
            kek = derivar(raiz, CHAVE[via], conta, cofre)
            ver = derivar(raiz, VERIFICADOR[via], conta, cofre)
            aad = contexto(ENVELOPE[via], conta, cofre)
            igual("%s: %s, chave do envelope" % (nome, via), kek, b64(d["wrapping_key"]))
            igual("%s: %s, verificador" % (nome, via), ver, b64(d["verifier"]))
            igual("%s: %s, resumo no servidor" % (nome, via), sha256(ver), b64(d["verifier_hash"]))
            igual("%s: %s, envelope fechado" % (nome, via), cifrar(kek, b64(d["nonce"]), aad, vk), b64(d["envelope"]))
            igual("%s: %s, envelope aberto" % (nome, via), tentar(lambda: abrir_envelope(kek, b64(d["envelope"]), aad)), vk)
            igual("%s: %s, verificador não é a chave" % (nome, via), ver != kek, True)
            chaves[nome][via] = {"kek": kek, "ver": ver}
        for item in c["itens"]:
            rotulo = "%s: item %s v%d" % (nome, item["item_id"][-4:], item["version"])
            aad = aad_item(conta, cofre, item["item_id"], item["version"])
            claro = item["plaintext_utf8"].encode("utf-8")
            igual(rotulo + ", fechado", cifrar(itens, b64(item["nonce"]), aad, preencher(claro)), b64(item["envelope"]))
            igual(rotulo + ", aberto", tentar(lambda: abrir_item(itens, b64(item["envelope"]), aad)), claro)

    for grupo in v["senhas_equivalentes"]:
        dono = cofres[grupo["cofre"]]
        for senha in grupo["passwords"]:
            igual("senhas equivalentes: " + grupo["nome"], raiz_da_senha(senha, b64(grupo["salt"]), custo, dono["account_id"], dono["vault_id"]), b64(grupo["root"]))
    for g in v["chaves_equivalentes"]:
        c = cofres[g["cofre"]]
        igual("chave equivalente: " + g["nome"], tentar(lambda: ler_chave(g["written"], c["account_id"], c["vault_id"])), b64(c["recuperacao"]["secret"]))

    repetido = v["sal_preso_ao_dono"]
    raizes = []
    for d in repetido["donos"]:
        conta, cofre = d["account_id"], d["vault_id"]
        rotulo = "sal preso ao dono %s/%s" % (conta[-2:], cofre[-2:])
        igual(rotulo + ", sal", sal_da_senha(b64(repetido["salt"]), conta, cofre), b64(d["argon_salt"]))
        raiz = raiz_da_senha(repetido["password"], b64(repetido["salt"]), custo, conta, cofre)
        igual(rotulo + ", raiz", raiz, b64(d["root"]))
        raizes.append(raiz)
    igual("sal preso ao dono: uma raiz por dono", len(set(raizes)), len(repetido["donos"]))

    for r in v["aceitas"]:
        igual("aceita: " + r["nome"], tentar(lambda: executar(r, cofres, custo)), True)
    for r in v["recusas"]:
        recusa("recusa: " + r["nome"], r["motivo"], lambda: executar(r, cofres, custo))

    # O que o servidor guarda não contém segredo nem texto legível.
    guardado = b"\n".join(b64(x) for x in v["banco_copiado"]["valores_cifrados"])
    # Sem ensure_ascii=False os acentos viram \uXXXX e um texto vazado não é achado.
    guardado += json.dumps(v["banco_copiado"]["linhas"], ensure_ascii=False).encode("utf-8")
    for marcador in v["banco_copiado"]["textos_que_nao_podem_aparecer"]:
        igual("banco copiado sem texto: " + marcador[:12], marcador.encode() in guardado, False)
    for s in v["banco_copiado"]["segredos_que_nao_podem_aparecer"]:
        igual("banco copiado sem segredo", b64(s) in guardado or s.encode() in guardado, False)


if __name__ == "__main__":
    with open(sys.argv[2], encoding="utf-8") as f:
        conferir_primitivas(json.load(f))
    with open(sys.argv[1], encoding="utf-8") as f:
        conferir_formato(json.load(f))
    print("python: %d conferências passaram, %d falharam" % (passou, len(falhou)))
    sys.exit(1 if falhou else 0)
