import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  AudioLines,
  Bookmark,
  Check,
  ChevronDown,
  CircleCheck,
  ClipboardList,
  Download,
  FileAudio,
  FileText,
  Mic,
  Pause,
  Play,
  Plus,
  Settings2,
  Square,
  Upload,
  X,
} from "lucide-react";
import { CheckField } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PatientPicker } from "./pagination";
import { PatientForm } from "./patients";
import { Button, ErrorBox, Modal, time, useLoad } from "./shared";
import { audioLimit, useVisitRecorder } from "./visit-recorder";
import "./new-visit.css";

const initialTitle = "Consulta de anamnese";
const methods = [
  ["record", "Gravar", Mic],
  ["upload", "Enviar áudio", Upload],
  ["manual", "Colar transcrição", FileText],
];
const samplesFields = [
  ["clinicianVoice", "Voz do profissional"],
  ["patientVoice", "Voz do paciente"],
  ["companionVoice", "Voz do acompanhante"],
];
const phases = {
  starting: "Abrindo microfone…",
  recording: "Gravando",
  paused: "Em pausa",
  ending: "Preparando áudio…",
};

function InterviewGuide({ questions, covered, toggle }) {
  const groups = new Map();
  for (const question of questions) {
    const group = question[1];
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(question);
  }
  const [open, setOpen] = useState(() => new Set(["Queixa principal"]));
  return (
    <aside
      id="roteiro-entrevista"
      className="panel intake-guide"
      aria-labelledby="intake-guide-title"
    >
      <header>
        <span className="visit-icon">
          <ClipboardList size={19} />
        </span>
        <div>
          <h2 id="intake-guide-title">Roteiro da entrevista</h2>
          <p>Marque o que já abordou. Adapte as perguntas à consulta.</p>
        </div>
      </header>
      <div className="intake-progress">
        <progress
          value={covered.size}
          max={questions.length}
          aria-label="Perguntas abordadas"
        />
        <small>
          {covered.size} de {questions.length} abordadas
        </small>
      </div>
      {Array.from(groups, ([group, items]) => (
        <section className="guide-group" key={group}>
          <h3>
            <button
              type="button"
              aria-expanded={open.has(group)}
              onClick={() =>
                setOpen((previous) => {
                  const next = new Set(previous);
                  if (next.has(group)) next.delete(group);
                  else next.add(group);
                  return next;
                })
              }
            >
              <span>{group}</span>
              <small>
                {items.filter(([id]) => covered.has(id)).length}/{items.length}
              </small>
              <ChevronDown size={16} />
            </button>
          </h3>
          {open.has(group) && (
            <div className="guide-questions">
              {items.map(([id, , prompt]) => (
                <CheckField
                  key={id}
                  checked={covered.has(id)}
                  onChange={() => toggle(id)}
                >
                  {prompt}
                </CheckField>
              ))}
            </div>
          )}
        </section>
      ))}
      <a
        className="visit-back visit-guide-jump"
        href="#registro-conversa"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById("registro-conversa")?.scrollIntoView();
        }}
      >
        <Mic size={16} /> Voltar ao registro
      </a>
    </aside>
  );
}

function RecorderControls({ recorder, compact = false }) {
  const { phase, togglePause, stop } = recorder;
  if (!["recording", "paused"].includes(phase)) return null;
  return (
    <div className="visit-capture-actions">
      <Button
        type="button"
        icon={phase === "paused" ? Play : Pause}
        onClick={togglePause}
      >
        {phase === "paused" ? "Retomar" : "Pausar"}
      </Button>
      <Button
        type="button"
        icon={Square}
        variant={compact ? undefined : "primary"}
        onClick={() => stop()}
      >
        Encerrar
      </Button>
    </div>
  );
}

