import "@fontsource-variable/inter";
import "./theme.css";
import "./styles.css";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useState,
} from "react";
import { createRoot } from "react-dom/client";
import {
  Building2,
  ClipboardList,
  LayoutGrid,
  Menu,
  Settings2,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { Button, ErrorBox, Loading, request } from "./shared";
import { Dashboard, Visits } from "./dashboard";
import { Patient, Patients } from "./patients";
import { Consultation } from "./consultation";
import { NewVisit } from "./new-visit";
import { Settings } from "./settings";
import { WorkspaceSync, useWorkspaceSync } from "./workspace-sync";
const Chat = lazy(() => import("./chat"));

const nav = [
  ["/", "Visão geral", LayoutGrid],
  ["/pacientes", "Pacientes", Users],
  ["/consultas", "Consultas", ClipboardList],
  ["/configuracoes", "Configurações", Settings2],
];
const workspaceKeys = ["clinica", "copia", "demo"];
const workspaceId = (value) =>
  /^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value ?? "")
    ? value
    : undefined;

function workspacePath(path, search) {
  const target = new URL(path, location.origin);
  const mode = new URLSearchParams(search);
  for (const key of workspaceKeys) {
    if (mode.has(key)) target.searchParams.set(key, mode.get(key));
  }
  return target.pathname + target.search;
}

