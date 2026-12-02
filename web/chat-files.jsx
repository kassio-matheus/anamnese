import {
  Download,
  FileImage,
  FileText,
  Headphones,
  Paperclip,
  X,
} from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "./shared";
import { CheckField } from "@/components/ui/checkbox";
import { deletionWarning } from "./delete-visit";

const icons = {
  pdf: FileText,
  image: FileImage,
  audio: Headphones,
  text: FileText,
  csv: FileText,
};
const addParam = (path, name, value) =>
  path + (path.includes("?") ? "&" : "?") + name + "=" + value;
export function ChatFiles({ files, base }) {
  if (!files?.length) return null;
  return (
    <div className="chat-files" aria-label="Arquivos da resposta">
      {files.map((file) => (
        <ChatFile key={file.path} file={file} base={base} />
      ))}
    </div>
  );
}
function ChatFile({ file, base }) {
  const [failed, setFailed] = useState(false);
  const Icon = icons[file.type] ?? FileText;
  const url = "/api" + base + file.path;
  const view = file.type === "pdf" ? addParam(url, "view", "inline") : url;
  return (
    <section className="chat-file">
      <div className="chat-file-heading">
        <span className="chat-file-icon">
          <Icon size={17} />
        </span>
        <span>
          <strong>{file.title}</strong>
          {file.description && <small>{file.description}</small>}
        </span>
      </div>
      {file.type === "image" && !failed && (
        <img
          src={view}
          loading="lazy"
          alt={file.title}
          onError={() => setFailed(true)}
        />
      )}
      {file.type === "audio" && !failed && (
        <audio
          controls
          preload="none"
          src={view}
          aria-label={file.title}
          onError={() => setFailed(true)}
        />
      )}
      {failed && (
        <p className="voice-error" role="status">
          Não foi possível carregar a prévia. Abra o arquivo para tentar
          novamente.
        </p>
      )}
      <div className="chat-file-links">
        {file.type !== "csv" && (
          <a href={view} target="_blank" rel="noopener noreferrer">
            Abrir
          </a>
        )}
        <a
          href={addParam(url, "download", "1")}
          download
          aria-label={"Baixar " + file.title}
        >
          <Download size={14} /> Baixar
        </a>
      </div>
    </section>
  );
}

export function ChatAction({ action, busy, onCancel, onConfirm }) {
  const [consent, setConsent] = useState(false);
  const approve = action.kind === "approval";
  return (
    <section className="chat-action">
      <strong>{action.title}</strong>
      <p>{action.detail}</p>
      {!!action.preview?.length && (
        <details className="chat-action-preview" open={approve}>
          <summary>
            {approve ? "Rascunho que será aprovado" : "Conferir conteúdo"}
          </summary>
          <div>
            {action.preview.map(({ label, text }, index) => (
              <div key={index}>
                <strong>{label}</strong>
                <p>{text}</p>
              </div>
            ))}
          </div>
        </details>
      )}
      {action.method === "DELETE" && <p>{deletionWarning}</p>}
      {action.consent && (
        <CheckField
          checked={consent}
          disabled={busy}
          onChange={(e) => setConsent(e.target.checked)}
        >
          Confirmo que o paciente autorizou o processamento da transcrição.
        </CheckField>
      )}
      <div className="row-actions">
        {action.target && (
          <a
            className="button"
            href={action.target}
            target="_blank"
            rel="noopener noreferrer"
          >
            Abrir consulta
          </a>
        )}
        <Button type="button" disabled={busy} onClick={onCancel}>
          Cancelar
        </Button>
        <Button
          type="button"
          disabled={busy || (action.consent && !consent)}
          className={action.method === "DELETE" ? "danger-solid" : "primary"}
          onClick={() => onConfirm(consent)}
        >
          {approve
            ? "Confirmar aprovação"
            : action.method === "DELETE"
              ? "Confirmar exclusão"
              : action.consent
                ? "Criar consulta"
                : "Confirmar alteração"}
        </Button>
      </div>
    </section>
  );
}

export const attachmentAccept =
  ".pdf,.png,.jpg,.jpeg,.webp,.docx,.pptx,.xlsx,.txt,.md,.csv,.json,.wav,.m4a,.mp3,.ogg,.webm,.flac,.mp4,.mpeg";
export function ChatFilePicker({ disabled, onPick }) {
  const input = useRef(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        className="sr-only"
        multiple
        tabIndex={-1}
        aria-label="Selecionar arquivos"
        accept={attachmentAccept}
        onChange={(event) => {
          onPick([...event.target.files]);
          event.target.value = "";
        }}
        disabled={disabled}
      />
      <Button
        type="button"
        icon={Paperclip}
        aria-label="Anexar arquivos"
        title="Anexar arquivos · até 3 de 5 MB cada"
        disabled={disabled}
        onClick={() => input.current.click()}
      />
    </>
  );
}
export function PendingFiles({ files, busy, onRemove }) {
  if (!files.length) return null;
  return (
    <div className="pending-chat-files" aria-label="Arquivos anexados">
      {files.map((file, index) => (
        <div key={file.name + file.size + file.lastModified}>
          <Paperclip size={13} aria-hidden="true" />
          <span title={file.name}>{file.name}</span>
          {onRemove && (
            <button
              type="button"
              className="icon-button"
              disabled={busy}
              aria-label={"Remover " + file.name}
              onClick={() => onRemove(index)}
            >
              <X size={14} />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
