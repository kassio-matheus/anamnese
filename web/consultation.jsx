import { CheckField } from "@/components/ui/checkbox";
import { DeleteVisit } from "./delete-visit";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { PatientPicker } from "./pagination";
import {
  AudioLines,
  Check,
  ChevronRight,
  ClipboardList,
  FileAudio,
  FileText,
  Mic,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Save,
  Square,
  Upload,
  UserRound,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  Avatar,
  Badge,
  Button,
  date,
  Empty,
  ErrorBox,
  Loading,
  time,
  useLoad,
  VisitPdfActions,
} from "./shared";
import { PatientForm } from "./patients";

function browserMime() {
  return ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"].find(
    (type) => MediaRecorder.isTypeSupported(type),
  );
}
export function NewVisit({ call, go, selected }) {
  const selectedPatient = useLoad(
    () => (selected ? call("/patients/" + selected) : Promise.resolve(null)),
    [call, selected],
  );
  const settings = useLoad(() => call("/settings"), [call]);
  const [picked, setPicked] = useState(undefined);
  const person = picked === undefined ? selectedPatient.value?.patient : picked;
  const patient = person?.id;
  const [title, setTitle] = useState("Consulta de anamnese");
  const [mode, setMode] = useState("diarized");
  const [samples, setSamples] = useState({});
  const voiceSampleInputs = useRef({});
  const [capture, setCapture] = useState("record");
  const [consent, setConsent] = useState(false);
  const [recording, setRecording] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [audio, setAudio] = useState(null);
  const [preview, setPreview] = useState("");
  const [transcript, setTranscript] = useState("");
  const [modal, setModal] = useState(false);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const stream = useRef(null),
    recorder = useRef(null),
    running = useRef(true),
    starting = useRef(false);
  useEffect(() => {
    running.current = true;
    return () => {
      running.current = false;
      stream.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  useEffect(() => {
    if (recording !== "recording") return;
    const start = Date.now();
    const base = elapsed;
    const timer = setInterval(
      () => setElapsed(base + Math.floor((Date.now() - start) / 1000)),
      250,
    );
    return () => clearInterval(timer);
  }, [recording]);
  useEffect(() => {
    if (!audio) {
      setPreview("");
      return;
    }
    const url = URL.createObjectURL(audio);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [audio]);
  async function start() {
    if (!consent || starting.current) return;
    starting.current = true;
    setError("");
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder)
        throw new Error(
          "Este navegador não oferece gravação. Use o envio de arquivo.",
        );
      const input = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: { ideal: 1 },
          echoCancellation: { ideal: false },
          noiseSuppression: { ideal: false },
          autoGainControl: { ideal: true },
        },
      });
      if (!running.current) {
        input.getTracks().forEach((t) => t.stop());
        return;
      }
      stream.current = input;
      const mimeType = browserMime();
      const media = new MediaRecorder(input, {
        ...(mimeType ? { mimeType } : {}),
        audioBitsPerSecond: 48000,
      });
      recorder.current = media;
      const chunks = [];
      let size = 0;
      media.ondataavailable = ({ data }) => {
        if (!data.size) return;
        size += data.size;
        if (size <= 24 * 1024 * 1024) chunks.push(data);
        else if (media.state !== "inactive") media.stop();
      };
      media.onerror = () => {
        setError("O navegador interrompeu a gravação. Tente novamente.");
      };
      media.onstop = () => {
        input.getTracks().forEach((t) => t.stop());
        if (!running.current) return;
        setRecording("");
        const type = (media.mimeType || chunks[0]?.type || "audio/webm").split(
          ";",
        )[0];
        if (size > 24 * 1024 * 1024)
          setError("A gravação excedeu 24 MB. Faça uma gravação mais curta.");
        else if (!chunks.length) setError("Nenhum áudio foi capturado.");
        else
          setAudio(
            new File(
              chunks,
              "consulta." +
                (type.includes("mp4")
                  ? "m4a"
                  : type.includes("ogg")
                    ? "ogg"
                    : "webm"),
              { type },
            ),
          );
      };
      media.start(1000);
      setAudio(null);
      setElapsed(0);
      setRecording("recording");
    } catch (err) {
      stream.current?.getTracks().forEach((t) => t.stop());
      setError(
        err.name === "NotAllowedError"
          ? "Permita o acesso ao microfone para gravar."
          : err.message,
      );
    } finally {
      starting.current = false;
    }
  }
  function control(action) {
    const media = recorder.current;
    if (!media || media.state === "inactive") return;
    if (action === "pause") {
      media.pause();
      setRecording("paused");
    } else if (action === "resume") {
      media.resume();
      setRecording("recording");
    } else {
      media.stop();
      setRecording("ending");
    }
  }
  async function submit(e) {
    e.preventDefault();
    if (!patient || !consent || recording) return;
    setSending(true);
    setError("");
    try {
      const data = new FormData();
      Object.entries({
        patientId: patient,
        title,
        mode: capture === "manual" ? "manual" : mode,
        consent: "yes",
        duration: capture === "record" ? elapsed : 0,
      }).forEach(([name, value]) => data.set(name, String(value)));
      if (capture === "manual") data.set("transcript", transcript);
      else if (audio) {
        data.set("audio", audio);
        if (mode === "diarized")
          for (const [field, file] of Object.entries(samples)) {
            if (file) data.set(field, file);
          }
      }
      const result = await call("/visits", { method: "POST", data });
      go("/consultas/" + result.id);
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }
  return (
    <div className="page narrow">
      <div className="breadcrumb">
        <button onClick={() => go("/consultas")}>Consultas</button>
        <ChevronRight size={13} />
        Nova consulta
      </div>
      <div className="page-heading">
        <div>
          <h1>Nova consulta</h1>
          <p>Grave ou envie a conversa para preparar a anamnese.</p>
        </div>
      </div>
      <ErrorBox error={error || selectedPatient.error || settings.error} />
      {settings.value && !settings.value.aiConnected && (
        <div className="notice">
          <span>
            Configure uma chave OpenAI para processar áudio ou transcrição.
          </span>
          <Button type="button" onClick={() => go("/configuracoes")}>
            Configurar
          </Button>
        </div>
      )}
      <form className="panel form-panel form-stack" onSubmit={submit}>
        <div className="form-grid">
          <label>
            Paciente
            <PatientPicker
              call={call}
              value={person}
              onChange={setPicked}
              placeholder="Paciente"
            />
          </label>
          <label>
            Título da consulta
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={160}
              required
            />
          </label>
        </div>
        <div>
          <Button type="button" icon={Plus} onClick={() => setModal(true)}>
            Cadastrar paciente
          </Button>
        </div>
        <CheckField
          checked={consent}
          disabled={Boolean(recording)}
          onChange={(e) => setConsent(e.target.checked)}
        >
          Confirmo que o paciente autorizou a gravação e o processamento da
          conversa.
        </CheckField>
        <div className="tabs capture-tabs">
          {[
            ["record", "Gravar", Mic],
            ["upload", "Enviar áudio", Upload],
            ["manual", "Colar transcrição", FileText],
          ].map(([id, label, Icon]) => (
            <button
              type="button"
              key={id}
              disabled={Boolean(recording)}
              className={capture === id ? "selected" : ""}
              onClick={() => {
                setCapture(id);
                setAudio(null);
                setElapsed(0);
              }}
            >
              <Icon size={16} />
              {label}
            </button>
          ))}
        </div>
        {capture === "record" && (
          <div
            className={"recorder " + (recording === "recording" ? "live" : "")}
          >
            <div className="recorder-icon">
              <AudioLines size={28} />
            </div>
            <strong>{time(elapsed)}</strong>
            <p>
              {recording === "recording"
                ? "Gravação em andamento"
                : recording === "paused"
                  ? "Gravação pausada"
                  : audio
                    ? "Gravação pronta para envio"
                    : "Microfone pronto para iniciar"}
            </p>
            <div className="row-actions">
              {!recording && (
                <Button
                  type="button"
                  icon={Mic}
                  disabled={!consent}
                  onClick={start}
                >
                  {audio ? "Gravar novamente" : "Iniciar gravação"}
                </Button>
              )}
              {recording === "recording" && (
                <Button
                  type="button"
                  icon={Pause}
                  onClick={() => control("pause")}
                >
                  Pausar
                </Button>
              )}
              {recording === "paused" && (
                <Button
                  type="button"
                  icon={Play}
                  onClick={() => control("resume")}
                >
                  Retomar
                </Button>
              )}
              {recording && (
                <Button
                  type="button"
                  icon={Square}
                  onClick={() => control("stop")}
                >
                  Encerrar
                </Button>
              )}
            </div>
          </div>
        )}
        {capture === "upload" && (
          <label className="dropzone">
            <FileAudio size={23} />
            <strong>{audio?.name || "Selecione um arquivo de áudio"}</strong>
            <small>WebM, M4A, MP3, WAV, OGG e FLAC · até 24 MB</small>
            <Input
              type="file"
              accept="audio/*,.webm,.m4a,.flac,.ogg"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file?.size > 24 * 1024 * 1024) {
                  setAudio(null);
                  setError("O arquivo excede 24 MB.");
                } else {
                  setError("");
                  setAudio(file || null);
                }
              }}
            />
          </label>
        )}
        {capture === "manual" && (
          <label>
            Transcrição
            <Textarea
              rows={9}
              required
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              maxLength={120000}
              placeholder="Cole as falas da consulta…"
            />
          </label>
        )}
        {preview && <audio controls src={preview} className="player" />}
        {capture !== "manual" && (
          <label>
            Modo de transcrição
            <select value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="diarized">
                Com identificação de vozes e marcas de tempo
              </option>
              <option value="economy">Econômico · transcrição simples</option>
            </select>
          </label>
        )}
        {capture !== "manual" && mode === "diarized" && (
          <details className="detail-group">
            <summary>Amostras de voz opcionais</summary>
            <p className="muted">
              Com autorização dos participantes, envie um trecho de 2 a 10
              segundos por voz, gravado sem sobreposição. Cada arquivo pode ter
              até 2 MB.
            </p>
            <div className="form-grid">
              {[
                ["clinicianVoice", "Amostra do profissional"],
                ["patientVoice", "Amostra do paciente"],
              ].map(([name, label]) => (
                <div className="voice-sample" key={name}>
                  <label>
                    {label}
                    <Input
                      ref={(element) => {
                        voiceSampleInputs.current[name] = element;
                      }}
                      type="file"
                      accept="audio/*,.m4a,.webm,.wav"
                      disabled={!consent || Boolean(recording)}
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file?.size > 2 * 1024 * 1024) {
                          event.target.value = "";
                          setSamples((previous) => ({
                            ...previous,
                            [name]: null,
                          }));
                          setError("Cada amostra de voz deve ter até 2 MB.");
                        } else {
                          setSamples((previous) => ({
                            ...previous,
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
                      <button
                        className="link"
                        type="button"
                        onClick={() => {
                          voiceSampleInputs.current[name].value = "";
                          setSamples((previous) => ({
                            ...previous,
                            [name]: null,
                          }));
                        }}
                      >
                        Remover amostra
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </details>
        )}
        <div className="modal-actions">
          <Button type="button" onClick={() => go("/consultas")}>
            Cancelar
          </Button>
          <Button
            icon={ClipboardList}
            variant="primary"
            disabled={
              sending ||
              !consent ||
              !patient ||
              Boolean(recording) ||
              !settings.value?.aiConnected ||
              (capture === "manual" ? !transcript.trim() : !audio)
            }
          >
            {sending ? "Enviando…" : "Gerar rascunho"}
          </Button>
        </div>
      </form>
      {modal && (
        <PatientForm
          call={call}
          close={() => setModal(false)}
          onSave={(record) => {
            setPicked(record);
            setModal(false);
          }}
        />
      )}
    </div>
  );
}

export function Consultation({ id, call, base, go, config, startAt }) {
  const state = useLoad(() => call("/visits/" + id), [call, id]);
  const [person, setPerson] = useState(null);
  const [note, setNote] = useState(null),
    [speakers, setSpeakers] = useState({});
  const [speakerOverrides, setSpeakerOverrides] = useState({});
  const [excludedSegments, setExcludedSegments] = useState([]);
  const [showFullTranscript, setShowFullTranscript] = useState(false);
  const [intake, setIntake] = useState([]);
  const [skipCustom, setSkipCustom] = useState([]);
  const [section, setSection] = useState(config.sections[0][0]);
  const [status, setStatus] = useState({
    error: "",
    pending: false,
    action: "",
  });
  const [attached, setAttached] = useState(null);
  const [showCapture, setShowCapture] = useState(false);
  const audio = useRef(null);
  const record = state.value;
  const sourceInput = useRef(startAt);
  useEffect(() => {
    if (!record?.patientId) return;
    let active = true;
    call("/patients/" + record.patientId)
      .then((result) => active && setPerson(result.patient))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [record?.patientId, call]);
  useEffect(() => {
    if (record) {
      setNote(record.note);
      setIntake(record.intake ?? []);
      setSkipCustom(record.captured?.skippedCustom ?? []);
      setSpeakers(record.speakers);
      setSpeakerOverrides(record.speakerOverrides ?? {});
      setExcludedSegments(record.excludedSegments ?? []);
    }
  }, [record]);
  useEffect(() => {
    if (!["queued", "processing"].includes(record?.status)) return;
    const poll = setInterval(state.refresh, 2500);
    return () => clearInterval(poll);
  }, [record?.status, id]);
  function seek(value) {
    if (!audio.current || value == null) return;
    audio.current.currentTime = value;
    audio.current.play().catch(() => {});
  }
  function seekOnLoad() {
    if (sourceInput.current != null) {
      audio.current.currentTime = sourceInput.current;
      sourceInput.current = null;
    }
  }
  async function save(action, withoutVoiceSamples = false) {
    setStatus({ error: "", pending: true, action });
    try {
      const path = "/visits/" + id + "/" + action;
      const result = await call(path, {
        method: ["review", "speakers"].includes(action) ? "PATCH" : "POST",
        data:
          action === "retry"
            ? { withoutVoiceSamples }
            : {
                speakers,
                speakerOverrides,
                revision: record.revision,
                ...(action === "speakers"
                  ? {}
                  : { note, intake, skipCustom, excludedSegments }),
              },
      });
      state.replace(result);
      setStatus({ error: "", pending: false, action });
    } catch (error) {
      setStatus({ error: error.message, pending: false, action: "" });
    }
  }
  function toggleEvidence(id) {
    const entry = note[section];
    const next = entry.evidence.includes(id)
      ? entry.evidence.filter((existing) => existing !== id)
      : [...entry.evidence, id];
    setNote({ ...note, [section]: { ...entry, evidence: next } });
  }
  if (!record)
    return (
      <div className="page">
        {state.loading ? <Loading /> : <ErrorBox error={state.error} />}
      </div>
    );
  const approved = record.status === "approved";
  const canEdit = record.status === "draft";
  const voices = [
    ...new Set((record.transcript ?? []).map((part) => part.speaker)),
  ];
  const voiceName = (voice) => "Voz " + (voices.indexOf(voice) + 1);
  const voiceDescription = (voice) =>
    voiceName(voice) + (speakers[voice] ? " · " + speakers[voice] : "");
  const canEditVoices = canEdit || approved;
  const voicesChanged =
    JSON.stringify(record.speakers) !== JSON.stringify(speakers) ||
    JSON.stringify(record.speakerOverrides ?? {}) !==
      JSON.stringify(speakerOverrides);
  const excluded = new Set(excludedSegments);
  const scopeChanged =
    excludedSegments.length !== (record.excludedSegments?.length ?? 0);
  function changeSpeaker(part, value) {
    const next = { ...speakerOverrides };
    if (!value) delete next[part.id];
    else if (value.startsWith("voice:"))
      next[part.id] = { voice: value.slice(6) };
    else next[part.id] = { role: value.slice(5) };
    setSpeakerOverrides(next);
  }

  const capture = Object.fromEntries(
    Object.entries(record.captured || {}).filter(
      ([key, value]) =>
        typeof value === "string" &&
        value &&
        (key !== "birthDate" || /^\d{4}-\d{2}-\d{2}$/.test(value)),
    ),
  );
  return (
    <div className="page">
      <div className="breadcrumb">
        <button onClick={() => go("/consultas")}>Consultas</button>
        <ChevronRight size={13} />
        {record.title}
      </div>
      <div className="page-heading">
        <div>
          <div className="inline-title">
            <h1>{record.title}</h1>
            <Badge status={record.status} />
          </div>
          <p>
            {person ? (
              <button
                className="link"
                onClick={() => go("/pacientes/" + person.id)}
              >
                {person.name}
              </button>
            ) : (
              "Paciente"
            )}{" "}
            · {date(record.createdAt)}
            {record.mode === "demo" ? " · Caso fictício" : ""}
          </p>
        </div>
        <div className="row-actions">
          <DeleteVisit
            visit={record}
            call={call}
            onDeleted={() => go("/consultas")}
          />
          {approved ? (
            <VisitPdfActions base={base} visit={record} />
          ) : (
            canEdit && (
              <div className="row-actions">
                <Button
                  icon={Save}
                  disabled={status.pending}
                  onClick={() => save("review")}
                >
                  Salvar rascunho
                </Button>
                <Button
                  icon={Check}
                  variant="primary"
                  disabled={status.pending || !note}
                  onClick={() => save("approve")}
                >
                  Aprovar anamnese
                </Button>
              </div>
            )
          )}
        </div>
      </div>
      <ErrorBox error={status.error || state.error} />
      {status.action === "review" && !status.pending && (
        <div className="notice success">Rascunho salvo.</div>
      )}
      {["queued", "processing"].includes(record.status) && (
        <section className="panel">
          <Empty
            icon={AudioLines}
            title={
              record.status === "queued"
                ? "Consulta na fila"
                : "Preparando a anamnese"
            }
            text="Você pode sair desta página. O resultado aparecerá no histórico."
          >
            <Loading />
          </Empty>
        </section>
      )}
      {record.status === "failed" && (
        <section className="panel">
          <Empty title="Falha ao preparar a consulta" text={record.error}>
            <Button
              icon={RotateCcw}
              onClick={() => save("retry")}
              disabled={status.pending}
            >
              Tentar novamente
            </Button>
            {record.error?.includes("amostras de voz") && (
              <Button
                disabled={status.pending}
                onClick={() => save("retry", true)}
              >
                Tentar sem amostras
              </Button>
            )}
          </Empty>
        </section>
      )}
      {note && (
        <div className="review-grid">
          <div className="panel report">
            <div className="panel-heading">
              <div>
                <h2>
                  {approved ? "Anamnese aprovada" : "Rascunho da anamnese"}
                </h2>
                <p>
                  {approved
                    ? "Revisado por " +
                      record.reviewer +
                      " em " +
                      date(record.approvedAt)
                    : "Confira cada seção e ajuste as informações antes de aprovar."}
                </p>
              </div>
            </div>
            <Tabs defaultValue="intake" className="review-tabs">
              <TabsList>
                <TabsTrigger value="intake">Questionário</TabsTrigger>
                <TabsTrigger value="note">Resumo clínico</TabsTrigger>
              </TabsList>
              <TabsContent value="intake" className="report-fields">
                {config.intakeQuestions.map(([id, group, prompt]) => {
                  const entry = intake.find((item) => item.id === id);
                  return (
                    <div key={id} className="report-field questionnaire">
                      <span className="question-group">{group}</span>
                      <label htmlFor={"intake-" + id}>{prompt}</label>
                      {canEdit ? (
                        <Textarea
                          id={"intake-" + id}
                          rows={2}
                          maxLength={2000}
                          value={entry?.text ?? ""}
                          placeholder="Não informado na consulta"
                          onChange={(e) => {
                            const text = e.target.value;
                            setIntake((old) => [
                              ...old.filter((item) => item.id !== id),
                              { id, text, evidence: entry?.evidence ?? [] },
                            ]);
                          }}
                        />
                      ) : (
                        <p>{entry?.text || "Não informado na consulta"}</p>
                      )}
                      <div className="evidence">
                        {entry?.evidence.map((ref) => {
                          const part = record.transcript.find(
                            (item) => item.id === ref,
                          );
                          return (
                            part && (
                              <button
                                key={ref}
                                onClick={() => {
                                  setAttached(ref);
                                  seek(part.start);
                                }}
                              >
                                <Play size={11} />
                                {part.start == null
                                  ? "Trecho " + (ref + 1)
                                  : time(part.start)}
                              </button>
                            )
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </TabsContent>
              <TabsContent value="note">
                <div className="report-fields">
                  {config.sections.map(([key, label]) => (
                    <div
                      className={
                        "report-field " +
                        (section === key && canEdit ? "focused" : "")
                      }
                      key={key}
                    >
                      <div>
                        <label htmlFor={"note-" + key}>{label}</label>
                        {canEdit && (
                          <button
                            className="link"
                            onClick={() => setSection(key)}
                          >
                            {section === key
                              ? "Seção selecionada"
                              : "Selecionar seção"}
                          </button>
                        )}
                      </div>
                      {canEdit ? (
                        <Textarea
                          id={"note-" + key}
                          rows={2}
                          placeholder="Não informado"
                          value={note[key].text}
                          onFocus={() => setSection(key)}
                          maxLength={10000}
                          onChange={(e) =>
                            setNote({
                              ...note,
                              [key]: { ...note[key], text: e.target.value },
                            })
                          }
                        />
                      ) : (
                        <p>{note[key].text || "Não informado"}</p>
                      )}
                      <div className="evidence">
                        {note[key].evidence.map((id) => {
                          const part = record.transcript.find(
                            (item) => item.id === id,
                          );
                          if (!part) return null;
                          return (
                            <button
                              key={id}
                              onClick={() => {
                                setAttached(id);
                                seek(part.start);
                              }}
                            >
                              <Play size={11} />
                              {part.start == null
                                ? "Trecho " + (id + 1)
                                : time(part.start)}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </TabsContent>
            </Tabs>
          </div>
          <div className="review-side">
            {Object.keys(capture).length > 0 && person && canEdit && (
              <div className="panel mini-panel capture-panel">
                <UserRound size={18} />
                <div>
                  <strong>Dados identificados</strong>
                  <p>Confira os dados antes de atualizar o cadastro.</p>
                  <Button onClick={() => setShowCapture(true)}>
                    Revisar dados
                  </Button>
                </div>
              </div>
            )}
            {!!record.captured?.custom?.length && (
              <div className="panel form-panel">
                <h3>Campos identificados na conversa</h3>
                <p className="muted">
                  Na aprovação, valores encontrados preenchem os campos em
                  branco.
                </p>
                {record.captured.custom.map((entry) => (
                  <div key={entry.id} className="report-field">
                    <strong>
                      {person?.fields?.find((field) => field.id === entry.id)
                        ?.label || "Campo personalizado"}
                    </strong>
                    <p>{entry.text}</p>
                    {canEdit && (
                      <CheckField
                        checked={!skipCustom.includes(entry.id)}
                        onChange={(e) =>
                          setSkipCustom(
                            e.target.checked
                              ? skipCustom.filter((id) => id !== entry.id)
                              : [...skipCustom, entry.id],
                          )
                        }
                      >
                        Preencher no cadastro
                      </CheckField>
                    )}
                    <div className="evidence">
                      {entry.evidence.map((ref) => {
                        const part = record.transcript.find(
                          (item) => item.id === ref,
                        );
                        return (
                          part && (
                            <button
                              key={ref}
                              onClick={() => {
                                setAttached(ref);
                                seek(part.start);
                              }}
                            >
                              <Play size={11} />
                              {part.start == null
                                ? "Trecho " + (ref + 1)
                                : time(part.start)}
                            </button>
                          )
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="panel">
              <div className="panel-heading">
                <div>
                  <h2>Transcrição</h2>
                  <p>Confira as falas da anamnese e ajuste quem falou.</p>
                </div>
                <AudioLines size={20} />
              </div>
              {record.hasAudio && (
                <div className="audio-box">
                  <audio
                    className="player"
                    preload="metadata"
                    controls
                    ref={audio}
                    onLoadedMetadata={seekOnLoad}
                    src={"/api" + base + "/visits/" + id + "/audio"}
                  />
                </div>
              )}
              {(record.excludedSegments?.length > 0 || showFullTranscript) && (
                <div className="transcript-scope">
                  <div
                    className="tabs"
                    aria-label="Visualização da transcrição"
                  >
                    <button
                      type="button"
                      className={!showFullTranscript ? "selected" : ""}
                      aria-pressed={!showFullTranscript}
                      onClick={() => setShowFullTranscript(false)}
                    >
                      Recorte clínico
                    </button>
                    <button
                      type="button"
                      className={showFullTranscript ? "selected" : ""}
                      aria-pressed={showFullTranscript}
                      onClick={() => setShowFullTranscript(true)}
                    >
                      Transcrição completa
                    </button>
                  </div>
                  {!!excluded.size && (
                    <small>
                      {excluded.size}{" "}
                      {excluded.size === 1 ? "fala fora" : "falas fora"} do
                      recorte
                    </small>
                  )}
                </div>
              )}
              <details className="voice-defaults">
                <summary>Papéis das vozes detectadas</summary>
                <p>
                  Atribua um papel à voz inteira. Para corrigir apenas uma fala,
                  use o seletor naquele trecho.
                </p>
                <div className="speaker-list">
                  {voices.map((voice) => (
                    <label key={voice}>
                      <Avatar name={voice} />
                      <span>{voiceName(voice)}</span>
                      <select
                        value={speakers[voice] ?? "Não identificado"}
                        disabled={!canEditVoices || status.pending}
                        onChange={(e) =>
                          setSpeakers({ ...speakers, [voice]: e.target.value })
                        }
                      >
                        {config.roles.map((role) => (
                          <option key={role}>{role}</option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              </details>
              {(voicesChanged ||
                scopeChanged ||
                status.action === "speakers") && (
                <div className="voice-save">
                  {voicesChanged || scopeChanged ? (
                    <Button
                      variant="primary"
                      icon={Save}
                      disabled={status.pending}
                      onClick={() => save(approved ? "speakers" : "review")}
                    >
                      {status.pending ? "Salvando…" : "Salvar correções"}
                    </Button>
                  ) : (
                    !status.pending && (
                      <span role="status">Vozes atualizadas.</span>
                    )
                  )}
                </div>
              )}
              <div className="transcript">
                {!showFullTranscript &&
                  excluded.size === record.transcript.length && (
                    <p>
                      Nenhuma fala ficou no recorte clínico. Confira a
                      transcrição completa.
                    </p>
                  )}
                {record.transcript.map((part, index) => {
                  const omitted = excluded.has(part.id);
                  if (omitted && !showFullTranscript) return null;
                  const assignment = speakerOverrides[part.id];
                  const current = assignment?.voice
                    ? "voice:" + assignment.voice
                    : assignment?.role
                      ? "role:" + assignment.role
                      : "";
                  return (
                    <article
                      key={part.id}
                      className={attached === part.id ? "highlighted" : ""}
                    >
                      <div>
                        {canEditVoices ? (
                          <select
                            className="utterance-speaker"
                            aria-label={"Voz da fala " + (index + 1)}
                            value={current}
                            disabled={status.pending}
                            onChange={(e) =>
                              changeSpeaker(part, e.target.value)
                            }
                          >
                            <option value="">
                              {voiceDescription(part.speaker)} (detectada)
                            </option>
                            <optgroup label="Atribuir a outra voz">
                              {voices
                                .filter((v) => v !== part.speaker)
                                .map((v) => (
                                  <option key={v} value={"voice:" + v}>
                                    {voiceDescription(v)}
                                  </option>
                                ))}
                            </optgroup>
                            <optgroup label="Definir papel só nesta fala">
                              {config.roles.map((role) => (
                                <option key={role} value={"role:" + role}>
                                  {role}
                                </option>
                              ))}
                            </optgroup>
                          </select>
                        ) : (
                          <strong>{voiceDescription(part.speaker)}</strong>
                        )}
                        {current && (
                          <small className="voice-edited">
                            Atribuição da fala
                          </small>
                        )}
                        {record.hasAudio && part.start != null && (
                          <button
                            className="timecode"
                            onClick={() => {
                              setAttached(part.id);
                              seek(part.start);
                            }}
                          >
                            <Play size={11} />
                            {time(part.start)}
                          </button>
                        )}
                      </div>
                      {omitted && (
                        <small className="muted">Fora do recorte clínico</small>
                      )}
                      <p>{part.text}</p>
                      {canEdit && omitted && (
                        <button
                          type="button"
                          className="link evidence-action"
                          onClick={() =>
                            setExcludedSegments((previous) =>
                              previous.filter((id) => id !== part.id),
                            )
                          }
                        >
                          Restaurar no recorte
                        </button>
                      )}
                      {canEdit && !omitted && (
                        <button
                          onClick={() => toggleEvidence(part.id)}
                          className="link evidence-action"
                        >
                          {note[section].evidence.includes(part.id)
                            ? "Remover vínculo"
                            : "Vincular à seção"}
                        </button>
                      )}
                    </article>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
      {showCapture && (
        <PatientForm
          initial={person}
          capture={capture}
          call={call}
          close={() => setShowCapture(false)}
          onSave={(record) => {
            setPerson(record);
            setShowCapture(false);
          }}
        />
      )}
    </div>
  );
}
