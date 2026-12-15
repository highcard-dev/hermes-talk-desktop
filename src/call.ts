import { invoke } from "@tauri-apps/api/core";
export interface Config {
  host: string;
  identity: string;
  port: number;
  mic: string;
  phrases: string;
  sensitivity: number;
  sound: boolean;
  timeout: number;
  autostart: boolean;
}
export function request<T>(
  route: string,
  body: object = {},
  config?: Config,
  secret?: string,
) {
  return invoke<T>("request", { route, body, config, secret });
}
export function tone(up: boolean) {
  try {
    const context = new AudioContext(),
      osc = context.createOscillator(),
      gain = context.createGain();
    osc.connect(gain);
    gain.connect(context.destination);
    osc.frequency.value = up ? 620 : 490;
    osc.frequency.setValueAtTime(up ? 890 : 310, context.currentTime + 0.09);
    gain.gain.value = 0.065;
    gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.26);
    osc.onended = () => void context.close();
    void context.resume();
    osc.start();
    osc.stop(context.currentTime + 0.27);
  } catch {
    /* A missing output device shouldn't strand the session. */
  }
}
export class Call {
  static smoke = false;
  private peer?: RTCPeerConnection;
  private media?: MediaStream;
  private speaker = new Audio();
  private wire?: RTCDataChannel;
  private controller = new AbortController();
  private last = Date.now();
  private speaking = false;
  private responding = false;
  private playing = false;
  private pending = 0;
  private seen = new Set<string>();
  private timer = 0;
  stage = "Connecting to Hermes…";
  private ctx?: AudioContext;
  private destination?: MediaStreamAudioDestinationNode;
  private next = 0;
  feed(rate: number, samples: number[]) {
    const ctx = this.ctx;
    if (!ctx || !this.destination || !this.ready || this.muted || this.closed)
      return;
    if (this.next > ctx.currentTime + 0.25) return;
    const buffer = ctx.createBuffer(1, samples.length, rate);
    buffer.copyToChannel(Float32Array.from(samples), 0);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.destination);
    if (this.next < ctx.currentTime) this.next = ctx.currentTime + 0.06;
    source.start(this.next);
    this.next += buffer.duration;
  }
  ready = false;
  muted = false;
  constructor(
    private cfg: Config,
    private change: () => void,
    private end: (error?: string) => void,
  ) {}
  private get closed() {
    return this.controller.signal.aborted;
  }
  private send(event: object) {
    if (!this.closed && this.wire?.readyState === "open")
      this.wire.send(JSON.stringify(event));
  }
  private async tool(item: {
    call_id: string;
    name: string;
    arguments: string;
  }) {
    if (this.closed || this.seen.has(item.call_id)) return;
    this.seen.add(item.call_id);
    this.pending++;
    let output = "Tool unavailable";
    try {
      const reply = await request<{ output: string }>("tool", {
        name: item.name,
        arguments: JSON.parse(item.arguments),
      });
      output = String(reply.output ?? "No output");
    } catch {
      /* Never send local exceptions or secrets to the provider. */
    }
    if (this.closed) return;
    this.send({
      type: "conversation.item.create",
      item: { type: "function_call_output", call_id: item.call_id, output },
    });
    this.last = Date.now();
    if (--this.pending === 0) this.send({ type: "response.create" });
  }
  private event(raw: string) {
    if (this.closed) return;
    const e = JSON.parse(raw);

    switch (e.type) {
      case "input_audio_buffer.speech_started":
        this.speaking = true;
        break;
      case "input_audio_buffer.speech_stopped":
        this.speaking = false;
        break;
      case "output_audio_buffer.started":
        this.playing = true;
        break;
      case "output_audio_buffer.stopped":
      case "output_audio_buffer.cleared":
        this.playing = false;
        break;
      case "response.created":
        this.responding = true;
        break;
      case "response.done":
        this.responding = false;
        if (e.response.status === "failed") {
          this.end("Voice provider error");
          return;
        }
        if (e.response.status === "completed") {
          for (const item of e.response.output ?? [])
            if (item.type === "function_call") void this.tool(item);
        }
        break;
      case "error":
        this.end("Realtime session error");
        return;
      default:
        return; // Never collect caption or transcript events.
    }
    this.last = Date.now();
  }
  async start() {
    this.timer = window.setInterval(() => {
      const elapsed = Date.now() - this.last;
      if (!this.ready) {
        if (elapsed > 90000) this.end("Connection timed out");
        return;
      }
      if (
        !this.speaking &&
        !this.responding &&
        !this.playing &&
        !this.pending &&
        elapsed > this.cfg.timeout * 1000
      )
        this.end();
      else if (elapsed > 600000) this.end("Call timed out");
    }, 500);
    const session = await request<{
      voiceMode: string;
      offerUrl: string;
      clientSecret: string;
    }>("session");
    if (this.closed) return;
    if (
      session.voiceMode !== "native" ||
      session.offerUrl !== "https://api.openai.com/v1/realtime/calls" ||
      !session.clientSecret
    )
      throw Error("Select native OpenAI Realtime in Hermes Talk");
    this.stage = "Starting audio…";
    const peer = (this.peer = new RTCPeerConnection());
    this.speaker.autoplay = true;
    peer.ontrack = ({ track }) => {
      this.speaker.srcObject = new MediaStream([track]);
      if (Call.smoke) this.speaker.muted = true;
      void this.speaker.play().catch(() => {
        if (!this.closed) this.end("Speaker playback blocked");
      });
    };
    peer.onconnectionstatechange = () => {
      if (
        !this.closed &&
        ["closed", "failed", "disconnected"].includes(peer.connectionState)
      )
        this.end("Connection lost");
    };
    this.ctx = new AudioContext();
    this.destination = this.ctx.createMediaStreamDestination();
    // Keep outgoing WebRTC packets flowing during brief capture gaps. WebKit
    // otherwise stops sending, so remote speech detection never sees silence.
    const silence = this.ctx.createConstantSource();
    silence.offset.value = 0;
    silence.connect(this.destination);
    silence.start();
    void this.ctx.resume();
    const stream = this.destination.stream;
    this.media = stream;
    for (const track of stream.getAudioTracks()) {
      track.enabled = false;
      track.onended = () => {
        if (!this.closed) this.end("Microphone disconnected");
      };
      peer.addTrack(track, stream);
    }
    const wire = (this.wire = peer.createDataChannel("oai-events"));
    wire.onmessage = (e) => this.event(e.data);
    wire.onclose = () => {
      if (!this.closed) this.end("Call closed");
    };
    wire.onopen = () => {
      if (this.closed) return;
      this.ready = true;
      this.last = Date.now();
      if (this.cfg.sound) tone(true);
      this.mute(this.muted);
      if (Call.smoke) {
        const verify = setInterval(async () => {
          if (this.closed) {
            clearInterval(verify);
            return;
          }
          const stats = await peer.getStats();
          stats.forEach((s) => {
            if (s.type === "inbound-rtp" && s.totalAudioEnergy > 0.0001) {
              clearInterval(verify);
              void invoke("display", {
                text: "Verified audio",
                calling: true,
                paused: false,
                update: "",
                frame: 1,
              });
            }
          });
        }, 500);
      }
    };
    this.stage = "Negotiating audio…";
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    this.stage = "Calling Realtime…";
    const response = await fetch(session.offerUrl, {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      headers: {
        "Content-Type": "application/sdp",
        Authorization: "Bearer " + session.clientSecret,
      },
      body: offer.sdp,
      signal: this.controller.signal,
    });
    if (!response.ok) throw Error("Voice provider refused call");
    this.stage = "Connecting WebRTC…";
    await peer.setRemoteDescription({
      type: "answer",
      sdp: await response.text(),
    });
    this.stage = "Opening audio channel…";
  }
  mute(value: boolean) {
    this.muted = value;
    if (this.ready) void invoke("arm", { enabled: !value, calling: true });
    this.media?.getTracks().forEach((t) => (t.enabled = this.ready && !value));
    this.change();
  }
  stop() {
    this.controller.abort();
    void this.ctx?.close();
    clearInterval(this.timer);
    this.media?.getTracks().forEach((t) => t.stop());
    this.wire?.close();
    this.peer?.close();
    this.speaker.pause();
    this.speaker.srcObject = null;
    if (this.cfg.sound && this.ready) tone(false);
  }
}
