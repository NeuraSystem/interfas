/**
 * AudioWorklet processor para reemplazar ScriptProcessorNode
 * Este archivo debe estar en una carpeta accesible por el servidor web
 */

class AudioProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.isRecording = false;
    this.bufferSize = 4096;
    this.buffer = new Float32Array(this.bufferSize);
    this.bufferIndex = 0;
    
    this.port.onmessage = (event) => {
      if (event.data.type === 'start') {
        this.isRecording = true;
      } else if (event.data.type === 'stop') {
        this.isRecording = false;
      }
    };
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    
    if (input && input.length > 0) {
      const inputChannel = input[0];
      
      if (output && output.length > 0) {
        output[0].set(inputChannel);
      }
      
      // CORRECCIÓN: Se elimina la comprobación de 'hasSignal'.
      // Se envía todo el audio (voz y silencio) para que el VAD del servidor decida.
      if (this.isRecording && inputChannel && inputChannel.length > 0) {
        for (let i = 0; i < inputChannel.length; i++) {
          this.buffer[this.bufferIndex] = inputChannel[i];
          this.bufferIndex++;
          
          if (this.bufferIndex >= this.bufferSize) {
            // Convertir Float32 a Int16 para el servidor VAD
            const int16Data = new Int16Array(this.bufferSize);
            for (let i = 0; i < this.bufferSize; i++) {
              int16Data[i] = Math.max(-32768, Math.min(32767, this.buffer[i] * 32767));
            }
            
            this.port.postMessage({
              type: 'audioData',
              data: int16Data
            });
            
            this.bufferIndex = 0;
          }
        }
      }
    }
    
    return true;
  }
}

registerProcessor('audio-processor', AudioProcessor);