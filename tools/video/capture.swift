// Records two input channels of the default input device to a float WAV, until stdin says "q" or closes.
//   swiftc -O tools/video/capture.swift -o tools/video/out/capture
//   tools/video/out/capture out.wav [firstChannel=9]
import AVFoundation
import Foundation

let args = CommandLine.arguments
let path = args[1]
let first = (args.count > 2 ? Int(args[2]) ?? 9 : 9) - 1
let engine = AVAudioEngine()
let input = engine.inputNode
let fmt = input.inputFormat(forBus: 0)
let outFmt = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: fmt.sampleRate, channels: 2, interleaved: false)!
var file: AVAudioFile? = try! AVAudioFile(forWriting: URL(fileURLWithPath: path), settings: outFmt.settings, commonFormat: .pcmFormatFloat32, interleaved: false)
var started = false
FileHandle.standardError.write("device: \(fmt.channelCount) ch at \(fmt.sampleRate) Hz\n".data(using: .utf8)!)
input.installTap(onBus: 0, bufferSize: 4096, format: fmt) { buf, _ in
  if !started {
    started = true
    FileHandle.standardError.write(String(format: "first-buffer %.3f\n", Date().timeIntervalSince1970).data(using: .utf8)!)
  }
  let n = Int(buf.frameLength)
  let out = AVAudioPCMBuffer(pcmFormat: outFmt, frameCapacity: buf.frameLength)!
  out.frameLength = buf.frameLength
  for (o, i) in [(0, first), (1, first + 1)] { memcpy(out.floatChannelData![o], buf.floatChannelData![i], n * 4) }
  try? file?.write(from: out)
}
try! engine.start()
while let line = readLine() { if line.hasPrefix("q") { break } }
engine.stop()
input.removeTap(onBus: 0)
file = nil
