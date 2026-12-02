import { useState } from "react";
import { Trash2 } from "lucide-react";
import { Button, ErrorBox, Modal } from "./shared";

export const deletionWarning =
  "O áudio, a transcrição, a anamnese e o PDF desta consulta serão excluídos permanentemente.";

export function DeleteVisit({ visit, call, onDeleted, compact = false }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function remove() {
    if (busy) return;
    setBusy(true);
    try {
      await call("/visits/" + visit.id, { method: "DELETE" });
      setOpen(false);
      onDeleted();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        className={compact ? "icon-button danger" : "button danger"}
        type="button"
        aria-label={"Excluir consulta " + visit.title}
        title="Excluir consulta"
        onClick={() => {
          setError("");
          setOpen(true);
        }}
      >
        <Trash2 size={16} />
        {!compact && "Excluir consulta"}
      </button>
      {open && (
        <Modal
          title="Excluir consulta?"
          subtitle={
            visit.title + " · " + (visit.patientName || "Consulta selecionada")
          }
          close={() => {
            if (!busy) setOpen(false);
          }}
        >
          <p>{deletionWarning}</p>
          <ErrorBox error={error} />
          <div className="modal-actions">
            <Button autoFocus disabled={busy} onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button className="danger-solid" disabled={busy} onClick={remove}>
              {busy ? "Excluindo…" : "Confirmar exclusão"}
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
