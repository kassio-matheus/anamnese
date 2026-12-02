import { PasswordField } from "./password-field";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { DetailInputs, orgLabels } from "./profile-fields";
import { usePage, PageControls } from "./pagination";
import { request, SearchBox } from "./shared";
import {
  Building2,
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
              <Input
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
            <Input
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
  const [details, setDetails] = useState(data.details ?? {});
  const [passwords, setPasswords] = useState({
    current: "",
    password: "",
    confirmPassword: "",
  });
  const mismatch = Boolean(
    passwords.confirmPassword &&
      passwords.password !== passwords.confirmPassword,
  );
  const [newField, setNewField] = useState({ label: "", prompt: "" });
  const fields = useLoad(() => call("/patient-fields"), [call]);
  const [memberSearch, setMemberSearch] = useState("");
  const members = usePage(call, "/members", { q: memberSearch });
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
                  data: { name, kind, details },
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
                <Input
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
            <DetailInputs
              labels={orgLabels}
              values={details}
              onChange={setDetails}
            />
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
                <Input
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
              {data.aiConnected && (
                <Button
                  type="button"
                  disabled={Boolean(status.key)}
                  onClick={() =>
                    action(
                      "ai-check",
                      () =>
                        call("/settings/ai/check", {
                          method: "POST",
                          data: {},
                        }),
                      "A OpenAI respondeu com o modelo configurado.",
                    )
                  }
                >
                  Testar conexão
                </Button>
              )}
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
          <SearchBox
            value={memberSearch}
            onChange={setMemberSearch}
            placeholder="Buscar membro por nome ou e-mail"
          />
          <ErrorBox error={members.error} />
          {(members.value?.items ?? []).map((member) => (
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
          <PageControls state={members} />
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
      <Card className="panel settings-panel">
        <div className="panel-heading">
          <span className="stat-icon mint">
            <ShieldCheck size={18} />
          </span>
          <div>
            <h2>Segurança</h2>
            <p>Altere a senha da sua conta.</p>
          </div>
        </div>
        <form
          className="form-stack form-panel"
          onSubmit={(e) => {
            e.preventDefault();
            if (mismatch) return;
            action(
              "password",
              async () => {
                await request("/auth/password", {
                  method: "PUT",
                  data: passwords,
                });
                setPasswords({
                  current: "",
                  password: "",
                  confirmPassword: "",
                });
              },
              "Senha atualizada.",
            );
          }}
        >
          {Object.entries({
            current: "Senha atual",
            password: "Nova senha",
            confirmPassword: "Confirmar nova senha",
          }).map(([key, label]) => (
            <PasswordField
              key={key}
              label={label}
              value={passwords[key]}
              autoComplete={
                key === "current" ? "current-password" : "new-password"
              }
              mismatch={key === "confirmPassword" && mismatch}
              onChange={(e) =>
                setPasswords({ ...passwords, [key]: e.target.value })
              }
            />
          ))}
          <div>
            <Button
              variant="primary"
              disabled={Boolean(status.key) || mismatch}
            >
              Alterar senha
            </Button>
          </div>
        </form>
      </Card>
      <Card className="panel settings-panel">
        <div className="panel-heading">
          <div>
            <h2>Campos personalizados de pacientes</h2>
            <p>
              Defina informações que podem ser extraídas da conversa e
              preenchidas após a aprovação.
            </p>
          </div>
        </div>
        <div className="form-panel form-stack">
          <ErrorBox error={fields.error} />
          {fields.value?.map((field) => (
            <div className="member" key={field.id}>
              <div>
                <strong>{field.label}</strong>
                <small>{field.prompt}</small>
              </div>
            </div>
          ))}
          {canEdit && (
            <form
              className="form-stack"
              onSubmit={(e) => {
                e.preventDefault();
                action(
                  "field",
                  async () => {
                    await call("/patient-fields", {
                      method: "POST",
                      data: newField,
                    });
                    fields.refresh();
                    setNewField({ label: "", prompt: "" });
                  },
                  "Campo criado.",
                );
              }}
            >
              <label>
                Nome do campo
                <Input
                  required
                  maxLength={80}
                  value={newField.label}
                  onChange={(e) =>
                    setNewField({ ...newField, label: e.target.value })
                  }
                />
              </label>
              <label>
                O que buscar na conversa
                <Input
                  required
                  maxLength={240}
                  value={newField.prompt}
                  onChange={(e) =>
                    setNewField({ ...newField, prompt: e.target.value })
                  }
                />
              </label>
              <div>
                <Button variant="primary" disabled={Boolean(status.key)}>
                  Adicionar campo
                </Button>
              </div>
            </form>
          )}
        </div>
      </Card>
    </div>
  );
}
