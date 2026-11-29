type ResultEvent = { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> };
type Recognition = { continuous: boolean; interimResults: boolean; lang: string; onstart?: (() => void) | null; onspeechstart?: (() => void) | null; onspeechend?: (() => void) | null; onresult: ((event: ResultEvent) => void) | null; onerror: ((event: { error: string }) => void) | null; onend: (() => void) | null; start(): void; stop(): void; abort(): void };
type RecognitionConstructor = new () => Recognition;
export const recognitionConstructor = () => {
  const w = window as unknown as { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
  return w.SpeechRecognition || w.webkitSpeechRecognition;
};
export class VoiceCapture {
  private recognition: Recognition | null = null;
  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;
  private interval: ReturnType<typeof setInterval> | undefined;
  private fallback: ReturnType<typeof setTimeout> | undefined;
  private text = '';
  private previous = '';
  private lastSound = Date.now();
  private stopped = false;
  private finishing = false;
  private save = false;
  constructor(private callbacks: { transcript(text: string): void; finish(text: string, save: boolean): void; error(message: string): void }) {}
  async start() {
    const Constructor = recognitionConstructor();
    if (!Constructor) { this.callbacks.error('Voice entry is unavailable in this browser. You can type a ticket below.'); return; }
    const android = /Android/i.test(navigator.userAgent);
    try {
      if (!android) {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      if (this.stopped) { this.release(); return; }
      this.context = new AudioContext();
      // Autoplay rules may suspend the analyser until the user interacts.
      void this.context.resume().catch(() => {});
      const analyser = this.context.createAnalyser();
      analyser.fftSize = 1024;
      this.context.createMediaStreamSource(this.stream).connect(analyser);
      const data = new Float32Array(analyser.fftSize);
      this.lastSound = Date.now();
      this.interval = setInterval(() => {
        if (this.context?.state !== 'running') return;
        analyser.getFloatTimeDomainData(data);
        const rms = Math.sqrt(data.reduce((sum, v) => sum + v * v, 0) / data.length);
        if (rms > 0.018) this.lastSound = Date.now();
        if (Date.now() - this.lastSound >= 3000) this.stop(true);
      }, 100);
      }
      const recognition = new Constructor();
      this.recognition = recognition;
      recognition.continuous = !android;
      const usesSpeechTimer = () => android || this.context?.state !== 'running';
      const silence = () => { clearTimeout(this.fallback); this.fallback = setTimeout(() => this.stop(true), 3000); };
      recognition.onstart = () => { this.lastSound = Date.now(); if (usesSpeechTimer()) silence(); };
      recognition.onspeechstart = () => clearTimeout(this.fallback);
      recognition.onspeechend = () => { if (usesSpeechTimer()) silence(); };
      recognition.interimResults = true;
      recognition.lang = 'en-US';
      recognition.onresult = event => {
        const current = Array.from(event.results).map(r => r[0].transcript).join(' ');
        this.text = [this.previous, current].filter(Boolean).join(' ');
        this.lastSound = Date.now();
        this.callbacks.transcript(this.text);
        if (usesSpeechTimer()) silence();
      };
      recognition.onerror = event => {
        if (this.stopped || this.finishing) return;
        if (event.error === 'no-speech') { this.stop(true); return; }
        this.callbacks.error(event.error === 'not-allowed' ? 'Microphone access was denied. Allow it in your browser settings or type below.' : `Voice entry stopped (${event.error}). Your draft has been kept.`);
        this.stop(false);
      };
      recognition.onend = () => {
        if (this.stopped) return;
        if (this.finishing) { this.complete(); return; }
        if (usesSpeechTimer()) {
          clearTimeout(this.fallback);
          this.fallback = setTimeout(() => this.stop(true), Math.max(0, 3000 - (Date.now() - this.lastSound)));
          return;
        }
        // Browsers may end recognition before our silence timer; preserve text across restarts.
        this.previous = this.text;
        try { recognition.start(); } catch { this.callbacks.error('Voice entry stopped. Your draft has been kept.'); this.stop(false); }
      };
      recognition.start();
    } catch {
      if (!this.stopped) { this.callbacks.error('Could not start the microphone. Check permission or type your ticket.'); this.stop(false); }
    }
  }
  stop(save = false) {
    if (this.stopped || this.finishing) return;
    this.finishing = true;
    this.save = save;
    clearInterval(this.interval);
    clearTimeout(this.fallback);
    this.stream?.getTracks().forEach(track => track.stop());
    this.fallback = setTimeout(() => this.complete(), 1200);
    if (this.recognition) { try { this.recognition.stop(); } catch { this.complete(); } }
    else this.complete();
  }
  private complete() {
    if (this.stopped) return;
    this.stopped = true;
    this.release();
    this.callbacks.finish(this.text, this.save);
  }
  cancel() { this.stopped = true; this.release(); }
  private release() {
    clearInterval(this.interval); clearTimeout(this.fallback);
    if (this.recognition) { this.recognition.onstart = null; this.recognition.onspeechstart = null; this.recognition.onspeechend = null; this.recognition.onend = null; this.recognition.onresult = null; this.recognition.onerror = null; this.recognition.abort(); }
    this.stream?.getTracks().forEach(track => track.stop());
    void this.context?.close().catch(() => {});
  }
}
