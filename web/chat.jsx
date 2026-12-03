import { useChatAudio } from "./chat-audio";
import Markdown from "react-markdown";
import { VoicePanel } from "./voice-panel";
import {
  attachmentAccept,
  ChatAction,
  ChatFiles,
  ChatFilePicker,
  PendingFiles,
} from "./chat-files";
import { Textarea } from "@/components/ui/textarea";
import { ChatHistory } from "./chat-history";
import { PatientPicker, usePage } from "./pagination";
import { centered, positionBox } from "./chat-position";
import { Maximize2, Mic, Square, Grip } from "lucide-react";
import {
  ArrowUp,
  BookOpen,
  Clock3,
  MessageSquare,
  PanelLeft,
  Plus,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, date, ErrorBox, Loading, time } from "./shared";

const answerElements = [
  "p", "strong", "em", "ul", "ol", "li", "br", "h1", "h2", "h3",
  "h4", "h5", "h6", "blockquote", "code", "pre", "hr",
];

export default function Chat({ call, base, close, go, selection, onMutation }) {
  const [patient, setPatient] = useState(selection?.id ? selection : null);
  const storageKey = "geminesis.thread." + base;
  const [thread, setThread] = useState(null);
  const [older, setOlder] = useState(null);
  const [loadingThread, setLoadingThread] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(window.innerWidth >= 690);
  const [search, setSearch] = useState("");
  const history = usePage(call, "/chat-threads", { q: search, limit: 20 });
  const selectionRequest = useRef(null);
  const prependScroll = useRef(null);
  const retryTurn = useRef(null);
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
  const [messages, setMessages] = useState([]);
  function flatten(turns) {
    return turns.flatMap(({ id, question, reply, uploaded }) => [
      { role: "user", text: question, uploaded, turnId: id },
      { role: "assistant", ...reply, turnId: id },
    ]);
  }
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
    const view = panel.current;
    if (!view) return;
    if (prependScroll.current != null) {
      view.scrollTop =
        view.scrollHeight - prependScroll.current + view.scrollTop;
      prependScroll.current = null;
    } else view.scrollTop = view.scrollHeight;
  }, [messages, busy]);
  useEffect(
    () => () => {
      active.current?.abort();
      selectionRequest.current?.abort();
    },
    [],
  );
  function remember(id) {
    if (id) sessionStorage.setItem(storageKey, id);
    else sessionStorage.removeItem(storageKey);
  }
  function clearComposer() {
    voice.discard();
    setFiles([]);
    setError("");
    setInput("");
    retryTurn.current = null;
  }
  function reset(subject = patient) {
    selectionRequest.current?.abort();
    setLoadingThread(false);
    clearComposer();
    remember(null);
    setThread(null);
    setOlder(null);
    setPatient(subject);
    setMessages([]);
    setHistoryOpen(window.innerWidth >= 690);
  }
  async function openThread(id, refresh = false) {
    selectionRequest.current?.abort();
    const controller = new AbortController();
    selectionRequest.current = controller;
    if (!refresh) clearComposer();
    setLoadingThread(true);
    setError("");
    try {
      const result = await call("/chat-threads/" + id, {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      remember(id);
      setThread(result.thread);
      setPatient(
        result.thread.patientId
          ? { id: result.thread.patientId, name: result.thread.patientName }
          : null,
      );
      setMessages(flatten(result.items));
      setOlder(result.older);
      if (
        !refresh &&
        (window.innerWidth < 690 ||
          (document.querySelector(".chat-layout")?.clientWidth ?? 0) < 575)
      )
        setHistoryOpen(false);
    } catch (err) {
      if (!controller.signal.aborted) {
        if (err.status === 404 && !thread) remember(null);
        else setError(err.message);
      }
    } finally {
      if (!controller.signal.aborted) setLoadingThread(false);
    }
  }
  useEffect(() => {
    const id = sessionStorage.getItem(storageKey);
    if (!selection?.id && id) void openThread(id);
  }, []);
  useEffect(() => {
    if (!thread?.busy || busy || loadingThread) return;
    const clock = setTimeout(() => openThread(thread.id, true), 2400);
    return () => clearTimeout(clock);
  }, [thread, busy, loadingThread]);
  async function loadOlder() {
    if (!older || loadingThread || !thread) return;
    const controller = new AbortController();
    selectionRequest.current = controller;
    setLoadingThread(true);
    try {
      const result = await call(
        "/chat-threads/" + thread.id + "?before=" + older,
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      prependScroll.current = panel.current?.scrollHeight ?? null;
      setMessages((previous) => [...flatten(result.items), ...previous]);
      setOlder(result.older);
    } catch (err) {
      if (!controller.signal.aborted) setError(err.message);
    } finally {
      if (!controller.signal.aborted) setLoadingThread(false);
    }
  }
  async function rename(item, title) {
    const next = await call("/chat-threads/" + item.id, {
      method: "PATCH",
      data: { title },
    });
    if (thread?.id === item.id) setThread(next);
    history.refresh();
  }
  async function remove(item) {
    await call("/chat-threads/" + item.id, { method: "DELETE" });
    if (thread?.id === item.id) reset();
    history.refresh();
  }
  const actionLock = useRef(false);
  function updateAction(index, changes) {
    setMessages((old) =>
      old.map((item, i) => (i === index ? { ...item, ...changes } : item)),
    );
  }
  async function storeOutcome(index, outcome) {
    const turnId = messages[index].turnId;
    updateAction(index, { ...outcome, action: null });
    if (thread?.id && turnId) {
      try {
        await call("/chat-threads/" + thread.id + "/turns/" + turnId, {
          method: "PATCH",
          data: outcome,
        });
      } catch (err) {
        setError(
          "A ação já foi processada, mas não consegui atualizar o histórico. " +
            err.message,
        );
      }
    }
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
      await storeOutcome(index, {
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
    if (active.current || busy || loadingThread) return;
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
      voiceBusy ||
      loadingThread ||
      thread?.busy
    )
      return;
    const controller = new AbortController();
    active.current = controller;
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
      };
      const saved =
        thread ??
        (await call("/chat-threads", {
          method: "POST",
          signal: controller.signal,
          data: {
            id: crypto.randomUUID(),
            title: clean.replace(/\s+/g, " ").slice(0, 90),
            ...(patient ? { patientId: patient.id } : {}),
          },
        }));
      if (active.current !== controller) return;
      remember(saved.id);
      setThread(saved);
      const requestId =
        retryTurn.current?.threadId === saved.id &&
        retryTurn.current.question === clean
          ? retryTurn.current.requestId
          : crypto.randomUUID();
      retryTurn.current = { threadId: saved.id, question: clean, requestId };
      Object.assign(payload, { threadId: saved.id, requestId });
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
        retryTurn.current = null;
        history.refresh();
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
          <small title={thread?.title}>
            {thread?.title ?? "Prontuário e recursos do espaço"}
          </small>
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label="Histórico de conversas"
          aria-expanded={historyOpen}
          onClick={() => setHistoryOpen((open) => !open)}
        >
          <PanelLeft size={17} />
        </button>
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
      <div className={"chat-layout " + (historyOpen ? "history-open" : "")}>
        {historyOpen && (
          <ChatHistory
            active={thread?.id}
            search={search}
            setSearch={setSearch}
            page={history}
            select={openThread}
            start={() => reset()}
            busy={busy || voiceBusy || loadingThread}
            rename={rename}
            remove={remove}
          />
        )}
        <div className="chat-main">
          <div className="chat-scope">
            <BookOpen size={15} />
            <PatientPicker
              call={call}
              value={patient}
              onChange={(subject) => {
                if (
                  !busy &&
                  !voiceBusy &&
                  !loadingThread &&
                  (subject?.id ?? null) !== (patient?.id ?? null)
                )
                  reset(subject);
              }}
              placeholder="Todo o espaço"
              allowEmpty
            />
          </div>
          <div className="chat-body" ref={panel}>
            {older && (
              <Button
                type="button"
                onClick={loadOlder}
                disabled={loadingThread || busy}
              >
                Carregar mensagens anteriores
              </Button>
            )}
            {loadingThread && !messages.length && <Loading />}
            {!messages.length && !loadingThread && !thread?.busy && (
              <div className="chat-welcome">
                <span>
                  <MessageSquare size={24} />
                </span>
                <h2>Como posso ajudar?</h2>
                <p>
                  Pergunte sobre um paciente, um trecho de consulta ou como usar
                  a plataforma.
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
                    <div className="answer-markdown">
                      <Markdown allowedElements={answerElements} skipHtml unwrapDisallowed>
                        {item.answer}
                      </Markdown>
                    </div>
                    {item.pendingOutcome && (
                      <small>
                        {item.actionTitle}. Peça uma nova prévia para executar.
                      </small>
                    )}
                    {item.action && (
                      <ChatAction
                        key={item.action.path}
                        action={item.action}
                        busy={busy}
                        onCancel={() =>
                          storeOutcome(i, {
                            answer: "Ação cancelada.",
                            attachments: [],
                            sources: [],
                          })
                        }
                        onConfirm={(consent) =>
                          confirmAction(i, item.action, consent)
                        }
                      />
                    )}
                    <ChatFiles files={item.attachments} base={base} />
                    {item.providerError && (
                      <small className="provider-error">
                        {item.providerError}
                      </small>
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
            {(busy || thread?.busy) && (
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
                A gravação gerou {input.length} caracteres. Revise a pergunta
                até o limite de 1.200 para enviar.
              </p>
            )}
            <div className="chat-composer">
              <ChatFilePicker
                disabled={busy || voiceBusy || loadingThread}
                onPick={addFiles}
              />
              <Textarea
                rows={2}
                placeholder="Digite ou grave sua pergunta…"
                aria-label="Sua pergunta"
                value={input}
                disabled={loadingThread}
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
                disabled={
                  loadingThread || (voiceBusy && voice.phase !== "recording")
                }
                onClick={voice.phase === "recording" ? voice.stop : voice.start}
                icon={voice.phase === "recording" ? Square : Mic}
                className={voice.phase === "recording" ? "voice-live" : ""}
              />
              <button
                type="submit"
                className="button primary"
                disabled={
                  (!input.trim() && !files.length) ||
                  tooLong ||
                  busy ||
                  voiceBusy ||
                  loadingThread ||
                  thread?.busy
                }
                aria-label="Enviar pergunta"
              >
                <ArrowUp size={17} />
              </button>
            </div>
          </form>
        </div>
      </div>
    </aside>
  );
}
