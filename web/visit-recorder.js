import { useEffect, useRef, useState } from "react";

export const audioLimit = 24 * 1024 * 1024;
const maxSeconds = 14400;

export function useVisitRecorder({ onAudio, onError }) {
  const [phase, setPhase] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(null);
  const mounted = useRef(false);
  const current = useRef(null);

  function seconds(record = current.current) {
    if (!record) return elapsed;
    const ms =
      record.accumulated +
      (record.startedAt === null ? 0 : performance.now() - record.startedAt);
    return Math.min(maxSeconds, Math.floor(ms / 1000));
  }

  function release(record) {
    clearInterval(record.timer);
    record.stream?.getTracks().forEach((track) => track.stop());
    record.context?.close().catch(() => {});
  }

  function stop(record = current.current) {
    if (!record || !record.media || record.media.state === "inactive") return;
    record.accumulated +=
      record.startedAt === null ? 0 : performance.now() - record.startedAt;
    record.startedAt = null;
    setElapsed(seconds(record));
    setPhase("ending");
    record.media.stop();
  }

  useEffect(() => {
    mounted.current = true;
    const hide = () => {
      const record = current.current;
      if (record?.media && record.media.state !== "inactive") stop(record);
      else if (record && !record.media) {
        current.current = null;
        setPhase("");
      }
    };
    window.addEventListener("pagehide", hide);
    return () => {
      mounted.current = false;
      window.removeEventListener("pagehide", hide);
      const record = current.current;
      current.current = null;
      if (!record) return;
      if (record.media && record.media.state !== "inactive")
        record.media.stop();
      release(record);
    };
  }, []);

  async function start() {
    if (current.current) return;
    const record = { size: 0, chunks: [], accumulated: 0, startedAt: null };
    current.current = record;
    setPhase("starting");
    setElapsed(0);
    setLevel(null);
    onError("");
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder)
        throw new Error(
          "O navegador não oferece gravação. Envie um arquivo de áudio.",
        );
      record.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: { ideal: 1 },
          echoCancellation: { ideal: false },
          noiseSuppression: { ideal: false },
          autoGainControl: { ideal: true },
        },
      });
      if (!mounted.current || current.current !== record)
        return release(record);
      const mimeType = [
        "audio/webm;codecs=opus",
        "audio/mp4",
        "audio/ogg;codecs=opus",
      ].find((type) => MediaRecorder.isTypeSupported(type));
      const media = new MediaRecorder(record.stream, {
        ...(mimeType ? { mimeType } : {}),
        audioBitsPerSecond: 48000,
      });
      record.media = media;
      media.ondataavailable = ({ data }) => {
        if (!data.size || record.size + data.size > audioLimit) {
          if (data.size)
            record.notice =
              "Limite de tamanho atingido. O trecho capturado está disponível para conferir.";
          if (data.size) stop(record);
          return;
        }
        record.size += data.size;
        record.chunks.push(data);
        if (
          record.size >= audioLimit - 512 * 1024 &&
          media.state !== "inactive"
        ) {
          record.notice =
            "A gravação foi encerrada ao chegar perto do limite de 24 MB.";
          stop(record);
        }
      };
      media.onerror = () => {
        record.notice =
          "O navegador interrompeu o microfone. Confira o trecho capturado.";
        stop(record);
      };
      record.stream.getAudioTracks().forEach((track) => {
        track.addEventListener(
          "ended",
          () => {
            if (media.state === "inactive") return;
            record.notice =
              "O microfone foi desconectado. Confira o áudio capturado.";
            stop(record);
          },
          { once: true },
        );
      });
      media.onstop = () => {
        const duration = seconds(record);
        release(record);
        if (!mounted.current || current.current !== record) return;
        current.current = null;
        setPhase("");
        setElapsed(duration);
        setLevel(null);
        if (!record.chunks.length) {
          onError(
            "Nenhum áudio foi capturado. Confira o microfone e tente novamente.",
          );
          return;
        }
        const mime = (
          media.mimeType ||
          record.chunks[0].type ||
          "audio/webm"
        ).split(";")[0];
        const extension = mime.includes("mp4")
          ? "m4a"
          : mime.includes("ogg")
            ? "ogg"
            : "webm";
        onAudio(
          new File(record.chunks, "consulta." + extension, { type: mime }),
        );
        if (record.notice) onError(record.notice);
      };
      media.start(1000);
      record.startedAt = performance.now();
      setPhase("recording");
      try {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (Audio) {
          record.context = new Audio();
          record.analyser = record.context.createAnalyser();
          record.analyser.fftSize = 512;
          record.context
            .createMediaStreamSource(record.stream)
            .connect(record.analyser);
          record.samples = new Float32Array(record.analyser.fftSize);
          record.context.resume().catch(() => {});
        }
      } catch {
        // Audio capture works independently of the optional level meter.
        record.analyser = null;
      }
      record.timer = setInterval(() => {
        if (media.state !== "recording") return;
        const duration = seconds(record);
        setElapsed(duration);
        if (duration === maxSeconds) stop(record);
        if (!record.analyser || record.context.state !== "running") return;
        record.analyser.getFloatTimeDomainData(record.samples);
        const mean =
          record.samples.reduce((sum, sample) => sum + sample * sample, 0) /
          record.samples.length;
        setLevel(Math.min(1, Math.sqrt(mean) * 6));
      }, 125);
    } catch (error) {
      release(record);
      if (!mounted.current || current.current !== record) return;
      current.current = null;
      setPhase("");
      onError(
        error.name === "NotAllowedError"
          ? "Permita o acesso ao microfone para gravar."
          : error.message,
      );
    }
  }

  function togglePause() {
    const record = current.current;
    const media = record?.media;
    if (media?.state === "recording") {
      media.pause();
      record.accumulated += performance.now() - record.startedAt;
      record.startedAt = null;
      setElapsed(seconds(record));
      setLevel(null);
      setPhase("paused");
    } else if (media?.state === "paused") {
      media.resume();
      record.startedAt = performance.now();
      setPhase("recording");
    }
  }

  return { phase, elapsed, level, start, stop, togglePause, seconds };
}
