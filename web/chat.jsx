import {
  ArrowUp,
  BookOpen,
  ChevronDown,
  Clock3,
  MessageSquare,
  Plus,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, date, ErrorBox, time, useLoad } from "./shared";

export function Chat({ call, close, go, selection }) {
  const state = useLoad(() => call("/patients"), [call]);
  const [patient, setPatient] = useState(selection?.id || "");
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
    if (!clean || active.current) return;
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
          ...(patient ? { patientId: patient } : {}),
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
  const prompts = [
    "Quando a dor começou?",
    "Há registro de alguma alergia?",
    "Quais medicações foram relatadas?",
  ];
  return (
    <aside className="chat-drawer" aria-label="Chat do histórico">
      <div className="chat-header">
        <span className="stat-icon mint">
          <Sparkles size={18} />
        </span>
        <div>
          <strong>Assistente clínico</strong>
          <small>Busca no histórico</small>
        </div>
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
        <select
          aria-label="Escopo do chat"
          value={patient}
          onChange={(e) => reset(e.target.value)}
        >
          <option value="">Todo o espaço</option>
          {state.value?.map((item) => (
            <option value={item.id} key={item.id}>
              {item.name}
            </option>
          ))}
          {selection && !state.value && (
            <option value={selection.id}>{selection.name}</option>
          )}
        </select>
        <ChevronDown size={14} />
      </div>
      <div className="chat-body" ref={panel}>
        {!messages.length && (
          <div className="chat-welcome">
            <span>
              <MessageSquare size={24} />
            </span>
            <h2>O que você quer encontrar?</h2>
            <p>
              Pesquise cadastros, relatórios aprovados e falas das consultas. As
              respostas incluem as fontes.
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
                {!!item.sources.length && (
                  <div className="references">
                    {item.sources.map((source, n) => (
                      <button
                        key={n}
                        onClick={() => {
                          go(
                            source.visitId
                              ? "/consultas/" +
                                  source.visitId +
                                  (source.start == null
                                    ? ""
                                    : "?t=" + source.start)
                              : "/pacientes/" + source.patientId,
                          );
                          close();
                        }}
                      >
                        <span>
                          <strong>
                            {n + 1}. {source.patientName} · {source.kind}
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
        <ErrorBox error={error || state.error} />
      </div>
      <form
        className="chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit(input);
        }}
      >
        <textarea
          rows={2}
          placeholder="Pergunte sobre uma consulta…"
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
        <button
          type="submit"
          className="button primary"
          disabled={!input.trim() || busy}
          aria-label="Enviar pergunta"
        >
          <ArrowUp size={17} />
        </button>
      </form>
    </aside>
  );
}
