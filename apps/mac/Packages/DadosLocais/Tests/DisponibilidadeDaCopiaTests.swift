@testable import DadosLocais
import Foundation
import XCTest

final class DisponibilidadeDaCopiaTests: XCTestCase {
    private let hora = "2026-03-16T14:00:00.000Z"

    func testPrimeiraCargaAusenteOuPaginadaAindaEstaEmPreparo() {
        XCTAssertEqual(DisponibilidadeDaCopia(leitura: nil), .preparando(ultimaAtualizacao: nil))

        var estado = EstadoDaCopia()
        estado.emPreparo = UUID()
        estado.cursor = "proxima-pagina"
        XCTAssertEqual(
            DisponibilidadeDaCopia(leitura: leitura(estado)), .preparando(ultimaAtualizacao: nil))
    }

    func testCopiaVaziaLidaEConferidaTemSeloComHoraDoServico() {
        XCTAssertEqual(
            DisponibilidadeDaCopia(leitura: leitura(publicada())), .disponivel(ultimaAtualizacao: hora))
    }

    func testRecargaPreservaHoraDaCopiaAnteriorEnquantoPrepara() {
        var estado = publicada()
        estado.cursor = nil
        XCTAssertEqual(
            DisponibilidadeDaCopia(leitura: leitura(estado)), .preparando(ultimaAtualizacao: hora))

        estado.cursor = "proxima-pagina"
        estado.emPreparo = UUID()
        XCTAssertEqual(
            DisponibilidadeDaCopia(leitura: leitura(estado)), .preparando(ultimaAtualizacao: hora))
    }

    func testLinhaIlegivelRecusaSeloEInformaContagem() {
        XCTAssertEqual(
            DisponibilidadeDaCopia(leitura: leitura(publicada(), ilegiveis: 2)),
            .precisaRecarregar(ultimaAtualizacao: hora, registrosIlegiveis: 2))
    }

    func testCopiaSemHoraConferidaAindaNaoTemSelo() {
        var estado = publicada()
        estado.ultimaAtualizacao = nil
        XCTAssertEqual(
            DisponibilidadeDaCopia(leitura: leitura(estado)), .preparando(ultimaAtualizacao: nil))
    }

    private func publicada() -> EstadoDaCopia {
        var estado = EstadoDaCopia()
        estado.vigente = UUID()
        estado.cursor = "diario"
        estado.ultimaAtualizacao = hora
        return estado
    }

    private func leitura(_ estado: EstadoDaCopia, ilegiveis: Int = 0) -> LeituraDaCopia {
        LeituraDaCopia(estado: estado, tarefas: [], ilegiveis: ilegiveis)
    }
}
