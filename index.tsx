/* tslint:disable */
/**

* @license
* SPDX-License-Identifier: Apache-2.0
  */

import {LitElement, css, html} from 'lit';
import {customElement, state} from 'lit/decorators.js';
import './visual-3d';

// --- URLs para los microservicios ---
const STT_WEBSOCKET_URL = 'ws://localhost:8766';
const TTS_WEBSOCKET_URL = 'ws://localhost:8767';
const LANG_GRAPH_API_URL = 'http://localhost:8000/langgraph/invoke';

// --- Constantes para la Interrupción ---
const INTERRUPTION_THRESHOLD = 0.1;

@customElement('gdm-live-audio')
export class GdmLiveAudio extends LitElement {
  @state() isSessionActive = false;
  @state() status = 'Click para hablar.';
  @state() error = '';
  @state() transcription = '';
  @state() agentResponse = '';

  // Nodos de Web Audio API (ahora se inicializan al cargar)
  @state() inputNode!: GainNode;
  @state() outputNode!: GainNode;

  // WebSockets
  private sttWs?: WebSocket;
  private ttsWs?: WebSocket;

  // Contexto de Audio y Procesamiento
  private audioContext!: AudioContext;
  private microphoneSource?: MediaStreamAudioSourceNode;
  private scriptProcessor?: ScriptProcessorNode;
  private analyserNode!: AnalyserNode;
  private analyserDataArray!: Float32Array;

  // Lógica de TTS y Interrupción
  private ttsAudioQueue: ArrayBuffer[] = [];
  private isPlayingTts = false;
  private currentTtsSource?: AudioBufferSourceNode;
  private interruptionCheckHandle?: number;

  static styles = css `    /* Estilos (sin cambios) */     :host { display: block; width: 100%; height: 100vh; overflow: hidden; background-color: #000; }     .controls { z-index: 10; position: absolute; bottom: 10vh; left: 0; right: 0; display: flex; justify-content: center; }     button { outline: none; border: 1px solid rgba(255, 255, 255, 0.2); color: white; border-radius: 12px; background: rgba(255, 255, 255, 0.1); width: 64px; height: 64px; cursor: pointer; font-size: 24px; }     .status-container { position: absolute; bottom: 5vh; left: 0; right: 0; z-index: 10; text-align: center; color: white; font-family: sans-serif; }     .transcription-container { position: absolute; top: 5vh; left: 20px; right: 20px; background: rgba(0, 0, 0, 0.7); color: white; padding: 20px; border-radius: 10px; font-family: sans-serif; max-height: 40vh; overflow-y: auto; text-align: center; }  `;

  constructor() {
    super();
    this.initAudioContext(); // Crear contexto de audio silencioso al inicio
    this.setupWebSockets();
  }

  // NUEVO: Inicializa el contexto de audio y los nodos al cargar la página
  private initAudioContext() {
    this.audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
    this.inputNode = this.audioContext.createGain();
    this.outputNode = this.audioContext.createGain();
    this.analyserNode = this.audioContext.createAnalyser();
    this.analyserDataArray = new Float32Array(this.analyserNode.fftSize);
    // Conectar el nodo de entrada al analizador para la interrupción
    this.inputNode.connect(this.analyserNode);
  }

  private setupWebSockets() {
    // STT WebSocket
    this.sttWs = new WebSocket(STT_WEBSOCKET_URL);
    this.sttWs.onmessage = (event) => {
      const data = JSON.parse(event.data);
      if (data.type === 'transcription' && data.text) {
        this.transcription = data.text;
        this.sendTextToLangGraph(data.text);
      }
    };
    this.sttWs.onerror = () => this.updateError('Error de conexión STT.');

    // TTS WebSocket
    this.ttsWs = new WebSocket(TTS_WEBSOCKET_URL);
    this.ttsWs.onmessage = (event) => {
      this.ttsAudioQueue.push(event.data);
      if (!this.isPlayingTts) this.playNextTtsChunk();
    };
    this.ttsWs.onerror = () => this.updateError('Error de conexión TTS.');
  }

