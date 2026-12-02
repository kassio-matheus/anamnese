import { useChatAudio } from "./chat-audio";
import { VoicePanel } from "./voice-panel";
import {
  attachmentAccept,
  ChatAction,
  ChatFiles,
  ChatFilePicker,
  PendingFiles,
} from "./chat-files";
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

export function Chat({
  call,
  base,
  close,
  go,
  selection,
  onMutation,
  conversation,
}) {
  const initial = conversation.current;
  const resume = !selection?.id || selection.id === initial?.patient?.id;
  const [patient, setPatient] = useState(
    selection?.id ? selection : (initial?.patient ?? null),
  );
  const [box, setBox] = useState(centered);
  const drag = useRef(null);
  useEffect(() => {
    const fit = () => setBox((old) => positionBox(old, "move", 0, 0));
    const escape = (event) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        close();
      }
    };
    window.addEventListener("resize", fit);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("resize", fit);
      window.removeEventListener("keydown", escape);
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
  const [messages, setMessages] = useState(() =>
    resume ? (initial?.messages ?? []) : [],
  );
  useEffect(() => {
    conversation.current = {
      patient,
      messages: messages.slice(-36).map((m) =>
        m.action
          ? {
              ...m,
              action: null,
              answer: "A proposta foi encerrada ao fechar a conversa.",
            }
          : m,
      ),
    };
  }, [messages, patient, conversation]);
  const [input, setInput] = useState("");
  const [files, setFiles] = useState([]);
  const [error, setError] = useState("");
  const voice = useChatAudio({
    call,
    patientId: patient?.id,
    onText: (text) =>
      setInput((old) => [old.trimEnd(), text].filter(Boolean).join(" ")),
  });
  const voiceBusy = ["starting", "recording", "processing"].includes(
    voice.phase,
  );
  const tooLong = input.length > 1200;
  const [busy, setBusy] = useState(false);
  const panel = useRef(null),
    active = useRef(null);
  useEffect(() => {
    panel.current?.scrollTo({ top: panel.current.scrollHeight });
  }, [messages, busy]);
  useEffect(() => () => active.current?.abort(), []);
  function reset(id = patient) {
    voice.discard();
    active.current?.abort();
    active.current = null;
    setBusy(false);
    setPatient(id);
    setMessages([]);
    setFiles([]);
    setError("");
    setInput("");
  }
  const actionLock = useRef(false);
  function updateAction(index, changes) {
    setMessages((old) =>
      old.map((item, i) => (i === index ? { ...item, ...changes } : item)),
    );
  }
  async function confirmAction(index, action, consent) {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusy(true);
    setError("");
    try {
      const saved = await call(action.path, {
        method: action.method,
        data:
          action.consent && consent
            ? { ...action.data, consent: "yes" }
            : action.data,
      });
      const target =
        action.target ||
        (saved?.id &&
        action.path.startsWith("/visits") &&
        action.method !== "DELETE"
          ? "/consultas/" + saved.id
          : undefined) ||
        (action.path.startsWith("/patients") && saved?.id
          ? "/pacientes/" + saved.id
          : action.path.startsWith("/visits/")
            ? action.method === "DELETE"
              ? "/consultas"
              : "/consultas/" + saved.id
            : "/configuracoes");
      updateAction(index, {
        action: null,
        answer:
          action.kind === "approval"
            ? "Anamnese aprovada."
            : "Concluído. " + action.title,
        attachments: action.attachmentsAfter ?? [],
        sources: [
          {
            kind: "Ver na plataforma",
            target,
            excerpt: action.title,
            visitId:
              action.path.startsWith("/visits") && saved?.id
                ? saved.id
                : undefined,
            patientId: saved?.patientId,
          },
        ],
      });
      onMutation(action);
    } catch (err) {
      setError(err.message);
    } finally {
      actionLock.current = false;
      setBusy(false);
    }
  }
  function addFiles(incoming) {
    if (active.current || busy) return;
    setError("");
    const next = [...files];
    const extensions = new Set(attachmentAccept.split(","));
    for (const file of incoming) {
      if (!extensions.has("." + file.name.split(".").at(-1).toLowerCase())) {
        setError("Formato de anexo não aceito: " + file.name);
        continue;
      }
      if (
        file.size > 5 * 1024 * 1024 ||
        next.length >= 3 ||
        next.reduce((sum, item) => sum + item.size, 0) + file.size >
          12 * 1024 * 1024
      ) {
        setError(
          "Envie até três arquivos de 5 MB cada, com até 12 MB no total.",
        );
        break;
      }
      if (
        file.size &&
        !next.some(
          (item) =>
            item.name === file.name &&
            item.size === file.size &&
            item.lastModified === file.lastModified,
        )
      )
        next.push(file);
    }
    setFiles(next);
  }
  async function submit(question) {
    const clean =
      question.trim() || (files.length ? "Analise os arquivos anexados." : "");
    if (
      !clean ||
      clean.length > 1200 ||
      active.current ||
      actionLock.current ||
      voiceBusy
    )
      return;
    const controller = new AbortController();
    active.current = controller;
    const history = messages
      .flatMap((item, index) => {
        if (item.role !== "user") return [];
        const reply = messages[index + 1];
        return [
          {
            question: item.text,
            answer:
              reply?.role === "assistant"
                ? reply.answer.slice(0, 4000)
                : undefined,
            references:
              reply?.role === "assistant"
                ? [...(reply.sources ?? []), ...(reply.attachments ?? [])]
                    .slice(-8)
                    .map(({ patientId, visitId, segmentId }) => ({
                      patientId,
                      visitId,
                      segmentId,
                    }))
                : undefined,
          },
        ];
      })
      .slice(-6);
    setMessages((old) => [
      ...old.map((item) =>
        item.action
          ? {
              ...item,
              action: null,
              answer: "A proposta anterior foi encerrada.",
            }
          : item,
      ),
      {
        role: "user",
        text: clean,
        uploaded: files.map(({ name, size, lastModified }) => ({
          name,
          size,
          lastModified,
        })),
      },
    ]);
    setInput("");
    voice.discard();
    setError("");
    setBusy(true);
    try {
      const payload = {
        question: clean,
        page: location.pathname,
        ...(patient ? { patientId: patient.id } : {}),
        history,
      };
      let data = payload;
      if (files.length) {
        data = new FormData();
        data.set("payload", JSON.stringify(payload));
        for (const file of files) data.append("attachments", file);
      }
      const result = await call("/chat", {
        method: "POST",
        signal: controller.signal,
        data,
      });
      if (active.current === controller) {
        setFiles([]);
        setMessages((old) => [...old, { role: "assistant", ...result }]);
      }
    } catch (err) {
      if (active.current === controller) {
        setInput((old) => old || question);
        setMessages((old) => old.slice(0, -1));
        setError(err.message);
      }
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
        "Mostre um resumo da última consulta em imagem",
      ]
    : [
        "Quem são os meus últimos 5 pacientes?",
        "Quais consultas estão em revisão?",
        "Exporte o histórico de consultas em CSV",
      ];
  return (
    <aside
      className="chat-drawer chat-window"
      role="dialog"
      aria-label="Assistente Geminesis"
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
          <strong>Assistente Geminesis</strong>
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
          disabled={busy}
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
                <Button
                  disabled={busy}
                  key={prompt}
                  onClick={() => submit(prompt)}
                >
                  {prompt}
                </Button>
              ))}
            </div>
          </div>
        )}
        {messages.map((item, i) => (
          <div className={"message " + item.role} key={i}>
            {item.role === "user" ? (
              <>
                {item.text}
                <PendingFiles files={item.uploaded ?? []} />
              </>
            ) : (
              <>
                <span className="answer-label">
                  <Sparkles size={14} />
                  {item.mode === "local"
                    ? "Busca textual"
                    : "Assistente clínico"}
                </span>
                <p>{item.answer}</p>
                {item.action && (
                  <ChatAction
                    key={item.action.path}
                    action={item.action}
                    busy={busy}
                    onCancel={() =>
                      updateAction(i, {
                        action: null,
                        answer: "Ação cancelada.",
                      })
                    }
                    onConfirm={(consent) =>
                      confirmAction(i, item.action, consent)
                    }
                  />
                )}
                <ChatFiles files={item.attachments} base={base} />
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
                          {source.date && (
                            <small>
                              <Clock3 size={11} />
                              {date(source.date)}
                              {source.start == null
                                ? ""
                                : " · " + time(source.start)}
                            </small>
                          )}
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
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes("Files"))
            event.preventDefault();
        }}
        onDrop={(event) => {
          if (event.dataTransfer.files.length) {
            event.preventDefault();
            addFiles([...event.dataTransfer.files]);
          }
        }}
        onSubmit={(e) => {
          e.preventDefault();
          submit(input);
        }}
      >
        <VoicePanel voice={voice} />
        <PendingFiles
          files={files}
          busy={busy}
          onRemove={(index) =>
            setFiles((old) => old.filter((_, i) => i !== index))
          }
        />
        {tooLong && (
          <p className="voice-error" role="status">
            A gravação gerou {input.length} caracteres. Revise a pergunta até o
            limite de 1.200 para enviar.
          </p>
        )}
        <div className="chat-composer">
          <ChatFilePicker disabled={busy || voiceBusy} onPick={addFiles} />
          <Textarea
            rows={2}
            placeholder="Digite ou grave sua pergunta…"
            aria-label="Sua pergunta"
            value={input}
            maxLength={1200}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                submit(input);
              }
            }}
          />
          <Button
            type="button"
            aria-label={
              voice.phase === "recording"
                ? "Encerrar gravação"
                : "Gravar pergunta"
            }
            title={
              voice.phase === "recording"
                ? "Encerrar gravação"
                : "Gravar pergunta"
            }
            aria-pressed={voice.phase === "recording"}
            disabled={voiceBusy && voice.phase !== "recording"}
            onClick={voice.phase === "recording" ? voice.stop : voice.start}
            icon={voice.phase === "recording" ? Square : Mic}
            className={voice.phase === "recording" ? "voice-live" : ""}
          />
          <button
            type="submit"
            className="button primary"
            disabled={
              (!input.trim() && !files.length) || tooLong || busy || voiceBusy
            }
            aria-label="Enviar pergunta"
          >
            <ArrowUp size={17} />
          </button>
        </div>
      </form>
    </aside>
  );
}
