import os
import select, subprocess
app = os.environ['ENSAIO_APP']
p = subprocess.Popen([app, '--cifra-viva'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    ready, _, _ = select.select([p.stdout], [], [], 30)
    assert ready
    linha = p.stdout.readline().strip()
    assert ' servico=' in linha, 'serviço da chave não informado ao ensaio'
    prefixo, resto = linha.split(' modo=',1)
    banco = prefixo.removeprefix('cifra-viva-pronto caminho=')
    campos = dict(item.split('=',1) for item in ('modo='+resto).split() if '=' in item)
    tela = subprocess.run([app, '--tela-banco', banco, campos['servico']], capture_output=True, text=True, timeout=20)
    print('tela:', tela.stdout.strip(), tela.stderr.strip())
    assert tela.returncode == 0 and 'tela-pronta tarefas=10000' in tela.stdout
    assert 'banco externo cifrado lido' in tela.stderr
finally:
    if p.poll() is None: p.stdin.write('\n'); p.stdin.flush()
    _, erro = p.communicate(timeout=15)
    assert p.returncode == 0 and 'keychain-apagou=0' in erro, erro
