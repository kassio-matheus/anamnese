import { useEffect, useRef, useState } from "react";

const maxSeconds = 60;
const mimeOptions = [
  "audio/webm;codecs=opus",
  "audio/mp4",
  "audio/ogg;codecs=opus",
];
const empty = {
  phase: "idle",
  seconds: 0,
  level: null,
  quiet: false,
  url: "",
  error: "",
};

function release(take) {
  if (!take) return;
  clearInterval(take.meter);
  clearTimeout(take.timer);
  take.stream?.getTracks().forEach((track) => track.stop());
  if (take.context && take.context.state !== "closed")
    take.context.close().catch(() => {});
}

function wavFile(samples, rate) {
  const bytes = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(bytes);
  const label = (offset, text) =>
    [...text].forEach((char, index) =>
      view.setUint8(offset + index, char.charCodeAt(0)),
    );
  label(0, "RIFF");
  view.setUint32(4, bytes.byteLength - 8, true);
  label(8, "WAVE");
  label(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  label(36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (let index = 0; index < samples.length; index++) {
    const sample = Math.max(-1, Math.min(1, samples[index]));
    view.setInt16(
      44 + index * 2,
      Math.round(sample * (sample < 0 ? 32768 : 32767)),
      true,
    );
  }
  return new Blob([bytes], { type: "audio/wav" });
}

async function prepareRecording(blob) {
  const Offline =
    window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!Offline) return blob;
  try {
    const rate = 24000;
    const decoder = new Offline(1, 1, rate);
    const decoded = await decoder.decodeAudioData(await blob.arrayBuffer());
    if (decoded.numberOfChannels === 1)
      return wavFile(decoded.getChannelData(0), decoded.sampleRate);
    const mono = new Offline(1, decoded.length, decoded.sampleRate);
    const source = mono.createBufferSource();
    source.buffer = decoded;
    source.connect(mono.destination);
    source.start();
    return wavFile(
      (await mono.startRendering()).getChannelData(0),
      decoded.sampleRate,
    );
  } catch {
    return blob;
  }
}

export function useChatAudio({ call, patientId, onText }) {
  const current = useRef(null);
  const [voice, setVoice] = useState(empty);
  function dispose() {
    const take = current.current;
    current.current = null;
    take?.controller?.abort();
    if (take?.recorder?.state === "recording") take.recorder.stop();
    release(take);
    if (take?.url) URL.revokeObjectURL(take.url);
  }
  useEffect(() => dispose, []);
  function discard() {
    dispose();
    setVoice(empty);
  }
  async function transcribe(take) {
    take.controller = new AbortController();
    setVoice((old) => ({ ...old, phase: "processing", error: "" }));
    try {
      take.prepared ??= await prepareRecording(take.blob);
      if (current.current !== take) return;
      const data = new FormData();
      const extension =
        {
          "audio/wav": "wav",
          "audio/webm": "webm",
          "audio/ogg": "ogg",
          "audio/mp4": "mp4",
          "video/mp4": "mp4",
          "video/webm": "webm",
        }[take.prepared.type] ?? "webm";
      data.set("audio", take.prepared, "pergunta." + extension);
      if (patientId) data.set("patientId", patientId);
      const result = await call("/chat/audio", {
        method: "POST",
        data,
        signal: take.controller.signal,
      });
      if (current.current !== take) return;
      if (!result?.text?.trim())
        throw new Error("Não foi possível entender a gravação.");
      onText(result.text);
      setVoice((old) => ({ ...old, phase: "ready" }));
    } catch (error) {
      if (current.current === take && !take.controller.signal.aborted)
        setVoice((old) => ({ ...old, phase: "error", error: error.message }));
    }
  }
  async function start() {
    if (
      current.current?.recorder?.state === "recording" ||
      ["starting", "processing"].includes(voice.phase)
    )
      return;
    discard();
    const take = { chunks: [] };
    current.current = take;
    setVoice({ ...empty, phase: "starting" });
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder)
        throw new Error(
          "Este navegador não disponibilizou a gravação por microfone.",
        );
      const Context = window.AudioContext || window.webkitAudioContext;
      if (Context) {
        try {
          take.context = new Context();
          void take.context.resume().catch(() => {});
        } catch {
          /* Recording can proceed without the level indicator. */
        }
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: { ideal: 1 },
          echoCancellation: { ideal: true },
          noiseSuppression: { ideal: true },
          autoGainControl: { ideal: true },
        },
      });
      take.stream = stream;
      if (current.current !== take) {
        release(take);
        return;
      }
      const mimeType = mimeOptions.find((mime) =>
        MediaRecorder.isTypeSupported(mime),
      );
      const recorder = new MediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        audioBitsPerSecond: 96000,
      });
      take.recorder = recorder;
      const started = performance.now();
      let lastAudible = started;
      recorder.ondataavailable = ({ data }) => {
        if (data.size) take.chunks.push(data);
      };
      recorder.onerror = () => {
        if (current.current !== take) return;
        dispose();
        setVoice({
          ...empty,
          phase: "error",
          error: "O microfone parou de gravar. Tente novamente.",
        });
      };
      recorder.onstop = () => {
        release(take);
        if (current.current !== take) return;
        const seconds = (performance.now() - started) / 1000;
        const mime = (
          take.chunks[0]?.type ||
          recorder.mimeType ||
          mimeType ||
          ""
        ).split(";")[0];
        const blob = new Blob(take.chunks, { type: mime });
        if (!blob.size || seconds < 0.35) {
          setVoice({
            ...empty,
            phase: "error",
            error: "A gravação ficou curta demais. Grave a pergunta completa.",
          });
          return;
        }
        take.blob = blob;
        take.url = URL.createObjectURL(blob);
        setVoice({ ...empty, phase: "processing", seconds, url: take.url });
        void transcribe(take);
      };
      let analyser, samples;
      try {
        if (take.context) {
          analyser = take.context.createAnalyser();
          take.context.createMediaStreamSource(stream).connect(analyser);
          samples = new Float32Array(analyser.fftSize);
        }
      } catch {
        analyser = null;
      }
      recorder.start();
      setVoice({ ...empty, phase: "recording" });
      take.meter = setInterval(() => {
        let level = null;
        if (analyser) {
          analyser.getFloatTimeDomainData(samples);
          let square = 0;
          for (const sample of samples) square += sample * sample;
          level = Math.min(1, Math.sqrt(square / samples.length) * 10);
        }
        const now = performance.now();
        if (level >= 0.04) lastAudible = now;
        const seconds = Math.min(maxSeconds, (now - started) / 1000);
        const quiet = level != null && now - lastAudible > 2000;
        setVoice((old) => ({ ...old, seconds, level, quiet }));
      }, 80);
      take.timer = setTimeout(() => {
        if (recorder.state === "recording") recorder.stop();
      }, maxSeconds * 1000);
    } catch (error) {
      if (current.current !== take) return;
      dispose();
      let message = error.message;
      if (error.name === "NotAllowedError")
        message = "Permita o acesso ao microfone para gravar a pergunta.";
      if (error.name === "NotFoundError" || error.name === "NotReadableError")
        message =
          "Não foi possível usar o microfone. Confira se ele está conectado e disponível.";
      setVoice({ ...empty, phase: "error", error: message });
    }
  }
  return {
    ...voice,
    maxSeconds,
    start,
    discard,
    stop: () => {
      if (current.current?.recorder?.state === "recording")
        current.current.recorder.stop();
    },
    retry: () => {
      if (voice.phase === "error" && current.current?.blob)
        void transcribe(current.current);
    },
  };
}
