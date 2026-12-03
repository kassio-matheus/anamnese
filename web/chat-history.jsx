import { useState } from "react";
import { MessageSquare, Pencil, Plus, Trash2 } from "lucide-react";
import { Button, date, ErrorBox, Loading, Modal, SearchBox } from "./shared";
import { Input } from "@/components/ui/input";
import { PageControls } from "./pagination";

export function ChatHistory({
  active,
  search,
  setSearch,
  page,
  select,
  start,
  busy,
  rename,
  remove,
}) {
  const [edit, setEdit] = useState(null);
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  async function apply(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      if (edit.kind === "rename") await rename(edit.item, value.trim());
      else await remove(edit.item);
      setEdit(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }
  function ask(kind, item) {
    setEdit({ kind, item });
    setValue(item.title);
    setError("");
  }
  return (
    <nav className="assistant-history" aria-label="Histórico de conversas">
      <div className="assistant-history-head">
        <h3>Conversas</h3>
        <Button type="button" icon={Plus} onClick={start} disabled={busy}>
          Nova
        </Button>
      </div>
      <SearchBox
        value={search}
        onChange={setSearch}
        placeholder="Buscar conversas"
      />
      <ErrorBox error={page.error} />
      <div className="assistant-history-list">
        {page.loading ? (
          <Loading />
        ) : (
          (page.value?.items ?? []).map((item) => (
            <div
              className={
                "assistant-thread " + (active === item.id ? "selected" : "")
              }
              key={item.id}
            >
              <button
                type="button"
                className="assistant-thread-title"
                disabled={busy}
                aria-current={active === item.id ? "true" : undefined}
                onClick={() => select(item.id)}
                title={item.title}
              >
                <MessageSquare size={15} aria-hidden="true" />
                <span>
                  <strong>{item.title}</strong>
                  <small>{item.patientName || date(item.updatedAt)}</small>
                </span>
              </button>
              <div className="assistant-thread-actions">
                <button
                  className="icon-button"
                  type="button"
                  aria-label={"Renomear " + item.title}
                  onClick={() => ask("rename", item)}
                  disabled={busy}
                >
                  <Pencil size={13} />
                </button>
                <button
                  className="icon-button"
                  type="button"
                  aria-label={"Excluir " + item.title}
                  onClick={() => ask("delete", item)}
                  disabled={busy}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          ))
        )}
        {!page.loading && !page.error && !page.value?.items.length && (
          <p>
            {search.trim()
              ? "Nenhuma conversa encontrada."
              : "As conversas aparecem aqui após o primeiro envio."}
          </p>
        )}
      </div>
      {(page.previous || page.next) && <PageControls state={page} />}
      {edit && (
        <Modal
          title={
            edit.kind === "rename" ? "Renomear conversa" : "Excluir conversa?"
          }
          subtitle={
            edit.kind === "delete"
              ? "O histórico desta conversa será excluído."
              : ""
          }
          close={() => {
            if (!saving) setEdit(null);
          }}
        >
          <form className="form-stack" onSubmit={apply}>
            <ErrorBox error={error} />
            {edit.kind === "rename" && (
              <label>
                Novo título
                <Input
                  autoFocus
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  maxLength={90}
                  required
                />
              </label>
            )}
            <div className="modal-actions">
              <Button
                type="button"
                disabled={saving}
                onClick={() => setEdit(null)}
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                disabled={saving || (edit.kind === "rename" && !value.trim())}
                variant={edit.kind === "rename" ? "primary" : undefined}
                className={edit.kind === "delete" ? "danger-solid" : ""}
              >
                {edit.kind === "rename"
                  ? "Salvar título"
                  : "Confirmar exclusão"}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </nav>
  );
}
