import os
import select, subprocess, time
app=os.environ['ENSAIO_APP']
p=subprocess.Popen([app, '--observacao-rede'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    vistos=[]
    controle=subprocess.run(['lsof','-nP','-p',str(p.pid)], capture_output=True, text=True, timeout=5)
    assert controle.returncode == 0 and str(p.pid) in controle.stdout, 'lsof não conseguiu confirmar acesso ao processo'
    for _ in range(10):
        r=subprocess.run(['lsof','-nP','-a','-p',str(p.pid),'-i'], capture_output=True, text=True, timeout=5)
        assert r.returncode in (0,1), 'lsof não conseguiu inspecionar o processo'
        if r.stdout.strip(): vistos.append(r.stdout)
        time.sleep(.1)
    pronto,_,_=select.select([p.stdout],[],[],3)
    assert pronto and p.stdout.readline().strip()=='observacao-pronta', 'modo de observação não disponível'
    assert p.poll() is None
    assert not vistos, 'foram observados sockets de rede no processo principal'
    print('processo principal: dez amostras sem sockets de rede; subprocessos WebKit não medidos')
finally:
    if p.poll() is None: p.stdin.write('\n'); p.stdin.flush()
    try: p.communicate(timeout=10)
    except subprocess.TimeoutExpired: p.kill(); p.communicate()
