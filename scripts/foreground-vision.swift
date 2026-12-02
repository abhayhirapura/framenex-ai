import CoreImage
import CoreML
import Foundation
import Vision

@available(macOS 14.0, *)
func extractForeground(input: URL, output: URL) throws {
    let handler = VNImageRequestHandler(url: input)
    let request = VNGenerateForegroundInstanceMaskRequest()
    do {
        try handler.perform([request])
    } catch {
        let stages = try request.supportedComputeStageDevices
        for (stage, devices) in stages {
            if let cpu = devices.first(where: { if case .cpu = $0 { return true }; return false }) {
                request.setComputeDevice(cpu, for: stage)
            }
        }
        try handler.perform([request])
    }
    guard let observation = request.results?.first, !observation.allInstances.isEmpty else {
        throw NSError(domain: "FrameNexForeground", code: 1, userInfo: [NSLocalizedDescriptionKey: "No foreground subject was detected"])
    }
    let buffer = try observation.generateMaskedImage(ofInstances: observation.allInstances, from: handler, croppedToInstancesExtent: false)
    guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) else {
        throw NSError(domain: "FrameNexForeground", code: 2)
    }
    try CIContext().writePNGRepresentation(of: CIImage(cvPixelBuffer: buffer), to: output, format: .RGBA8, colorSpace: colorSpace)
}

do {
    guard CommandLine.arguments.count == 3 else { exit(64) }
    guard #available(macOS 14.0, *) else { exit(69) }
    try extractForeground(input: URL(fileURLWithPath: CommandLine.arguments[1]), output: URL(fileURLWithPath: CommandLine.arguments[2]))
} catch {
    FileHandle.standardError.write(Data(error.localizedDescription.utf8))
    exit(1)
}
