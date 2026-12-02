import { useEffect, useState } from "react";
import {
  Activity,
  ArrowRight,
  Check,
  ChevronDown,
  Download,
  Eye,
  FileText,
  Search,
  X,
} from "lucide-react";

export const kinds = {
  clinic: "Clínica",
  office: "Consultório",
  hospital: "Hospital",
  independent: "Médico autônomo",
};
export const statuses = {
  draft: ["Em revisão", "amber"],
  approved: ["Aprovada", "green"],
  queued: ["Na fila", "blue"],
  processing: ["Processando", "blue"],
  failed: ["Falhou", "red"],
};

export async function request(path, { method = "GET", data, signal } = {}) {
  const isForm = data instanceof FormData;
  const response = await fetch("/api" + path, {
    method,
    signal,
    headers: data && !isForm ? { "Content-Type": "application/json" } : {},
    body: isForm ? data : data ? JSON.stringify(data) : undefined,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok)
    throw Object.assign(
      new Error(result?.error || "Não foi possível conectar ao serviço."),
      { status: response.status },
    );
  return result;
}

export function useLoad(loader, deps) {
  const [state, setState] = useState({ loading: true, value: null, error: "" });
  const [version, refresh] = useState(0);
  useEffect(() => {
    let active = true;
    setState((old) => ({ ...old, loading: true, error: "" }));
    loader()
      .then((value) => active && setState({ loading: false, value, error: "" }))
      .catch(
        (error) =>
          active &&
          setState({ loading: false, value: null, error: error.message }),
      );
    return () => {
      active = false;
    };
  }, [...deps, version]); // Routes pass their identity as dependencies.
  return {
    ...state,
    refresh: () => refresh((v) => v + 1),
    replace: (value) => setState({ value, loading: false, error: "" }),
  };
}

export const date = (
  value,
  options = { day: "2-digit", month: "short", year: "numeric" },
) =>
  value
    ? new Date(
        value.length === 10 ? value + "T12:00:00" : value,
      ).toLocaleDateString("pt-BR", options)
    : "—";
export const time = (seconds) => {
  const n = Math.floor(seconds || 0);
  return (
    String(Math.floor(n / 60)).padStart(2, "0") +
    ":" +
    String(n % 60).padStart(2, "0")
  );
};
export const initials = (name = "") =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
export const relativeDate = (value) =>
  date(value, { day: "2-digit", month: "short" });
export function Mark({ small = false }) {
  return (
    <span className={"mark" + (small ? " small" : "")}>
      <Activity size={small ? 18 : 20} strokeWidth={2.1} />
    </span>
  );
}
export function Avatar({ name, size = "" }) {
  const n = [...(name || "")].reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  return (
    <span className={`avatar tone-${n % 5} ${size}`}>
      {initials(name) || "G"}
    </span>
  );
}
export function Badge({ status }) {
  const [label, color] = statuses[status] || ["—", "neutral"];
  return (
    <span className={"badge " + color}>
      <i />
      {label}
    </span>
  );
}
export function Button({
  icon: Icon,
  variant = "",
  children,
  className = "",
  ...props
}) {
  return (
    <button className={`button ${variant} ${className}`} {...props}>
      {Icon && <Icon size={16} />}
      {children}
    </button>
  );
}
export function ErrorBox({ error }) {
  return error ? (
    <div className="notice error" role="alert">
      {error}
    </div>
  ) : null;
}
export function VisitPdfActions({ base, visit }) {
  const url = "/api" + base + "/visits/" + visit.id + "/pdf";
  return (
    <div className="row-actions pdf-actions">
      <a
        className="button"
        href={url + "?view=inline"}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={"Visualizar PDF de " + visit.title + " em nova aba"}
      >
        <Eye size={16} aria-hidden="true" />
        Visualizar PDF
      </a>
      <a className="button" href={url} aria-label={"Baixar PDF de " + visit.title}>
        <Download size={16} aria-hidden="true" />
        Baixar PDF
      </a>
    </div>
  );
}
export function Loading() {
  return (
    <div className="loading" role="status">
      <span className="spinner" /> Carregando…
    </div>
  );
}
export function Empty({ icon: Icon = FileText, title, text, children }) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <Icon size={21} />
      </span>
      <strong>{title}</strong>
      {text && <p>{text}</p>}
      {children}
    </div>
  );
}
export function Modal({ title, subtitle, close, children }) {
  useEffect(() => {
    const keydown = (event) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [close]);
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <section
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header>
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button className="icon-button" aria-label="Fechar" onClick={close}>
            <X size={18} />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}
export function TypeSelect({ value, onChange }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {Object.entries(kinds).map(([key, label]) => (
        <option key={key} value={key}>
          {label}
        </option>
      ))}
    </select>
  );
}
export function SearchBox({ value, onChange, placeholder = "Buscar…" }) {
  return (
    <label className="searchbox">
      <Search size={16} />
      <input
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
export function PillLink({ children, onClick }) {
  return (
    <button className="text-button" onClick={onClick}>
      {children}
      <ArrowRight size={14} />
    </button>
  );
}
export function SelectFilter({ value, onChange, children, label }) {
  return (
    <label className="select-filter">
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {children}
      </select>
      <ChevronDown size={13} />
    </label>
  );
}
export function Copy({ value }) {
  const [copied, set] = useState(false);
  return (
    <Button
      type="button"
      icon={copied ? Check : undefined}
      onClick={async () => {
        await navigator.clipboard.writeText(value);
        set(true);
      }}
    >
      {copied ? "Copiado" : "Copiar"}
    </Button>
  );
}
