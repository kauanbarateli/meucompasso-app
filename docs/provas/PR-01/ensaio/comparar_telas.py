import json
import os
import select
import statistics
import subprocess
import time

app = os.environ['ENSAIO_APP']
resultados = []
processos = {}
bancos = {}
try:
    for modo in ('claro', 'cifrado'):
        arg = '--claro-vivo' if modo == 'claro' else '--cifra-viva'
        p = subprocess.Popen([app, arg], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        processos[modo] = p
        ready, _, _ = select.select([p.stdout], [], [], 30)
        assert ready, 'banco não ficou pronto'
        linha = p.stdout.readline().strip()
        prefixo, resto = linha.split(' modo=', 1)
        caminho = prefixo.removeprefix('cifra-viva-pronto caminho=')
        campos = dict(item.split('=', 1) for item in ('modo=' + resto).split() if '=' in item)
        assert campos['modo'] == modo and campos['total'] == '10000'
        bancos[modo] = (caminho, campos['servico'])
    for rodada in range(1, 11):
        ordem = ('claro', 'cifrado') if rodada % 2 else ('cifrado', 'claro')
        for modo in ordem:
            caminho, servico = bancos[modo]
            inicio = time.monotonic()
            tela = subprocess.run([app, '--tela-banco', caminho, servico], capture_output=True, text=True, timeout=20)
            duracao = time.monotonic() - inicio
            assert tela.returncode == 0 and 'tela-pronta tarefas=10000' in tela.stdout
            assert f'banco externo {modo} lido' in tela.stderr
            resultados.append({'modo': modo, 'rodada': rodada, 'segundos': duracao})
finally:
    erros = []
    for modo, p in processos.items():
        if p.poll() is None:
            p.stdin.write('\n')
            p.stdin.flush()
        _, erro = p.communicate(timeout=15)
        if p.returncode != 0 or (modo == 'cifrado' and 'keychain-apagou=0' not in erro):
            erros.append(f'{modo}: {erro}')
    assert not erros, '; '.join(erros)
for modo in ('claro', 'cifrado'):
    tempos = [r['segundos'] for r in resultados if r['modo'] == modo]
    print(modo, 'primeira=', tempos[0], 'mediana=', statistics.median(tempos), 'pior=', max(tempos))
print(json.dumps(resultados), flush=True)
with open(os.path.join(os.environ['ENSAIO_DIR'], 'telas-cifradas.json'), 'w') as arquivo:
    json.dump(resultados, arquivo)
