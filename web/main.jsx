import "@fontsource-variable/inter";
import "./theme.css";
import "./styles.css";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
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
const Chat = lazy(() => import("./chat"));

const nav = [
  ["/", "Visão geral", LayoutGrid],
  ["/pacientes", "Pacientes", Users],
  ["/consultas", "Consultas", ClipboardList],
  ["/configuracoes", "Configurações", Settings2],
];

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
  const demoSelection = useRef();
  const forcePublic = useRef(
    new URLSearchParams(location.search).get("demo") === "1",
  );
  const reloadMe = useCallback(async (preferredDemo) => {
    try {
      const access =
        new URLSearchParams(location.hash.slice(1)).get("acesso") || undefined;
      const savedOrg = localStorage.getItem("geminios.org");
      const preferredOrg = /^[a-f0-9-]{36}$/i.test(savedOrg ?? "")
        ? savedOrg
        : undefined;
      const result = await request("/workspace", {
        method: "POST",
        data: {
          access,
          preferredOrg,
          publicDemo: forcePublic.current,
          preferredDemo: preferredDemo ?? demoSelection.current,
        },
      });
      if (access)
        history.replaceState(null, "", location.pathname + location.search);
      if (!result.demo) localStorage.setItem("geminios.org", result.id);
      demoSelection.current = result.demoSpaces?.some(
        (space) => space.id === result.id && !space.current,
      )
        ? result.id
        : undefined;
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
  const go = useCallback((path) => {
    if (forcePublic.current) {
      const target = new URL(path, location.origin);
      target.searchParams.set("demo", "1");
      path = target.pathname + target.search;
    }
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
    content = <Visits call={call} go={go} base={base} />;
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
  else content = <Dashboard call={call} go={go} openChat={() => setChat({})} />;
  return (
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
          <img className="brand-logo" src="/geminesis.png" alt="Geminesis" />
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
              <strong>{organization.name}</strong>
              <small>
                {organization.publicDemo
                  ? "Demonstração compartilhada"
                  : organization.demo
                    ? "Demonstração"
                    : organization.userName}
              </small>
            </span>
          </div>
          {organization.demoSpaces?.length > 1 && (
            <select
              className="demo-space-picker"
              aria-label="Escolher cópia da demonstração"
              value={organization.id}
              onChange={async (event) => {
                if (await reloadMe(event.target.value)) {
                  setChat(null);
                  go("/");
                }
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
}

createRoot(document.getElementById("root")).render(<App />);
