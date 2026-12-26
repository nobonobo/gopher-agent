// AudioWorklet processor: mic capture for chibi-asr.
// Posts Float32 chunks (copied) to the main thread; does not output audio.
class CaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input && input[0] && input[0].length) {
      this.port.postMessage(new Float32Array(input[0]));
    }
    return true;
  }
}
registerProcessor('capture-processor', CaptureProcessor);