function App() {
  const [config, setConfig] = useState(null);
  const [organization, setOrganization] = useState(null);
  const [problem, setProblem] = useState("");
  const [route, setRoute] = useState(
    () => window.location.pathname + window.location.search,
  );
  const [mobileMenu, setMobileMenu] = useState(false);
  const [chat, setChat] = useState(null);
  const [dataVersion, setDataVersion] = useState(0);
  const reloadMe = useCallback(async () => {
    try {
      const access =
        new URLSearchParams(location.hash.slice(1)).get("acesso") || undefined;
      const params = new URLSearchParams(location.search);
      const preferredOrg = workspaceId(localStorage.getItem("geminios.org"));
      const result = await request("/workspace", {
        method: "POST",
        data: {
          access,
          preferredOrg,
          privateWorkspace: params.get("clinica") === "1",
          preferredDemo: workspaceId(params.get("copia")),
        },
      });
      if (!result.demo) {
        localStorage.setItem("geminios.org", result.id);
        params.set("clinica", "1");
        params.delete("demo");
      } else {
        params.delete("clinica");
      }
      if (result.demo && !result.publicDemo) params.set("copia", result.id);
      else params.delete("copia");
      const query = params.toString();
      const resolvedRoute = location.pathname + (query ? "?" + query : "");
      if (access || resolvedRoute !== location.pathname + location.search) {
        history.replaceState(null, "", resolvedRoute);
        setRoute(resolvedRoute);
      }
      setProblem("");
      setOrganization(result);
      return true;
    } catch (err) {
      setProblem(err.message);
    }
  }, []);
  useEffect(() => {
    reloadMe();
    request("/config")
      .then(setConfig)
      .catch((err) => setProblem(err.message));
    const pop = () => {
      setRoute(window.location.pathname + window.location.search);
      setMobileMenu(false);
    };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, [reloadMe]);
  const base = "/orgs/" + organization?.id;
  const call = useCallback(
    (path, options) => request(base + path, options),
    [base],
  );
  const sync = useWorkspaceSync(organization?.id, call);
  const go = useCallback((path) => {
    path = workspacePath(path, location.search);
    if (path !== location.pathname + location.search)
      history.pushState(null, "", path);
    setRoute(path);
    setMobileMenu(false);
    window.scrollTo(0, 0);
  }, []);
  useEffect(() => {
    const key = (e) => {
      if (
        ["k", "j"].includes(e.key.toLowerCase()) &&
        (e.metaKey || e.ctrlKey) &&
        organization
      ) {
        e.preventDefault();
        setChat((old) => (old ? null : {}));
      }
      if (e.key === "Escape") {
        setMobileMenu(false);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [organization]);
  if (problem && (!config || !organization))
    return (
      <div className="page">
        <ErrorBox error={problem} />
        <Button onClick={() => location.reload()}>Tentar novamente</Button>
      </div>
    );
  if (!config || !organization) return <Loading />;
  const [path, qs] = route.split("?");
  const params = new URLSearchParams(qs);
  const page = path.startsWith("/pacientes")
    ? "Pacientes"
    : path.startsWith("/consultas")
      ? "Consultas"
      : path === "/configuracoes"
        ? "Configurações"
        : "Visão geral";
  const visitActive = path === "/consultas/nova";
  let content;
  if (path === "/pacientes") content = <Patients call={call} go={go} />;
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
  else if (path === "/consultas")
    content = (
      <Visits
        call={call}
        go={go}
        base={base}
        initialStatus={params.get("status")}
      />
    );
  else if (path.startsWith("/consultas/") && !visitActive)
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
  else
    content = (
      <Dashboard
        call={call}
        go={go}
        href={(target) => workspacePath(target, qs)}
        openChat={() => setChat({})}
      />
    );
  const shell = (
    <div className="app-shell">
      {mobileMenu && (
        <button
          className="mobile-scrim"
          aria-hidden="true"
          tabIndex={-1}
          onClick={() => setMobileMenu(false)}
        />
      )}
      <aside
        id="workspace-navigation"
        className={"sidebar " + (mobileMenu ? "open" : "")}
      >
        <div className="brand">
          <a
            href={workspacePath("/", qs)}
            aria-label="Ir para Visão geral"
            onClick={(event) => {
              if (
                event.metaKey || event.ctrlKey || event.shiftKey ||
                event.altKey || event.button !== 0
              ) return;
              event.preventDefault();
              go("/");
            }}
          >
            <img className="brand-logo" src="/geminesis.png" alt="Geminesis" />
          </a>
          {mobileMenu && (
            <button
              type="button"
              className="icon-button mobile-toggle"
              aria-label="Fechar menu"
              onClick={() => setMobileMenu(false)}
            >
              <X size={18} />
            </button>
          )}
        </div>
        <div className="workspace">
          <div className="workspace-tile">
            <span className="workspace-icon">
              <Building2 size={17} />
            </span>
            <span>
              <strong>{sync.name ?? organization.name}</strong>
              <small>
                {organization.publicDemo
                  ? "Demonstração compartilhada"
                  : organization.demo
                    ? "Cópia anterior"
                    : "Clínica privada"}
              </small>
            </span>
          </div>
          {organization.demoSpaces?.length > 1 && (
            <select
              className="demo-space-picker"
              aria-label="Escolher cópia da demonstração"
              value={organization.id}
              onChange={(event) => {
                const selected = organization.demoSpaces.find(
                  (space) => space.id === event.target.value,
                );
                location.assign(selected.current ? "/" : "/?copia=" + selected.id);
              }}
            >
              {organization.demoSpaces.map((space) => (
                <option key={space.id} value={space.id}>
                  {space.shared
                    ? "Vinculado · " + space.name
                    : space.current
                      ? "Espaço compartilhado"
                      : "Cópia anterior · " +
                        new Date(space.createdAt).toLocaleString("pt-BR", {
                          dateStyle: "short",
                          timeStyle: "short",
                        })}
                </option>
              ))}
            </select>
          )}
          {(!organization.demo || organization.canOpenPrivate) && (
            <a
              className="workspace-mode-link"
              href={organization.demo ? "/?clinica=1" : "/"}
            >
              {organization.demo ? "Abrir minha clínica" : "Abrir espaço compartilhado"}
            </a>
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
            Assistente
          </button>
        </nav>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div>
            <button
              className="icon-button mobile-toggle"
              aria-label={
                mobileMenu ? "Fechar menu de navegação" : "Abrir menu"
              }
              aria-expanded={mobileMenu}
              aria-controls="workspace-navigation"
              onClick={() => setMobileMenu(!mobileMenu)}
            >
              {mobileMenu ? <X size={20} /> : <Menu size={20} />}
            </button>
            <span>{page}</span>
          </div>
          <div>
            <span className="experiment">
              <i /> {organization.demo ? "Demonstração" : "Minha clínica"}
            </span>
            <Button onClick={() => setChat(chat ? null : {})} icon={Sparkles}>
              Assistente <kbd>⌘ K</kbd>
            </Button>
          </div>
        </header>
        <main>
          <NewVisit
            key={base}
            active={visitActive}
            call={call}
            go={go}
            selected={visitActive ? params.get("paciente") : null}
            questions={config.intakeQuestions}
          />
          {!visitActive && (
            <div key={base + route + dataVersion}>{content}</div>
          )}
        </main>
      </div>
      {chat && organization && (
        <Suspense fallback={null}>
          <Chat
            key={base + (chat.id || "all")}
            call={call}
            base={base}
            close={() => setChat(null)}
            go={go}
            selection={chat}
            onMutation={(action) => {
              if (action.path === "/settings") reloadMe();
              if (
                action.method === "DELETE" &&
                path === action.path.replace("/visits/", "/consultas/")
              )
                go("/consultas");
              if (
                ["/", "/pacientes", "/consultas", "/configuracoes"].includes(
                  path,
                ) ||
                path.startsWith("/pacientes/") ||
                (path.startsWith("/consultas/") &&
                  action.path.startsWith(
                    path.replace("/consultas/", "/visits/") + "/",
                  ))
              )
                setDataVersion((v) => v + 1);
            }}
          />
        </Suspense>
      )}
    </div>
  );
  return <WorkspaceSync.Provider value={sync}>{shell}</WorkspaceSync.Provider>;
}

createRoot(document.getElementById("root")).render(<App />);
