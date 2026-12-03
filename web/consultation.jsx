import { CheckField } from "@/components/ui/checkbox";
import { DeleteVisit } from "./delete-visit";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  AudioLines,
  Bookmark,
  Check,
  ChevronRight,
  Play,
  RotateCcw,
  Save,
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
  Modal,
  time,
  useLoad,
  VisitPdfActions,
} from "./shared";
import { PatientForm } from "./patients";
import { useWorkspaceRevision } from "./workspace-sync";

export function Consultation({ id, call, base, go, config, startAt }) {
  const [editing, setEditing] = useState(false);
  const [status, setStatus] = useState({
    error: "",
    pending: false,
    action: "",
  });
  const state = useLoad(() => call("/visits/" + id), [call, id], {
    resources: ["visits"],
    paused: editing || status.pending,
  });
  const patientRevision = useWorkspaceRevision(["patients"]);
  const [person, setPerson] = useState(null);
  const [note, setNote] = useState(null),
    [speakers, setSpeakers] = useState({});
  const [speakerOverrides, setSpeakerOverrides] = useState({});
  const [excludedSegments, setExcludedSegments] = useState([]);
  const [showFullTranscript, setShowFullTranscript] = useState(false);
  const [redraw, setRedraw] = useState(false);
  const [intake, setIntake] = useState([]);
  const [skipCustom, setSkipCustom] = useState([]);
  const [section, setSection] = useState(config.sections[0][0]);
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
  }, [record?.patientId, call, patientRevision]);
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
  function edit(setter, value) {
    setEditing(true);
    setter(value);
  }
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
            : action === "redraw"
              ? { revision: record.revision }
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
      setEditing(false);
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
    edit(setNote, { ...note, [section]: { ...entry, evidence: next } });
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
    excluded.size !== (record.excludedSegments?.length ?? 0) ||
    (record.excludedSegments ?? []).some((id) => !excluded.has(id));

  function excludeTurn(id) {
    edit(setExcludedSegments, (previous) => [...previous, id]);
    const detach = (entry) => ({
      ...entry,
      evidence: entry.evidence.filter((source) => source !== id),
    });
    setNote((previous) =>
      Object.fromEntries(
        Object.entries(previous).map(([key, entry]) => [key, detach(entry)]),
      ),
    );
    setIntake((previous) => previous.map(detach));
  }
  function changeSpeaker(part, value) {
    const next = { ...speakerOverrides };
    if (!value) delete next[part.id];
    else if (value.startsWith("voice:"))
      next[part.id] = { voice: value.slice(6) };
    else next[part.id] = { role: value.slice(5) };
    edit(setSpeakerOverrides, next);
  }

  const capture = Object.fromEntries(
    Object.entries(record.captured || {}).filter(
      ([key, value]) =>
        typeof value === "string" &&
        value &&
        (key !== "birthDate" || /^\d{4}-\d{2}-\d{2}$/.test(value)),
    ),
  );
  const audioReview = record.hasAudio && (
    <div className="audio-box">
      <audio
        className="player"
        preload="metadata"
        controls
        ref={audio}
        onLoadedMetadata={seekOnLoad}
        src={"/api" + base + "/visits/" + id + "/audio"}
      />
      {!!record.bookmarks?.length && (
        <div className="visit-bookmarks consult-linked-bookmarks">
          <strong>Trechos marcados</strong>
          <div className="evidence">
            {record.bookmarks.map((second) => (
              <button type="button" key={second} onClick={() => seek(second)}>
                <Bookmark size={13} /> {time(second)}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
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
                {record.transcript?.length > 0 && (
                  <Button
                    icon={RotateCcw}
                    disabled={status.pending}
                    onClick={() => setRedraw(true)}
                  >
                    Refazer com IA
                  </Button>
                )}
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
      <ErrorBox
        error={
          status.error ||
          state.error ||
          (canEdit && record.error
            ? "Rascunho anterior disponível. " + record.error
            : "")
        }
      />
      {redraw && (
        <Modal
          title="Refazer rascunho com IA?"
          subtitle="Um novo recorte e uma nova anamnese serão preparados a partir da transcrição completa. Uma conclusão bem-sucedida substitui o rascunho e os ajustes atuais."
          close={() => setRedraw(false)}
        >
          <div className="modal-actions">
            <Button type="button" onClick={() => setRedraw(false)}>
              Cancelar
            </Button>
            <Button
              type="button"
              variant="primary"
              onClick={() => {
                setRedraw(false);
                save("redraw");
              }}
            >
              Refazer rascunho
            </Button>
          </div>
        </Modal>
      )}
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
      {!note && audioReview && (
        <section className="panel consult-audio-pending">
          <div className="panel-heading">
            <h2>Áudio da consulta</h2>
          </div>
          {audioReview}
        </section>
      )}
      {note && record.status !== "queued" && record.status !== "processing" && (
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
                            edit(setIntake, (old) => [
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
                            edit(setNote, {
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
                          edit(
                            setSkipCustom,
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
              {audioReview}
              {!!record.transcript?.length && (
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
                          edit(setSpeakers, { ...speakers, [voice]: e.target.value })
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
                      {!omitted && part.clinicalText && !showFullTranscript && (
                        <small className="muted">Trecho clínico da fala</small>
                      )}
                      <p>
                        {showFullTranscript
                          ? part.text
                          : (part.clinicalText ?? part.text)}
                      </p>
                      {canEdit && !omitted && (
                        <button
                          type="button"
                          className="link evidence-action"
                          onClick={() => excludeTurn(part.id)}
                        >
                          Tirar do recorte
                        </button>
                      )}
                      {canEdit && omitted && (
                        <button
                          type="button"
                          className="link evidence-action"
                          onClick={() =>
                            edit(setExcludedSegments, (previous) =>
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
