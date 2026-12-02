import "@fontsource-variable/inter";
import "./styles.css";
import React, { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Activity,
  ArrowRight,
  Building2,
  ChevronsUpDown,
  ClipboardList,
  LayoutGrid,
  LogOut,
  Menu,
  Plus,
  Settings2,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import {
  Avatar,
  Button,
  ErrorBox,
  kinds,
  Loading,
  Mark,
  request,
  TypeSelect,
} from "./shared";
import { Dashboard, Visits, WaveIllustration } from "./dashboard";
import { Patient, Patients } from "./patients";
import { Consultation, NewVisit } from "./consultation";
import { Settings, SpaceModal } from "./settings";
import { Chat } from "./chat";

const nav = [
  ["/", "Visão geral", LayoutGrid],
  ["/pacientes", "Pacientes", Users],
  ["/consultas", "Consultas", ClipboardList],
  ["/configuracoes", "Configurações", Settings2],
];

function Auth({ onAuth }) {
  const [register, setRegister] = useState(false);
  const [invited, setInvited] = useState(false);
  const [values, setValues] = useState({
    email: "",
    password: "",
    name: "",
    code: "",
    space: "",
    kind: "clinic",
  });
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  function change(key, value) {
    setValues((old) => ({ ...old, [key]: value }));
  }
  async function submit(e) {
    e.preventDefault();
    setPending(true);
    setError("");
    const { email, password, name, code, space, kind } = values;
    try {
      const result = await request(
        "/auth/" + (register ? "register" : "login"),
        {
          method: "POST",
          data: register
            ? {
                email,
                password,
                name,
                code,
                ...(invited ? {} : { org: { name: space, kind } }),
              }
            : { email, password },
        },
      );
      await onAuth(result.orgId);
    } catch (err) {
      setError(err.message);
    } finally {
      setPending(false);
    }
  }
  return (
    <main className="auth-shell">
      <div className="auth-overview">
        <div className="brand">
          <Mark />
          <div>
            <strong>Gêminios</strong>
            <small>Anamnese clínica</small>
          </div>
        </div>
        <div className="auth-pitch">
          <p className="eyebrow">
            <i /> ANAMNESE ASSISTIDA
          </p>
          <h1>Da conversa ao prontuário.</h1>
          <p>
            Grave a consulta, revise com acesso ao áudio original e encontre o
            que importa no histórico.
          </p>
          <WaveIllustration />
        </div>
        <small className="auth-footer">
          <Activity size={15} /> Gêminios · Hack IA++
        </small>
      </div>
      <div className="auth-body">
        <div className="auth-card">
          <div className="brand mobile-brand">
            <Mark />
            <strong>Gêminios</strong>
          </div>
          <h2>{register ? "Crie sua conta" : "Entre no seu espaço"}</h2>
          <p>
            {register
              ? "Use seu código de acesso ou um convite da equipe."
              : "Acesse pacientes, consultas e anamneses."}
          </p>
          <form className="form-stack" onSubmit={submit}>
            <ErrorBox error={error} />
            {register && (
              <label>
                Seu nome
                <input
                  required
                  value={values.name}
                  onChange={(e) => change("name", e.target.value)}
                  maxLength={160}
                  autoComplete="name"
                />
              </label>
            )}
            <label>
              E-mail
              <input
                type="email"
                required
                value={values.email}
                onChange={(e) => change("email", e.target.value)}
                autoComplete="username"
                placeholder="voce@exemplo.com"
              />
            </label>
            <label>
              Senha
              <input
                type="password"
                required
                minLength={12}
                maxLength={128}
                value={values.password}
                onChange={(e) => change("password", e.target.value)}
                autoComplete={register ? "new-password" : "current-password"}
                placeholder={register ? "Ao menos 12 caracteres" : "Sua senha"}
              />
            </label>
            {register && (
              <>
                <label>
                  Código de acesso ou convite
                  <input
                    required
                    value={values.code}
                    onChange={(e) => change("code", e.target.value)}
                    maxLength={128}
                  />
                </label>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={invited}
                    onChange={(e) => setInvited(e.target.checked)}
                  />
                  Tenho um convite de equipe
                </label>
                {!invited && (
                  <div className="form-grid">
                    <label>
                      Nome do espaço
                      <input
                        required
                        value={values.space}
                        onChange={(e) => change("space", e.target.value)}
                        maxLength={160}
                      />
                    </label>
                    <label>
                      Tipo
                      <TypeSelect
                        value={values.kind}
                        onChange={(v) => change("kind", v)}
                      />
                    </label>
                  </div>
                )}
              </>
            )}
            <Button variant="primary" disabled={pending}>
              {pending ? "Aguarde…" : register ? "Criar conta" : "Entrar"}
              <ArrowRight size={16} />
            </Button>
          </form>
          <div className="auth-switch">
            {register ? "Já tem uma conta?" : "Tem um código de acesso?"}{" "}
            <button
              className="link"
              onClick={() => {
                setRegister(!register);
                setError("");
              }}
            >
              {register ? "Entrar" : "Criar conta"}
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}

function App() {
  const [config, setConfig] = useState(null);
  const [account, setAccount] = useState(undefined);
  const [problem, setProblem] = useState("");
  const [orgId, setOrgId] = useState(
    () => localStorage.getItem("geminios.org") || "",
  );
  const [route, setRoute] = useState(
    () => window.location.pathname + window.location.search,
  );
  const [workspaceMenu, setWorkspaceMenu] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [spaceModal, setSpaceModal] = useState(false);
  const [chat, setChat] = useState(null);
  const reloadMe = useCallback(async (selected) => {
    try {
      const result = await request("/me");
      setAccount(result);
      if (selected) setOrgId(selected);
    } catch (err) {
      if (err.status === 401) setAccount(null);
      else {
        setProblem(err.message);
        setAccount(null);
      }
    }
  }, []);
  useEffect(() => {
    reloadMe();
    request("/config")
      .then(setConfig)
      .catch((err) => setProblem(err.message));
    const pop = () =>
      setRoute(window.location.pathname + window.location.search);
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, [reloadMe]);
  const organization =
    account?.organizations.find((o) => o.id === orgId) ||
    account?.organizations[0];
  const base = "/orgs/" + organization?.id;
  const call = useCallback(
    (path, options) => request(base + path, options),
    [base],
  );
  const go = useCallback((path) => {
    if (path !== location.pathname + location.search)
      history.pushState(null, "", path);
    setRoute(path);
    setMobileMenu(false);
    window.scrollTo(0, 0);
  }, []);
  const choose = useCallback(
    (id) => {
      localStorage.setItem("geminios.org", id);
      setOrgId(id);
      setWorkspaceMenu(false);
      setChat(null);
      go("/");
    },
    [go],
  );
  useEffect(() => {
    const key = (e) => {
      if (
        ["k", "j"].includes(e.key.toLowerCase()) &&
        (e.metaKey || e.ctrlKey) &&
        account
      ) {
        e.preventDefault();
        setChat((old) => (old ? null : {}));
      }
      if (e.key === "Escape") {
        setWorkspaceMenu(false);
        setMobileMenu(false);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [account]);
  if (problem && (!config || account === undefined))
    return (
      <div className="page">
        <ErrorBox error={problem} />
        <Button onClick={() => location.reload()}>Tentar novamente</Button>
      </div>
    );
  if (!config || account === undefined) return <Loading />;
  if (!account)
    return (
      <Auth
        onAuth={async (id) => {
          await reloadMe(id);
          go("/");
        }}
      />
    );
  const [path, qs] = route.split("?");
  const params = new URLSearchParams(qs);
  const page = path.startsWith("/pacientes")
    ? "Pacientes"
    : path.startsWith("/consultas")
      ? "Consultas"
      : path === "/configuracoes"
        ? "Configurações"
        : "Visão geral";
  let content;
  if (!organization)
    content = (
      <div className="page">
        <Button
          variant="primary"
          icon={Plus}
          onClick={() => setSpaceModal(true)}
        >
          Criar espaço
        </Button>
      </div>
    );
  else if (path === "/pacientes") content = <Patients call={call} go={go} />;
  else if (path.startsWith("/pacientes/"))
    content = (
      <Patient
        call={call}
        go={go}
        id={path.split("/")[2]}
        openChat={setChat}
        base={base}
      />
    );
  else if (path === "/consultas") content = <Visits call={call} go={go} />;
  else if (path === "/consultas/nova")
    content = (
      <NewVisit call={call} go={go} selected={params.get("paciente")} />
    );
  else if (path.startsWith("/consultas/"))
    content = (
      <Consultation
        id={path.split("/")[2]}
        call={call}
        base={base}
        go={go}
        config={config}
        startAt={
          params.has("t") ? Math.max(0, Number(params.get("t")) || 0) : null
        }
      />
    );
  else if (path === "/configuracoes")
    content = <Settings call={call} config={config} reloadMe={reloadMe} />;
  else content = <Dashboard call={call} go={go} />;
  return (
    <div className="app-shell">
      {mobileMenu && (
        <button
          className="mobile-scrim"
          aria-label="Fechar menu"
          onClick={() => setMobileMenu(false)}
        />
      )}
      <aside className={"sidebar " + (mobileMenu ? "open" : "")}>
        <div className="brand">
          <Mark />
          <div>
            <strong>Gêminios</strong>
            <small>Anamnese clínica</small>
          </div>
        </div>
        <div className="workspace">
          <button
            className="workspace-tile"
            onClick={() => setWorkspaceMenu(!workspaceMenu)}
            aria-expanded={workspaceMenu}
          >
            <span className="workspace-icon">
              <Building2 size={17} />
            </span>
            <span>
              <strong>{organization?.name || "Escolher espaço"}</strong>
              <small>{kinds[organization?.kind] || "Organização"}</small>
            </span>
            <ChevronsUpDown size={15} />
          </button>
          {workspaceMenu && (
            <div className="workspace-popover">
              {account.organizations.map((space) => (
                <button key={space.id} onClick={() => choose(space.id)}>
                  <Avatar name={space.name} />
                  {space.name}
                </button>
              ))}
              <button
                onClick={() => {
                  setSpaceModal(true);
                  setWorkspaceMenu(false);
                }}
              >
                <Plus size={17} />
                Novo espaço ou convite
              </button>
            </div>
          )}
        </div>
        <nav className="nav">
          <p>ESPAÇO DE TRABALHO</p>
          {nav.map(([href, title, Icon]) => (
            <button
              key={href}
              className={page === title ? "active" : ""}
              aria-current={page === title ? "page" : undefined}
              onClick={() => go(href)}
            >
              <Icon size={17} />
              {title}
            </button>
          ))}
        </nav>
        <nav className="nav assistant-nav">
          <p>INTELIGÊNCIA</p>
          <button
            className={chat ? "active" : ""}
            onClick={() => setChat(chat ? null : {})}
          >
            <Sparkles size={17} />
            Chat do histórico
          </button>
        </nav>
        <div className="sidebar-footer">
          <div className="crm-footer">
            <span className="twenty-mark">20</span>
            <div>
              <strong>Twenty CRM</strong>
              <small>Cadastros de pacientes</small>
            </div>
          </div>
          <div className="account-row">
            <Avatar name={account.user.name} />
            <div>
              <strong>{account.user.name}</strong>
              <small>
                {organization?.role === "owner"
                  ? "Administrador"
                  : "Profissional"}
              </small>
            </div>
            <button
              className="icon-button"
              aria-label="Sair"
              onClick={async () => {
                await request("/auth/logout", { method: "POST", data: {} });
                setChat(null);
                setAccount(null);
                go("/");
              }}
            >
              <LogOut size={17} />
            </button>
          </div>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div>
            <button
              className="icon-button mobile-toggle"
              aria-label="Abrir menu"
              onClick={() => setMobileMenu(!mobileMenu)}
            >
              {mobileMenu ? <X size={20} /> : <Menu size={20} />}
            </button>
            <span>{page}</span>
          </div>
          <div>
            <span className="experiment">
              <i /> Ambiente experimental
            </span>
            <Button onClick={() => setChat(chat ? null : {})} icon={Sparkles}>
              Assistente <kbd>⌘ K</kbd>
            </Button>
          </div>
        </header>
        <main key={base + route}>{content}</main>
      </div>
      {chat && organization && (
        <Chat
          key={base + (chat.id || "all")}
          call={call}
          close={() => setChat(null)}
          go={go}
          selection={chat}
        />
      )}
      {spaceModal && (
        <SpaceModal
          call={request}
          close={() => setSpaceModal(false)}
          onSave={async (id) => {
            await reloadMe(id);
            choose(id);
            setSpaceModal(false);
          }}
        />
      )}
    </div>
  );
}

createRoot(document.getElementById("root")).render(<App />);
