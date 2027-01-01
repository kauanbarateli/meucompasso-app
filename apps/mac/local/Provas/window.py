"""Somente no Mac efêmero. Escuta local com controle positivo, sem acesso externo."""
import os
import pathlib
import threading
import signal
import socket
import subprocess
import sys

if os.environ.get("GITHUB_ACTIONS") != "true" or sys.platform != "darwin":
    raise SystemExit(64)

binary, mode = sys.argv[1:]
with socket.socket() as spy:
    spy.bind(("127.0.0.1", 0))
    spy.listen(8)
    spy.settimeout(0.25)
    with socket.create_connection(spy.getsockname()):
        control, _ = spy.accept()
        control.close()
    try:
        if mode in ("notes2", "areaFlow"):
            # Só o processo de teste sabe onde está o arquivo. A versão 2 não recebe o caminho.
            notes = pathlib.Path(binary).parents[4] / "Notas"
            target = notes / "Oficina/Janela.md"
            with subprocess.Popen([binary, mode, str(spy.getsockname()[1])],
                                  stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True) as child:
                timer = threading.Timer(45, child.kill)
                timer.start()
                try:
                    lines = []
                    for line in child.stdout:
                        lines.append(line)
                        if mode == "areaFlow" and line.strip() == "alterar carta":
                            letter = notes / "Carta.md"
                            original = letter.read_bytes()
                            if b"Revisto" not in original:
                                raise SystemExit("edição inicial ausente")
                            other = notes / ".externa"
                            other.write_bytes(original.replace(b"Revisto", b"Externo"))
                            other.replace(letter)
                        if line.strip() == "editar por fora":
                            target.write_bytes(b"# Outra janela")
                    process = subprocess.CompletedProcess(child.args, child.wait(), "".join(lines), "")
                finally:
                    timer.cancel()
        else:
            process = subprocess.run([binary, mode, str(spy.getsockname()[1])],
                                     capture_output=True, text=True, timeout=45)
    except subprocess.TimeoutExpired as failure:
        progress = (failure.stdout or b"").decode("utf8", errors="replace")
        raise SystemExit(f"{mode} demorou mais de 45 s. Etapas: {progress[-160:]}") from failure
    output = process.stdout.strip()
    expected = -signal.SIGKILL if mode in ("interrupt", "areaCrash") else 0
    marker = "40 ACK, 41 antes de COMMIT" if mode == "interrupt" else "OK " + mode
    if mode == "areaCrash":
        marker = "metade do temporário"
    if process.returncode != expected or marker not in output:
        raise SystemExit(f"{mode} ({process.returncode}): {output[-160:]} {process.stderr[-110:]}")
    if mode in ("saveButton", "saveQuit", "saveAbsent"):
        steps = [line for line in output.splitlines()
                 if line.startswith(("aberta ", "início ", "OK save"))
                 or line in ("recusou", "erro", "confirmou")]
        expected_steps = ["aberta 1", marker] if mode == "saveAbsent" else [
            "aberta 1", "início 1", "recusou", "aberta 2", "início 2", "erro",
            "aberta 3", "início 3", "confirmou", marker]
        if steps != expected_steps:
            raise SystemExit(f"{mode}: ordem de fechamento incorreta {steps}")
    try:
        client, _ = spy.accept()
    except socket.timeout:
        if mode.startswith("save"):
            print(mode, " → ".join(steps[:-1]))
        if mode.startswith("area"):
            for step in output.splitlines():
                if step.startswith("OK ") and step != marker:
                    print(step)
        print(marker)
    else:
        client.close()
        raise SystemExit("conexão indevida em " + mode)
