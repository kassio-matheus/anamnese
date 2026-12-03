import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { DetailInputs, orgLabels } from "./profile-fields";
import { Building2, KeyRound, Link2, ListPlus } from "lucide-react";
import { useState } from "react";
import { Button, ErrorBox, Loading, Modal, TypeSelect, useLoad } from "./shared";

export function Settings({ call, config, reloadMe }) {
  const state = useLoad(() => call("/settings"), [call], {
    resources: ["settings"],
  });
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
  const [nameDraft, setName] = useState(null);
  const [detailsDraft, setDetails] = useState(null);
  const [newField, setNewField] = useState({ label: "", prompt: "" });
  const fields = useLoad(() => call("/patient-fields"), [call], {
    resources: ["patients"],
  });
  const [kindDraft, setKind] = useState(null);
  const [accessUrl, setAccessUrl] = useState("");
  const [removeKey, setRemoveKey] = useState(false);
  const [key, setKey] = useState("");
  const [modelDraft, setModel] = useState(null);
  const [status, setStatus] = useState({ key: "", message: "", error: "" });
  const canEdit = data.role === "owner";
  const name = nameDraft ?? data.name;
  const kind = kindDraft ?? data.kind;
  const details = detailsDraft ?? data.details ?? {};
  const model = modelDraft ?? data.aiModel;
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
    <div className="page narrow settings-page">
      <div className="page-heading">
        <div>
          <h1>Configurações</h1>
          <p>
            Gerencie os dados da clínica, a integração de IA e os campos do
            cadastro.
          </p>
        </div>
      </div>
      <ErrorBox error={status.error} />
      {status.message && <div className="notice success">{status.message}</div>}
      <Card className="panel settings-panel">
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
                setName(null);
                setKind(null);
                setDetails(null);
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
            <div className="settings-actions">
              <Button variant="primary" disabled={Boolean(status.key)}>
                Salvar organização
              </Button>
            </div>
          )}
        </form>
      </Card>
      {(!data.demo || canEdit) && (
        <Card className="panel settings-panel">
          <div className="panel-heading">
            <span className="stat-icon mint">
              <Link2 size={18} />
            </span>
            <div>
              <h2>
                {data.demo
                  ? "Acesso em outro dispositivo"
                  : "Acesso da clínica"}
              </h2>
              <p>
                {data.demo
                  ? "Use um link de uso único para abrir este espaço em outro dispositivo e trabalhar com os mesmos cadastros e consultas."
                  : "Abra esta clínica em outro navegador com a mesma conta, histórico e configuração de IA."}
              </p>
            </div>
          </div>
          <div className="form-panel">
            <Button
              type="button"
              disabled={Boolean(status.key)}
              onClick={() =>
                action(
                  "access",
                  async () => {
                    const { access } = await call("/settings/access-link", {
                      method: "POST",
                      data: {},
                    });
                    const url = new URL("/", location.origin);
                    url.hash = new URLSearchParams({
                      acesso: access,
                    }).toString();
                    setAccessUrl(url.href);
                  },
                  "",
                )
              }
            >
              Vincular outro navegador
            </Button>
          </div>
        </Card>
      )}
      <Card className="panel settings-panel">
        <div className="panel-heading">
          <span className="stat-icon lilac">
            <KeyRound size={18} />
          </span>
          <div>
            <h2>OpenAI</h2>
            {data.demo && (
              <p>{data.publicDemo ? "Este espaço é compartilhado com todos os visitantes. Use dados fictícios." : "Você está em um espaço de demonstração. Use dados fictícios."}</p>
            )}
            <p>
              {data.demoAssistant
                ? "A IA da demonstração está disponível para consultas, anexos e assistente, sem cota diária."
                : data.aiConnected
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
                setModel(null);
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
            <div className="settings-actions">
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
                  onClick={() => setRemoveKey(true)}
                >
                  Remover chave
                </Button>
              )}
            </div>
          )}
        </form>
      </Card>
      <Card className="panel settings-panel">
        <div className="panel-heading">
          <span className="stat-icon sand">
            <ListPlus size={18} />
          </span>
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
            <div className="settings-field" key={field.id}>
              <div>
                <strong>{field.label}</strong>
                <p>{field.prompt}</p>
              </div>
            </div>
          ))}
          {(canEdit || data.publicDemo) && (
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
              <div className="settings-actions">
                <Button variant="primary" disabled={Boolean(status.key)}>
                  Adicionar campo
                </Button>
              </div>
            </form>
          )}
        </div>
      </Card>
      {accessUrl && (
        <Modal title="Vincular outro navegador" subtitle="Use este link pessoal no outro navegador. Ele expira em 30 minutos e pode ser usado uma vez." close={() => setAccessUrl("")}>
          <div className="form-stack">
            <label>Link de acesso
              <Input value={accessUrl} readOnly onFocus={(event) => event.target.select()} />
            </label>
            <div className="modal-actions">
              <Button type="button" onClick={() => setAccessUrl("")}>Fechar</Button>
            </div>
          </div>
        </Modal>
      )}
      {removeKey && (
        <Modal title="Remover a chave da clínica?" subtitle="A remoção afeta todos os profissionais deste espaço." close={() => setRemoveKey(false)}>
          <div className="modal-actions">
            <Button type="button" onClick={() => setRemoveKey(false)}>Cancelar</Button>
            <Button type="button" className="danger-solid" onClick={() => {
              setRemoveKey(false);
              action("remove", async () => {
                await call("/settings/ai", { method: "PUT", data: { model, remove: true } });
                setKey("");
                refresh();
              }, "Chave do espaço removida.");
            }}>Confirmar remoção</Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
