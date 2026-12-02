import { Textarea } from "@/components/ui/textarea";
import { PatientPicker } from "./pagination";
import { centered, positionBox } from "./chat-position";
import { Maximize2, Mic, Square, Grip } from "lucide-react";
import {
  ArrowUp,
  BookOpen,
  Clock3,
  MessageSquare,
  Plus,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, date, ErrorBox, time } from "./shared";

export function Chat({ call, close, go, selection }) {
  const [patient, setPatient] = useState(selection?.id ? selection : null);
  const [box, setBox] = useState(centered);
  const [voice, setVoice] = useState("idle");
  const drag = useRef(null),
    recording = useRef(null),
    stream = useRef(null),
    voiceTimer = useRef(null),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    const fit = () => setBox((old) => positionBox(old, "move", 0, 0));
    const escape = (event) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        close();
      }
    };
    window.addEventListener("resize", fit);
    window.addEventListener("keydown", escape);
    return () => {
      alive.current = false;
      window.removeEventListener("resize", fit);
      window.removeEventListener("keydown", escape);
      clearTimeout(voiceTimer.current);
      stream.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);
  function begin(direction, event) {
    if (event.button !== 0) return;
    drag.current = { direction, x: event.clientX, y: event.clientY, box };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function move(event) {
    if (
      !event.currentTarget.hasPointerCapture(event.pointerId) ||
      !drag.current
    )
      return;
    const action = drag.current;
    setBox(
      positionBox(
        action.box,
        action.direction,
        event.clientX - action.x,
        event.clientY - action.y,
      ),
    );
  }
  function keyMove(event) {
    const point = {
      ArrowLeft: [-24, 0],
      ArrowRight: [24, 0],
      ArrowUp: [0, -24],
      ArrowDown: [0, 24],
    }[event.key];
    if (!point) return;
    event.preventDefault();
    setBox((old) => positionBox(old, event.shiftKey ? "se" : "move", ...point));
  }
  async function recordVoice() {
    setError("");
    if (recording.current?.state === "recording") {
      recording.current.stop();
      return;
    }
    setVoice("starting");
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder)
        throw new Error("O navegador não disponibilizou o microfone.");
      const microphone = await navigator.mediaDevices.getUserMedia({
        audio: true,
      });
      if (!alive.current) {
        microphone.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.current = microphone;
      const mimeType = ["audio/webm", "audio/mp4", "audio/ogg"].find((item) =>
        MediaRecorder.isTypeSupported(item),
      );
      const recorder = new MediaRecorder(
        microphone,
        mimeType ? { mimeType } : {},
      );
      recording.current = recorder;
      const chunks = [];
      recorder.ondataavailable = ({ data }) => {
        if (data.size) chunks.push(data);
      };
      recorder.onstop = async () => {
        clearTimeout(voiceTimer.current);
        microphone.getTracks().forEach((track) => track.stop());
        if (!alive.current) return;
        setVoice("processing");
        try {
          const mime = (
            recorder.mimeType ||
            chunks[0]?.type ||
            "audio/webm"
          ).split(";")[0];
          const audio = new Blob(chunks, { type: mime });
          if (!audio.size) throw new Error("Nenhum áudio foi gravado.");
          const data = new FormData();
          data.set("audio", audio, "pergunta." + mime.split("/")[1]);
          const result = await call("/chat/audio", { method: "POST", data });
          if (alive.current) setInput(result.text);
        } catch (e) {
          if (alive.current) setError(e.message);
        } finally {
          if (alive.current) setVoice("idle");
        }
      };
      recorder.start();
      setVoice("recording");
      voiceTimer.current = setTimeout(() => {
        if (recorder.state === "recording") recorder.stop();
      }, 60000);
    } catch (e) {
      stream.current?.getTracks().forEach((track) => track.stop());
      setError(
        e.name === "NotAllowedError"
          ? "Permita o acesso ao microfone para gravar sua pergunta."
          : e.message,
      );
      setVoice("idle");
    }
  }
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const panel = useRef(null),
    active = useRef(null);
  useEffect(() => {
    panel.current?.scrollTo({ top: panel.current.scrollHeight });
  }, [messages, busy]);
  useEffect(() => () => active.current?.abort(), []);
  function reset(id = patient) {
    active.current?.abort();
    active.current = null;
    setBusy(false);
    setPatient(id);
    setMessages([]);
    setError("");
    setInput("");
  }
  async function submit(question) {
    const clean = question.trim();
    if (!clean || active.current || voice !== "idle") return;
    const controller = new AbortController();
    active.current = controller;
    const history = messages
      .filter((item) => item.role === "user")
      .slice(-6)
      .map((item) => ({ question: item.text }));
    setMessages((old) => [...old, { role: "user", text: clean }]);
    setInput("");
    setError("");
    setBusy(true);
    try {
      const result = await call("/chat", {
        method: "POST",
        signal: controller.signal,
        data: {
          question: clean,
          ...(patient ? { patientId: patient.id } : {}),
          history,
        },
      });
      if (active.current === controller)
        setMessages((old) => [...old, { role: "assistant", ...result }]);
    } catch (err) {
      if (active.current === controller) setError(err.message);
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }
  const prompts = patient
    ? [
        "Quando os sintomas começaram?",
        "Quais alergias foram relatadas?",
        "O que consta na última consulta?",
      ]
    : [
        "Como exportar uma anamnese?",
        "Quais consultas estão em revisão?",
        "Como adicionar um campo personalizado?",
      ];
  return (
    <aside
      className="chat-drawer chat-window"
      role="dialog"
      aria-label="Assistente Gêminios"
      style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
    >
      {["n", "s", "e", "w", "ne", "nw", "se", "sw"].map((edge) => (
        <span
          aria-hidden="true"
          key={edge}
          className={"chat-resize " + edge}
          onPointerDown={(e) => begin(edge, e)}
          onPointerMove={move}
        />
      ))}
      <div className="chat-header">
        <span className="stat-icon mint">
          <Sparkles size={18} />
        </span>
        <div>
          <strong>Assistente Gêminios</strong>
          <small>Prontuário e recursos do espaço</small>
        </div>
        <button
          className="icon-button chat-grip"
          aria-label="Mover janela. Use as setas para mover e Shift com as setas para redimensionar"
          onPointerDown={(e) => begin("move", e)}
          onPointerMove={move}
          onKeyDown={keyMove}
        >
          <Grip size={17} />
        </button>
        <button
          className="icon-button"
          aria-label="Centralizar assistente"
          onClick={() => setBox(centered())}
        >
          <Maximize2 size={16} />
        </button>
        <button
          className="icon-button"
          onClick={() => reset()}
          aria-label="Nova conversa"
        >
          <Plus size={18} />
        </button>
        <button
          className="icon-button"
          onClick={close}
          aria-label="Fechar chat"
        >
          <X size={18} />
        </button>
      </div>
      <div className="chat-scope">
        <BookOpen size={15} />
        <PatientPicker
          call={call}
          value={patient}
          onChange={reset}
          placeholder="Todo o espaço"
          allowEmpty
        />
      </div>
      <div className="chat-body" ref={panel}>
        {!messages.length && (
          <div className="chat-welcome">
            <span>
              <MessageSquare size={24} />
            </span>
            <h2>Como posso ajudar?</h2>
            <p>
              Pergunte sobre um paciente, um trecho de consulta ou como usar a
              plataforma.
            </p>
            <div>
              {prompts.map((prompt) => (
                <Button key={prompt} onClick={() => submit(prompt)}>
                  {prompt}
                </Button>
              ))}
            </div>
          </div>
        )}
        {messages.map((item, i) => (
          <div className={"message " + item.role} key={i}>
            {item.role === "user" ? (
              item.text
            ) : (
              <>
                <span className="answer-label">
                  <Sparkles size={14} />
                  {item.mode === "local"
                    ? "Busca textual"
                    : "Assistente clínico"}
                </span>
                <p>{item.answer}</p>
                {item.providerError && (
                  <small className="provider-error">{item.providerError}</small>
                )}
                {!!item.sources.length && (
                  <div className="references">
                    {item.sources.map((source, n) => (
                      <button
                        key={n}
                        onClick={() => {
                          go(
                            source.target ||
                              (source.visitId
                                ? "/consultas/" +
                                  source.visitId +
                                  (source.start == null
                                    ? ""
                                    : "?t=" + source.start)
                                : "/pacientes/" + source.patientId),
                          );
                          close();
                        }}
                      >
                        <span>
                          <strong>
                            {source.citation ?? n + 1}.{" "}
                            {source.patientName
                              ? source.patientName + " · "
                              : ""}
                            {source.kind}
                          </strong>
                          <small>
                            <Clock3 size={11} />
                            {date(source.date)}
                            {source.start == null
                              ? ""
                              : " · " + time(source.start)}
                          </small>
                        </span>
                        <span>{source.excerpt}</span>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        ))}
        {busy && (
          <div className="message assistant">
            <span className="spinner" /> Consultando o histórico…
          </div>
        )}
        <ErrorBox error={error} />
      </div>
      <form
        className="chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit(input);
        }}
      >
        <Textarea
          rows={2}
          placeholder="Digite ou grave sua pergunta…"
          value={input}
          maxLength={1200}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit(input);
            }
          }}
        />
        <Button
          type="button"
          aria-label={
            voice === "recording" ? "Encerrar gravação" : "Gravar pergunta"
          }
          title={
            voice === "recording" ? "Encerrar gravação" : "Gravar pergunta"
          }
          disabled={voice === "starting" || voice === "processing"}
          onClick={recordVoice}
          icon={voice === "recording" ? Square : Mic}
          className={voice === "recording" ? "voice-live" : ""}
        />
        {voice === "processing" && <small role="status">Transcrevendo…</small>}
        <button
          type="submit"
          className="button primary"
          disabled={!input.trim() || busy || voice !== "idle"}
          aria-label="Enviar pergunta"
        >
          <ArrowUp size={17} />
        </button>
      </form>
    </aside>
  );
}