export function NewVisit({ active, call, go, selected, questions }) {
  const settings = useLoad(
    () => (active ? call("/settings") : Promise.resolve(null)),
    [active, call],
    { resources: active ? ["settings"] : [] },
  );
  const [person, setPerson] = useState(null);
  const [title, setTitle] = useState(initialTitle);
  const [mode, setMode] = useState("diarized");
  const [capture, setCapture] = useState("record");
  const [consent, setConsent] = useState(false);
  const [audio, setAudio] = useState(null);
  const [preview, setPreview] = useState("");
  const [transcript, setTranscript] = useState("");
  const [samples, setSamples] = useState({});
  const [bookmarks, setBookmarks] = useState([]);
  const [covered, setCovered] = useState(new Set());
  const [modal, setModal] = useState("");
  const [error, setError] = useState("");
  const [loadingPatient, setLoadingPatient] = useState(false);
  const [sending, setSending] = useState(false);
  const [completed, setCompleted] = useState(null);
  const submitting = useRef(false);
  const onVisit = useRef(active);
  useEffect(() => {
    onVisit.current = active;
  }, [active]);
  const recorder = useVisitRecorder({ onAudio: setAudio, onError: setError });
  const { phase, elapsed, level } = recorder;
  const locked = Boolean(phase || sending);
  const dirty = Boolean(
    locked ||
    consent ||
    audio ||
    transcript ||
    title !== initialTitle ||
    covered.size,
  );
  const ownsCapture = Boolean(phase || audio || transcript || sending);
  const methodError = active ? settings.error : "";
  const patientConflict = selected && dirty && person && person.id !== selected;

  useEffect(() => {
    setLoadingPatient(false);
    if (!active || !selected || dirty || selected === person?.id) return;
    const controller = new AbortController();
    setLoadingPatient(true);
    setError("");
    call("/patients/" + selected, { signal: controller.signal })
      .then(({ patient }) => setPerson(patient))
      .catch((err) => {
        if (!controller.signal.aborted) setError(err.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingPatient(false);
      });
    return () => controller.abort();
  }, [active, selected, call, dirty, person?.id]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  useEffect(() => {
    if (!audio) {
      setPreview("");
      return;
    }
    const url = URL.createObjectURL(audio);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [audio]);

  function reset() {
    setPerson(null);
    setTitle(initialTitle);
    setMode("diarized");
    setCapture("record");
    setConsent(false);
    setAudio(null);
    setTranscript("");
    setSamples({});
    setBookmarks([]);
    setCovered(new Set());
    setError("");
    setModal("");
  }

  function choosePatient(value) {
    if (ownsCapture && person?.id !== value.id) return;
    if (person?.id !== value.id) setConsent(false);
    setPerson(value);
    if (selected && selected !== value.id) go("/consultas/nova");
  }

  function switchCapture(id) {
    if (locked || id === capture) return;
    if (audio || transcript) {
      setModal(id);
      return;
    }
    setCapture(id);
    setError("");
  }

  function startRecording() {
    if (locked || !person || !consent) return;
    if (audio) setModal("rerecord");
    else void recorder.start();
  }

  function mark() {
    const second = recorder.seconds();
    setBookmarks((previous) =>
      previous.length < 40 && !previous.includes(second)
        ? [...previous, second]
        : previous,
    );
  }

  const ready = Boolean(
    !locked &&
    consent &&
    person &&
    title.trim() &&
    settings.value?.aiConnected &&
    (capture === "manual" ? transcript.trim() : audio),
  );

  async function submit(event) {
    event.preventDefault();
    if (!ready || submitting.current) return;
    submitting.current = true;
    setSending(true);
    setError("");
    try {
      const duration = capture === "record" ? elapsed : 0;
      const data = new FormData();
      Object.entries({
        patientId: person.id,
        title: title.trim(),
        mode: capture === "manual" ? "manual" : mode,
        consent: "yes",
        duration,
      }).forEach(([name, value]) => data.set(name, String(value)));
      if (capture === "manual") data.set("transcript", transcript);
      else {
        data.set("audio", audio);
        if (capture === "record" && bookmarks.length)
          data.set(
            "bookmarks",
            JSON.stringify(bookmarks.filter((second) => second <= duration)),
          );
        if (mode === "diarized")
          for (const [field, file] of Object.entries(samples))
            if (file) data.set(field, file);
      }
      const result = await call("/visits", { method: "POST", data });
      reset();
      if (onVisit.current) go("/consultas/" + result.id);
      else setCompleted(result.id);
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
      submitting.current = false;
    }
  }

  function seek(second) {
    const element = document.getElementById("captured-audio");
    if (element?.readyState) element.currentTime = second;
  }

  const dock =
    !active &&
    (dirty || completed) &&
    createPortal(
      <section
        className={"recording-dock" + (phase === "recording" ? " is-live" : "")}
        aria-label="Consulta em andamento"
      >
        <div className="dock-summary">
          <span className="visit-icon">
            {completed ? <Check size={18} /> : <Mic size={18} />}
          </span>
          <div>
            <strong>
              {phase
                ? phases[phase]
                : sending
                  ? "Enviando consulta…"
                  : completed
                    ? "Consulta enviada"
                    : "Consulta em andamento"}
            </strong>
            {phase && <span className="capture-clock">{time(elapsed)}</span>}
          </div>
        </div>
        <RecorderControls recorder={recorder} compact />
        <Button
          type="button"
          variant="primary"
          onClick={() => {
            go(completed ? "/consultas/" + completed : "/consultas/nova");
            setCompleted(null);
          }}
        >
          {completed ? "Abrir consulta" : "Voltar à consulta"}
        </Button>
        {completed && (
          <button
            type="button"
            className="icon-button"
            aria-label="Fechar aviso"
            onClick={() => setCompleted(null)}
          >
            <X size={17} />
          </button>
        )}
      </section>,
      document.body,
    );

  return (
    <>
      {dock}
      <div className="page new-visit-page" hidden={!active}>
        <div className="visit-heading">
          <button
            type="button"
            className="visit-back"
            onClick={() => go("/consultas")}
          >
            <ArrowLeft size={16} /> Consultas
          </button>
          <h1>Nova consulta</h1>
          <p>
            Conduza a entrevista, registre a conversa e gere um rascunho para
            revisar.
          </p>
          <a
            className="visit-back visit-guide-jump"
            href="#roteiro-entrevista"
            onClick={(event) => {
              event.preventDefault();
              document.getElementById("roteiro-entrevista")?.scrollIntoView();
            }}
          >
            <ClipboardList size={16} /> Ver roteiro da entrevista
          </a>
        </div>
        <ErrorBox error={error || methodError} />
        {patientConflict && (
          <div className="notice">
            Há uma consulta em andamento neste navegador. Conclua ou descarte
            essa consulta para iniciar outra.
          </div>
        )}
        {settings.value && !settings.value.aiConnected && (
          <div className="notice visit-ai-notice">
            <span>Conecte a OpenAI para gerar o rascunho da anamnese.</span>
            <Button type="button" onClick={() => go("/configuracoes")}>
              Configurar
            </Button>
          </div>
        )}
        <div className="visit-workspace">
          <form className="visit-form" onSubmit={submit}>
            <section className="panel visit-panel">
              <header className="visit-panel-head">
                <h2>Dados do atendimento</h2>
                <Button
                  type="button"
                  icon={Plus}
                  disabled={ownsCapture || loadingPatient}
                  onClick={() => setModal("patient")}
                >
                  Cadastrar paciente
                </Button>
              </header>
              <div className="form-grid">
                <div className="visit-field">
                  <span>Paciente</span>
                  <PatientPicker
                    call={call}
                    value={person}
                    onChange={choosePatient}
                    disabled={ownsCapture || loadingPatient}
                    placeholder={
                      loadingPatient
                        ? "Carregando paciente…"
                        : "Selecionar paciente"
                    }
                  />
                </div>
                <label>
                  Título da consulta
                  <Input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    readOnly={sending}
                    maxLength={160}
                    required
                  />
                </label>
              </div>
              <div className="visit-consent">
                <CheckField
                  checked={consent}
                  disabled={locked}
                  onChange={(e) => setConsent(e.target.checked)}
                >
                  {capture === "record"
                    ? "Confirmo que o paciente autorizou a gravação e o processamento da conversa."
                    : "Confirmo que o paciente autorizou o processamento do conteúdo da consulta."}
                </CheckField>
              </div>
            </section>
            <section id="registro-conversa" className="panel visit-panel">
              <header className="visit-panel-head">
                <h2>Registro da conversa</h2>
              </header>
              <div
                className="visit-methods"
                role="group"
                aria-label="Forma de registro"
              >
                {methods.map(([id, label, Icon]) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={id === capture}
                    disabled={locked}
                    onClick={() => switchCapture(id)}
                  >
                    <Icon size={17} /> {label}
                  </button>
                ))}
              </div>
              {capture === "record" && (
                <div
                  className={
                    "capture-studio " + (phase === "recording" ? "is-live" : "")
                  }
                >
                  <div className="capture-studio-top">
                    <span className="visit-icon">
                      <AudioLines size={22} />
                    </span>
                    <span className="capture-status">
                      {phases[phase] ||
                        (audio ? "Áudio capturado" : "Pronto para gravar")}
                    </span>
                  </div>
                  <strong className="capture-clock">
                    {time(phase || audio ? elapsed : 0)}
                  </strong>
                  <div
                    className="capture-meter"
                    role="meter"
                    aria-label="Nível do microfone"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round((level ?? 0) * 100)}
                  >
                    {Array.from({ length: 20 }, (_, i) => (
                      <i key={i} className={level > i / 20 ? "lit" : ""} />
                    ))}
                  </div>
                  <p>
                    {phase === "recording"
                      ? "Você pode usar outras telas enquanto grava."
                      : phase === "paused"
                        ? "Retome quando estiver pronto."
                        : audio
                          ? "Ouça a gravação antes de gerar o rascunho."
                          : "Selecione o paciente e confirme a autorização para iniciar."}
                  </p>
                  {!phase && (
                    <Button
                      type="button"
                      icon={Mic}
                      variant="primary"
                      disabled={!person || !consent || sending}
                      onClick={startRecording}
                    >
                      {audio ? "Gravar novamente" : "Iniciar gravação"}
                    </Button>
                  )}
                  <RecorderControls recorder={recorder} />
                  {phase === "recording" && (
                    <Button
                      type="button"
                      icon={Bookmark}
                      disabled={
                        bookmarks.length >= 40 || bookmarks.includes(elapsed)
                      }
                      onClick={mark}
                    >
                      Marcar trecho
                    </Button>
                  )}
                </div>
              )}
              {capture === "upload" && (
                <label className="dropzone">
                  <FileAudio size={22} />
                  <strong>
                    {audio?.name || "Escolha um arquivo de áudio"}
                  </strong>
                  <small>WebM, M4A, MP3, WAV, OGG e FLAC · até 24 MB</small>
                  <Input
                    type="file"
                    accept="audio/*,.webm,.m4a,.flac,.ogg"
                    disabled={sending}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (!file) return;
                      if (!file.size || file.size > audioLimit) {
                        event.target.value = "";
                        setError(
                          file.size
                            ? "O arquivo excede 24 MB."
                            : "O arquivo está vazio.",
                        );
                      } else {
                        setError("");
                        setAudio(file);
                      }
                    }}
                  />
                </label>
              )}
              {capture === "manual" && (
                <label>
                  Transcrição
                  <Textarea
                    rows={8}
                    value={transcript}
                    readOnly={sending}
                    maxLength={120000}
                    placeholder="Cole as falas da consulta…"
                    onChange={(event) => setTranscript(event.target.value)}
                  />
                </label>
              )}
              {preview && audio && (
                <div className="visit-preview">
                  <audio
                    id="captured-audio"
                    className="player"
                    controls
                    preload="metadata"
                    src={preview}
                  />
                  <a
                    className="visit-back"
                    href={preview}
                    download={audio.name}
                  >
                    <Download size={16} /> Baixar áudio
                  </a>
                </div>
              )}
              {!!bookmarks.length && (
                <div className="visit-bookmarks">
                  <strong>Trechos marcados</strong>
                  <div className="evidence">
                    {bookmarks.map((second) => (
                      <button
                        type="button"
                        key={second}
                        disabled={!preview}
                        onClick={() => seek(second)}
                      >
                        <Bookmark size={13} /> {time(second)}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {capture !== "manual" && (
                <details className="visit-options">
                  <summary>
                    <Settings2 size={16} /> Opções de transcrição{" "}
                    <ChevronDown size={16} />
                  </summary>
                  <label>
                    Modo
                    <select
                      value={mode}
                      disabled={locked}
                      onChange={(event) => setMode(event.target.value)}
                    >
                      <option value="diarized">
                        Identificar vozes e horários
                      </option>
                      <option value="economy">Econômico · texto simples</option>
                    </select>
                  </label>
                  {mode === "diarized" && (
                    <>
                      <p>
                        Opcionalmente envie de 2 a 10 segundos de cada voz, com
                        autorização e sem sobreposição. Até 2 MB por arquivo.
                      </p>
                      <div className="form-grid">
                        {samplesFields.map(([name, label]) => (
                          <div className="voice-sample" key={name}>
                            <label>
                              {label}
                              <Input
                                type="file"
                                accept="audio/*,.m4a,.webm,.wav"
                                disabled={!consent || locked}
                                onChange={(event) => {
                                  const file = event.target.files?.[0];
                                  if (!file) return;
                                  if (
                                    !file.size ||
                                    file.size > 2 * 1024 * 1024
                                  ) {
                                    event.target.value = "";
                                    setError(
                                      "Cada amostra deve conter áudio e ter até 2 MB.",
                                    );
                                  } else {
                                    setSamples((old) => ({
                                      ...old,
                                      [name]: file,
                                    }));
                                    setError("");
                                  }
                                }}
                              />
                            </label>
                            {samples[name] && (
                              <div className="voice-sample-file">
                                <small>{samples[name].name}</small>
                                <Button
                                  type="button"
                                  disabled={locked}
                                  onClick={() =>
                                    setSamples((old) => ({
                                      ...old,
                                      [name]: null,
                                    }))
                                  }
                                >
                                  Remover
                                </Button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </details>
              )}
            </section>
            <footer className="visit-footer">
              <Button
                type="button"
                disabled={locked}
                onClick={() => (dirty ? setModal("discard") : go("/consultas"))}
              >
                {dirty ? "Descartar consulta" : "Cancelar"}
              </Button>
              <Button
                type="submit"
                icon={CircleCheck}
                variant="primary"
                disabled={!ready}
              >
                {sending ? "Enviando…" : "Gerar rascunho"}
              </Button>
            </footer>
          </form>
          <InterviewGuide
            questions={questions}
            covered={covered}
            toggle={(id) =>
              setCovered((old) => {
                const next = new Set(old);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                return next;
              })
            }
          />
        </div>
      </div>
      {active && modal === "patient" && (
        <PatientForm
          call={call}
          close={() => setModal("")}
          onSave={(record) => {
            choosePatient(record);
            setModal("");
          }}
        />
      )}
      {active && modal && modal !== "patient" && (
        <Modal
          title={
            modal === "discard"
              ? "Descartar esta consulta?"
              : modal === "rerecord"
                ? "Gravar novamente?"
                : "Trocar a forma de registro?"
          }
          subtitle={
            modal === "discard"
              ? "O conteúdo local desta consulta será descartado."
              : "O áudio ou a transcrição atual será descartado."
          }
          close={() => setModal("")}
        >
          <div className="modal-actions">
            <Button onClick={() => setModal("")}>Voltar</Button>
            <Button
              className="danger-solid"
              onClick={() => {
                const action = modal;
                if (action === "discard") {
                  reset();
                  go("/consultas");
                  return;
                }
                setAudio(null);
                setBookmarks([]);
                setTranscript("");
                setError("");
                setModal("");
                if (action === "rerecord") void recorder.start();
                else setCapture(action);
              }}
            >
              Confirmar
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
