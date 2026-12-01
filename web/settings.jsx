import {
  Building2,
  ExternalLink,
  KeyRound,
  ShieldCheck,
  UserPlus,
  Users,
} from "lucide-react";
import { useState } from "react";
import {
  Avatar,
  Button,
  Copy,
  ErrorBox,
  Loading,
  Modal,
  TypeSelect,
  useLoad,
} from "./shared";

export function SpaceModal({ call, close, onSave }) {
  const [tab, setTab] = useState("new");
  const [name, setName] = useState("");
  const [kind, setKind] = useState("clinic");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await call(tab === "new" ? "/orgs" : "/org-invitations", {
        method: "POST",
        data: tab === "new" ? { name, kind } : { code },
      });
      onSave(result.id);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="Espaços clínicos" close={close}>
      <div className="tabs">
        <button
          className={tab === "new" ? "selected" : ""}
          onClick={() => setTab("new")}
        >
          Novo espaço
        </button>
        <button
          className={tab === "join" ? "selected" : ""}
          onClick={() => setTab("join")}
        >
          Usar convite
        </button>
      </div>
      <form className="form-stack" onSubmit={submit}>
        <ErrorBox error={error} />
        {tab === "new" ? (
          <>
            <label>
              Nome do espaço
              <input
                required
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex.: Consultório Aurora"
                maxLength={160}
              />
            </label>
            <label>
              Tipo de organização
              <TypeSelect value={kind} onChange={setKind} />
            </label>
          </>
        ) : (
          <label>
            Código de convite
            <input
              required
              autoFocus
              value={code}
              onChange={(e) => setCode(e.target.value)}
              maxLength={128}
            />
          </label>
        )}
        <div className="modal-actions">
          <Button type="button" onClick={close}>
            Cancelar
          </Button>
          <Button variant="primary" disabled={busy}>
            {busy ? "Salvando…" : tab === "new" ? "Criar espaço" : "Participar"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function Settings({ call, config, reloadMe }) {
  const state = useLoad(() => call("/settings"), [call]);
  if (!state.value)
    return (
      <div className="page">
        {state.loading ? <Loading /> : <ErrorBox error={state.error} />}
      </div>
    );
  return (
    <SettingsForm
      call={call}
      config={config}
      reloadMe={reloadMe}
      data={state.value}
      refresh={state.refresh}
    />
  );
}

function SettingsForm({ call, config, data, refresh, reloadMe }) {
  const [name, setName] = useState(data.name);
  const [kind, setKind] = useState(data.kind);
  const [key, setKey] = useState("");
  const [model, setModel] = useState(data.aiModel);
  const [invite, setInvite] = useState("");
  const [status, setStatus] = useState({ key: "", message: "", error: "" });
  const canEdit = data.role === "owner";
  async function action(key, handler, message) {
    setStatus({ key, message: "", error: "" });
    try {
      await handler();
      setStatus({ key: "", message, error: "" });
    } catch (error) {
      setStatus({ key: "", message: "", error: error.message });
    }
  }
  return (
    <div className="page narrow">
      <div className="page-heading">
        <div>
          <h1>Configurações</h1>
          <p>Administre o espaço, a equipe e as integrações.</p>
        </div>
      </div>
      <ErrorBox error={status.error} />
      {status.message && <div className="notice success">{status.message}</div>}
      <div className="panel settings-panel">
        <div className="panel-heading">
          <span className="stat-icon mint">
            <Building2 size={18} />
          </span>
          <div>
            <h2>Organização</h2>
            <p>Identificação do espaço atual.</p>
          </div>
        </div>
        <form
          className="form-stack form-panel"
          onSubmit={(e) => {
            e.preventDefault();
            action(
              "org",
              async () => {
                await call("/settings", {
                  method: "PATCH",
                  data: { name, kind },
                });
                await reloadMe();
                refresh();
              },
              "Organização atualizada.",
            );
          }}
        >
          <fieldset disabled={!canEdit}>
            <div className="form-grid">
              <label>
                Nome
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={160}
                />
              </label>
              <label>
                Tipo
                <TypeSelect value={kind} onChange={setKind} />
              </label>
            </div>
          </fieldset>
          {canEdit && (
            <div>
              <Button variant="primary" disabled={Boolean(status.key)}>
                Salvar organização
              </Button>
            </div>
          )}
        </form>
      </div>
      <div className="panel settings-panel">
        <div className="panel-heading">
          <span className="stat-icon lilac">
            <KeyRound size={18} />
          </span>
          <div>
            <h2>OpenAI</h2>
            <p>
              {data.aiConnected
                ? "Chave conectada neste espaço."
                : "Conecte uma chave para ativar transcrição, rascunhos e chat com IA."}
            </p>
          </div>
        </div>
        <form
          className="form-stack form-panel"
          onSubmit={(e) => {
            e.preventDefault();
            action(
              "ai",
              async () => {
                await call("/settings/ai", {
                  method: "PUT",
                  data: { ...(key.trim() ? { key: key.trim() } : {}), model },
                });
                setKey("");
                refresh();
              },
              "Configuração da OpenAI salva.",
            );
          }}
        >
          <fieldset disabled={!canEdit}>
            <div className="form-grid">
              <label>
                Chave de API
                <input
                  type="password"
                  autoComplete="off"
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                  placeholder={data.customKey ? "••••••••••••••••" : "sk-…"}
                  maxLength={500}
                />
              </label>
              <label>
                Modelo de texto
                <select
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                >
                  {config.models.map((id) => (
                    <option key={id}>{id}</option>
                  ))}
                </select>
              </label>
            </div>
          </fieldset>
          {canEdit && (
            <div className="row-actions">
              <Button variant="primary" disabled={Boolean(status.key)}>
                {status.key === "ai" ? "Validando…" : "Salvar configuração"}
              </Button>
              {data.customKey && (
                <Button
                  type="button"
                  disabled={Boolean(status.key)}
                  onClick={() =>
                    action(
                      "remove",
                      async () => {
                        await call("/settings/ai", {
                          method: "PUT",
                          data: { model, remove: true },
                        });
                        setKey("");
                        refresh();
                      },
                      "Chave do espaço removida.",
                    )
                  }
                >
                  Remover chave
                </Button>
              )}
            </div>
          )}
        </form>
      </div>
      <div className="panel settings-panel">
        <div className="panel-heading">
          <span className="stat-icon blue">
            <Users size={18} />
          </span>
          <div>
            <h2>Equipe</h2>
            <p>Membros com acesso a este espaço.</p>
          </div>
        </div>
        <div className="form-panel form-stack">
          {data.members.map((member) => (
            <div className="member" key={member.email}>
              <Avatar name={member.name} />
              <div>
                <strong>{member.name}</strong>
                <small>{member.email}</small>
              </div>
              <span>
                {member.role === "owner" ? "Administrador" : "Profissional"}
              </span>
            </div>
          ))}
          {canEdit && (
            <div>
              <Button
                icon={UserPlus}
                disabled={Boolean(status.key)}
                onClick={() =>
                  action(
                    "invite",
                    async () => {
                      const result = await call("/invites", {
                        method: "POST",
                        data: {},
                      });
                      setInvite(result.code);
                    },
                    "",
                  )
                }
              >
                Gerar convite
              </Button>
            </div>
          )}
          {invite && (
            <div className="notice invite">
              <div>
                <strong>Convite de uso único · válido por 7 dias</strong>
                <code>{invite}</code>
              </div>
              <Copy value={invite} />
            </div>
          )}
        </div>
      </div>
      <div className="panel settings-panel">
        <div className="panel-heading">
          <span className="stat-icon mint">
            <ShieldCheck size={18} />
          </span>
          <div>
            <h2>Twenty CRM</h2>
            <p>Os cadastros de pacientes deste espaço ficam no Twenty.</p>
          </div>
          {config.crmUrl && canEdit && (
            <a
              className="button"
              href={new URL("/objects/clinicalPatients", config.crmUrl).href}
              target="_blank"
              rel="noreferrer"
            >
              Console do Twenty <ExternalLink size={15} />
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
