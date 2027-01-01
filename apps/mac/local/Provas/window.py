"""Somente no Mac efêmero. Escuta local com controle positivo, sem acesso externo."""
import os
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
        process = subprocess.run([binary, mode, str(spy.getsockname()[1])],
                                 capture_output=True, text=True, timeout=45)
    except subprocess.TimeoutExpired as failure:
        progress = (failure.stdout or b"").decode("utf8", errors="replace")
        raise SystemExit(f"{mode} demorou mais de 45 s. Etapas: {progress[-160:]}") from failure
    output = process.stdout.strip()
    expected = -signal.SIGKILL if mode == "interrupt" else 0
    marker = "40 ACK, 41 antes de COMMIT" if mode == "interrupt" else "OK " + mode
    if process.returncode != expected or marker not in output:
        raise SystemExit(f"{mode} ({process.returncode}): {output[-160:]} {process.stderr[-110:]}")
    try:
        client, _ = spy.accept()
    except socket.timeout:
        print(marker)
    else:
        client.close()
        raise SystemExit("conexão indevida em " + mode)
