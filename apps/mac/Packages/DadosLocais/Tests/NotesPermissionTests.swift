import Foundation
import XCTest

final class NotesPermissionTests: XCTestCase {
    func testFolderAcrossLocalSignatures() throws {
        let env = ProcessInfo.processInfo.environment
        guard env["GITHUB_ACTIONS"] == "true", env["GITHUB_REF_NAME"]?.contains("ms114-pasta") == true
        else { throw XCTSkip("Sonda exclusiva do Mac descartável.") }
        let proc = Process()
        let output = Pipe()
        proc.executableURL = URL(fileURLWithPath: "/bin/bash")
        proc.currentDirectoryURL = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .appendingPathComponent("../../..").standardizedFileURL
        proc.arguments = ["local/Provas/Pasta/medir.sh"]
        proc.standardOutput = output
        proc.standardError = FileHandle.nullDevice
        try proc.run()
        let report = String(decoding: output.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
        proc.waitUntilExit()
        for line in report.split(separator: "\n") { print("reaberto: \(line)") }
        XCTAssertEqual(proc.terminationStatus, 0, report.replacingOccurrences(of: "\n", with: " "))
        XCTAssertTrue(report.contains("painel OK"), "Conferir a via da concessão")
    }
}
