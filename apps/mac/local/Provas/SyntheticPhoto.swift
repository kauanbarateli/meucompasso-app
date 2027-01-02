import CoreGraphics
import Foundation
import ImageIO

// Somente no Mac de prova. Variação espacial e grão determinísticos, sem arquivo de entrada.
guard ProcessInfo.processInfo.environment["GITHUB_ACTIONS"] == "true",
      CommandLine.arguments.count == 2 else { exit(64) }
let width = 6000, height = 4000
guard let canvas = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
        bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue),
      let pixels = canvas.data?.assumingMemoryBound(to: UInt8.self) else { exit(65) }
var seed: UInt32 = 115
for y in 0..<height {
    for x in 0..<width {
        seed = seed &* 1664525 &+ 1013904223
        let grain = Int(seed >> 27)
        let offset = (y * width + x) * 4
        pixels[offset] = UInt8((x / 19 + y / 61) % 224 + grain)
        pixels[offset + 1] = UInt8((y / 21 + x / 123) % 224 + grain)
        pixels[offset + 2] = UInt8((x ^ y) / 41 % 224 + grain)
        pixels[offset + 3] = 255
    }
}
let target = URL(fileURLWithPath: CommandLine.arguments[1])
guard let writer = CGImageDestinationCreateWithURL(target as CFURL, "public.jpeg" as CFString, 1, nil),
      let image = canvas.makeImage() else { exit(66) }
CGImageDestinationAddImage(writer, image, [kCGImageDestinationLossyCompressionQuality: 0.72] as CFDictionary)
guard CGImageDestinationFinalize(writer) else { exit(67) }
