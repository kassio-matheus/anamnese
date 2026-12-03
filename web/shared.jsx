import { Button as UIButton } from "@/components/ui/button";
import { Badge as UIBadge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { useEffect, useRef, useState } from "react";
import { useWorkspaceRevision } from "./workspace-sync";
import {
  ArrowRight,
  Check,
  ChevronDown,
  Download,
  Eye,
  FileText,
  Search,
} from "lucide-react";

export const kinds = {
  clinic: "Clínica",
  office: "Consultório",
  hospital: "Hospital",
  independent: "Médico autônomo",
  laboratory: "Laboratório",
  telehealth: "Teleatendimento",
  other: "Outro",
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

export function useLoad(loader, deps, { resources, paused } = {}) {
  const [state, setState] = useState({ loading: true, value: null, error: "" });
  const [version, refresh] = useState(0);
  const requestId = useRef(0);
  const revision = useWorkspaceRevision(resources);
  useEffect(() => {
    if (paused) {
      setState((old) => (old.loading ? { ...old, loading: false } : old));
      return;
    }
    const id = ++requestId.current;
    setState((old) => ({ ...old, loading: true, error: "" }));
    loader()
      .then((value) => {
        if (requestId.current === id)
          setState({ loading: false, value, error: "" });
      })
      .catch((error) => {
        if (requestId.current === id)
          setState((old) => ({
            loading: false,
            value: [401, 403, 404].includes(error.status) ? null : old.value,
            error: error.message,
          }));
      });
    return () => {
      if (requestId.current === id) requestId.current += 1;
    };
  }, [...deps, version, revision, paused]); // Routes pass their identity as dependencies.
  return {
    ...state,
    refresh: () => refresh((v) => v + 1),
    replace: (value) => {
      requestId.current += 1;
      setState({ value, loading: false, error: "" });
    },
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
    <UIBadge variant="secondary" className={"badge " + color}>
      <i />
      {label}
    </UIBadge>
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
    <UIButton
      variant={variant === "primary" ? "default" : "outline"}
      className={`button ${variant} ${className}`}
      {...props}
    >
      {Icon && <Icon size={16} />}
      {children}
    </UIButton>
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
      <a
        className="button"
        href={url}
        aria-label={"Baixar PDF de " + visit.title}
      >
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
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="clinical-modal">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription className={subtitle ? "" : "sr-only"}>
          {subtitle || title}
        </DialogDescription>
        {children}
      </DialogContent>
    </Dialog>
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
