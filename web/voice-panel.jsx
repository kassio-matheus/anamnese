import { AudioLines, Mic, RefreshCw, X } from "lucide-react";
import { Button, time } from "./shared";

const bars = [0.35, 0.58, 0.82, 1, 0.72, 0.9, 0.52, 0.32];
export function VoicePanel({ voice }) {
  if (voice.phase === "idle") return null;
  const recording = voice.phase === "recording";
  const processing = voice.phase === "processing";
  const status = {
    starting: "Aguardando microfone…",
    recording: "Gravando pergunta",
    processing: "Transcrevendo em português…",
    ready: "Transcrição pronta para revisar",
    error: "Confira a gravação",
  }[voice.phase];
  return (
    <div className="voice-panel" data-phase={voice.phase}>
      <div className="voice-heading">
        <span className="voice-symbol" aria-hidden="true">
          {recording ? <Mic size={16} /> : <AudioLines size={16} />}
        </span>
        <strong role="status">{status}</strong>
        {recording && (
          <span className="voice-timer" aria-label="Tempo gravado">
            {time(voice.seconds)} / {time(voice.maxSeconds)}
          </span>
        )}
        <button
          type="button"
          className="icon-button"
          onClick={voice.discard}
          aria-label={
            recording || processing || voice.phase === "starting"
              ? "Cancelar gravação"
              : "Fechar gravação"
          }
        >
          <X size={16} />
        </button>
      </div>
      {(recording || processing) && (
        <div className="voice-meter" aria-hidden="true">
          {bars.map((bar, index) => (
            <span
              key={index}
              style={{
                "--bar": recording
                  ? 0.14 + bar * (voice.level ?? 0) * 0.86
                  : bar,
                "--delay": index * 65 + "ms",
              }}
            />
          ))}
        </div>
      )}
      {recording && voice.quiet && (
        <p className="voice-hint">Som baixo. Fale mais perto do microfone.</p>
      )}
      {voice.error && (
        <p className="voice-error" role="alert">
          {voice.error}
        </p>
      )}
      {voice.url && !processing && (
        <div className="voice-controls">
          <audio
            className="player"
            controls
            preload="metadata"
            src={voice.url}
            aria-label="Ouvir gravação"
          />
          {voice.phase === "error" && (
            <Button type="button" icon={RefreshCw} onClick={voice.retry}>
              Tentar de novo
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
