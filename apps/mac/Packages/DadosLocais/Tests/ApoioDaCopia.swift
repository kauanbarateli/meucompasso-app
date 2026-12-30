import DadosLocais

extension PedidoDeCopia {
    func respostaSintetica(_ resposta: RespostaDaCopia) -> RecebimentoDaConta {
        RecebimentoDaConta(titular: titular, resposta: resposta)
    }
}
