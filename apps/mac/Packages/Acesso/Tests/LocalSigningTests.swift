import Foundation
import XCTest

final class LocalSigningTests: XCTestCase {
    func testReadAcrossTwoLocalSignatures() throws {
        let env = ProcessInfo.processInfo.environment
        guard env["GITHUB_ACTIONS"] == "true", env["GITHUB_REF_NAME"]?.contains("ms81-chave") == true
        else { throw XCTSkip("Sonda exclusiva do Mac descartável.") }
        let proc = Process()
        let output = Pipe()
        proc.executableURL = URL(fileURLWithPath: "/bin/bash")
        proc.currentDirectoryURL = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .appendingPathComponent("../../..").standardizedFileURL
        proc.arguments = ["local/Provas/chave.sh"]
        proc.standardOutput = output
        proc.standardError = output
        try proc.run()
        let report = String(decoding: output.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
        proc.waitUntilExit()
        for line in report.split(separator: "\n") { print("reaberto: \(line)") }
        XCTAssertEqual(proc.terminationStatus, 0, report)
        XCTAssertEqual(report, "v1 gravou e conferiu\nv1 leu sem interação\nv2 OSStatus=-25293 interação necessária=false\n", report)
    }
}