  // MODIFICADO: Ahora solo activa el micrófono y lo conecta a los nodos existentes
  private async startSession() {
    if (this.isSessionActive) return;
    this.updateStatus('Solicitando permiso de micrófono...');
    try {
      if (this.audioContext.state === 'suspended') {
        await this.audioContext.resume();
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      this.microphoneSource = this.audioContext.createMediaStreamSource(stream);
      this.microphoneSource.connect(this.inputNode);

      // --- INICIO DE LA MEJORA: AudioWorklet ---
      // Cargar el módulo del worklet desde el archivo externo
      await this.audioContext.audioWorklet.addModule('Public/audio-processor.js');
      
      // Crear el nodo del worklet
      this.workletNode = new AudioWorkletNode(this.audioContext, 'audio-processor');

      // Conectar el worklet al grafo de audio. El analizador sigue recibiendo la señal.
      this.analyserNode.connect(this.workletNode);
      // No conectar el worklet al destino de audio para evitar el eco del micrófono
      // this.workletNode.connect(this.audioContext.destination);

      // Enviar mensaje 'start' al worklet para iniciar la grabación
      this.workletNode.port.postMessage({type: 'start'});

      // Escuchar los mensajes (chunks de audio) que envía el worklet
      this.workletNode.port.onmessage = (event) => {
        console.log('Frontend: Mensaje del worklet recibido.');
        console.log(`Frontend: isSessionActive=${this.isSessionActive}, sttWs.readyState=${this.sttWs?.readyState}, isPlayingTts=${this.isPlayingTts}`);
        
        // Verificar el tipo de mensaje del worklet
        if (event.data.type === 'audioData') {
          const int16Array = event.data.data; // El worklet ya envía Int16Array
          
          if (!this.isSessionActive || this.sttWs?.readyState !== WebSocket.OPEN || this.isPlayingTts) {
            console.log('Frontend: Condición de envío no cumplida. Retornando.');
            return;
          }
          
          // Enviar los datos Int16 al WebSocket del STT
          this.sttWs.send(int16Array.buffer); // Enviar el ArrayBuffer subyacente
          console.log(`Frontend: Enviando ${int16Array.buffer.byteLength} bytes de audio.`);
        } else {
          console.log('Frontend: Mensaje de worklet de tipo desconocido:', event.data.type);
        }
      };
      // --- FIN DE LA MEJORA ---

      this.isSessionActive = true;
      this.updateStatus('🔴 Escuchando...');
    } catch (err) {
      this.updateError('No se pudo acceder al micrófono.');
      console.error(err);
    }
  }

  // MODIFICADO: Solo desconecta la fuente del micrófono
  private stopSession() {
    if (!this.isSessionActive) return;

    // Enviar mensaje 'stop' al worklet para detener la grabación
    this.workletNode?.port.postMessage({type: 'stop'});

    this.microphoneSource?.disconnect();
    this.workletNode?.disconnect();
    this.isSessionActive = false;
    this.stopTtsPlayback();
    this.updateStatus('Click para hablar.');
  }

  private toggleSession() {
    this.isSessionActive ? this.stopSession() : this.startSession();
  }

  private async sendTextToLangGraph(text: string) {
    this.updateStatus('🤖 Pensando...');
    this.agentResponse = '';
    try {
      const response = await fetch(LANG_GRAPH_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: { "question": text } }),
      });
      if (!response.ok) throw new Error(`Error del servidor: ${response.status}`);
      const result = await response.json();
      const agentText = result.output.content || result.output;
      this.agentResponse = agentText;
      this.updateStatus('Sintetizando respuesta...');
      if (this.ttsWs?.readyState === WebSocket.OPEN) {
        this.ttsWs.send(agentText);
      }
    } catch (error: any) {
      this.updateError(`Error al contactar a LangGraph: ${error.message}`);
    }
  }

  // MODIFICADO: Ya no crea el contexto ni el outputNode
  private async playNextTtsChunk() {
    if (this.ttsAudioQueue.length === 0) {
      this.isPlayingTts = false;
      this.stopInterruptionCheck();
      if(this.isSessionActive) this.updateStatus('🔴 Escuchando...');
      return;
    }

    this.isPlayingTts = true;
    this.updateStatus('🔊 Hablando...');
    const audioData = this.ttsAudioQueue.shift()!;

    const audioBuffer = await this.audioContext.decodeAudioData(audioData);
    this.currentTtsSource = this.audioContext.createBufferSource();
    this.currentTtsSource.buffer = audioBuffer;

    this.currentTtsSource.connect(this.outputNode);
    this.outputNode.connect(this.audioContext.destination);

    this.currentTtsSource.start();
    this.startInterruptionCheck();

    this.currentTtsSource.onended = () => {
      this.playNextTtsChunk();
    };
  }

  // MODIFICADO: Ya no pone el outputNode a undefined
  private stopTtsPlayback() {
    if (!this.isPlayingTts) return;
    this.currentTtsSource?.stop();
    this.currentTtsSource = undefined;
    this.ttsAudioQueue = [];
    this.isPlayingTts = false;
    this.stopInterruptionCheck();
    if(this.isSessionActive) this.updateStatus('🔴 Escuchando...');
  }

  private startInterruptionCheck() {
    this.interruptionCheckHandle = requestAnimationFrame(() => this.checkForInterruption());
  }

  private stopInterruptionCheck() {
    if (this.interruptionCheckHandle) cancelAnimationFrame(this.interruptionCheckHandle);
  }

  private checkForInterruption() {
    if (!this.isPlayingTts) return;
    this.analyserNode.getFloatTimeDomainData(this.analyserDataArray);
    const maxVolume = this.analyserDataArray.reduce((max, current) => Math.max(max, Math.abs(current)), 0);
    if (maxVolume > INTERRUPTION_THRESHOLD) {
      console.log('¡Interrupción detectada!');
      this.stopTtsPlayback();
    } else {
      this.interruptionCheckHandle = requestAnimationFrame(() => this.checkForInterruption());
    }
  }

  private updateStatus(msg: string) { this.status = msg; this.error = ''; }
  private updateError(msg: string) { this.error = msg; this.status = ''; }

  // MODIFICADO: El visualizador ahora se renderiza incondicionalmente
  render() {
    return html `     <div class="transcription-container">         <p><strong>Tú:</strong> ${this.transcription}</p>         <p><strong>Agente:</strong> ${this.agentResponse}</p>       </div>       <div class="controls">         <button @click=${this.toggleSession}>${this.isSessionActive ? '⏹️' : '▶️'}</button>       </div>       <div class="status-container">${this.error || this.status}</div>       <gdm-live-audio-visuals-3d         .inputNode=${this.inputNode}         .outputNode=${this.outputNode}       ></gdm-live-audio-visuals-3d>   `;
  }
}