// swift-tools-version: 6.0
import PackageDescription

// ShellKit são as regras puras; Acesso cuida da entrada e do Chaveiro; DadosLocais fala com o
// serviço; Atualizacao confere e guarda versões; Alertas planeja as notificações; Casca é a janela e o WebKit; Principal só liga. O alvo 13.3 é o candidato medido em PR-01.
let package = Package(
    name: "AppDeMac",
    platforms: [.macOS("13.3")],
    targets: [
        .target(name: "ResumoWidget", path: "Packages/ResumoWidget/Sources"),
        .target(name: "ShellKit", path: "Packages/ShellKit/Sources"),
        .target(name: "Acesso", dependencies: ["ShellKit"], path: "Packages/Acesso/Sources"),
        .target(name: "DadosLocais", dependencies: ["ShellKit"], path: "Packages/DadosLocais/Sources"),
        .target(name: "Atualizacao", path: "Packages/Atualizacao/Sources"),
        .target(name: "Alertas", path: "Packages/Alertas/Sources"),
        .target(
            name: "Casca", dependencies: ["ShellKit", "Acesso", "DadosLocais", "Atualizacao", "Alertas", "ResumoWidget"],
            path: "App/Sources/Casca"),
        .target(name: "NoteFiles", dependencies: ["ShellKit"], path: "local/NoteFiles"),
        .testTarget(name: "NoteFilesTests", dependencies: ["NoteFiles", "ShellKit"], path: "local/NoteTests"),
        .target(name: "LocalBackup", dependencies: ["DadosLocais", "ShellKit", "NoteFiles"], path: "local/Backup"),
        .testTarget(name: "BackupTests", dependencies: ["LocalBackup", "DadosLocais", "ShellKit"], path: "local/BackupTests"),
        .target(name: "LocalImports", dependencies: ["ShellKit", "DadosLocais"], path: "local/Imports"),
        .testTarget(name: "LocalImportTests", dependencies: ["LocalImports", "DadosLocais", "ShellKit"], path: "local/ImportTests"),
        .executableTarget(name: "AppLocal", dependencies: ["LocalImports", "DadosLocais", "ShellKit", "NoteFiles", "LocalBackup"], path: "local/Sources"),
        .executableTarget(name: "Principal", dependencies: ["Casca"], path: "App/Sources/Principal"),
        .executableTarget(name: "ExtensaoWidget", dependencies: ["ResumoWidget", "ShellKit"], path: "Widget/Sources"),
        .testTarget(name: "ResumoWidgetTests", dependencies: ["ResumoWidget"], path: "Packages/ResumoWidget/Tests"),
        .testTarget(name: "ShellKitTests", dependencies: ["ShellKit"], path: "Packages/ShellKit/Tests"),
        .testTarget(name: "AcessoTests", dependencies: ["Acesso"], path: "Packages/Acesso/Tests"),
        .testTarget(
            name: "DadosLocaisTests", dependencies: ["DadosLocais"], path: "Packages/DadosLocais/Tests"),
        .testTarget(name: "AtualizacaoTests", dependencies: ["Atualizacao"], path: "Packages/Atualizacao/Tests"),
        .testTarget(name: "AlertasTests", dependencies: ["Alertas"], path: "Packages/Alertas/Tests"),
        .testTarget(name: "CascaTests", dependencies: ["Casca", "Alertas", "ResumoWidget"], path: "App/Tests/CascaTests"),
    ]
)
