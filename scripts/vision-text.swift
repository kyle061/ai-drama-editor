import Foundation
import Vision

// Output only normalized rectangles in top-left coordinates. Keep each
// image's result in the same order as the checked frames.
let frames = CommandLine.arguments.dropFirst().map { path -> [[Double]]? in
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["zh-Hans", "en-US"]
    let handler = VNImageRequestHandler(url: URL(fileURLWithPath: path), options: [:])
    do {
        try handler.perform([request])
        return (request.results ?? []).compactMap { line in
            guard let candidate = line.topCandidates(1).first, candidate.confidence >= 0.45 else {
                return nil
            }
            let box = line.boundingBox
            return [box.minX, 1 - box.maxY, box.width, box.height]
        }
    } catch {
        return nil
    }
}
do {
    let data = try JSONEncoder().encode(frames)
    FileHandle.standardOutput.write(data)
} catch {
    exit(1)
}
