import {
  ArrowDown,
  ArrowRight,
  AudioLines,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  FileText,
  FlaskConical,
  Mic,
  Plus,
  Users,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  Avatar,
  Badge,
  Button,
  date,
  Empty,
  ErrorBox,
  Loading,
  PillLink,
  SearchBox,
  SelectFilter,
  statuses,
  useLoad,
  VisitPdfActions,
} from "./shared";

const barValues = [
  9, 15, 12, 27, 36, 24, 15, 44, 70, 45, 30, 20, 52, 88, 64, 40, 23, 15, 32, 65,
  46, 27, 17, 27, 43, 61, 37, 22, 15, 26, 19, 11,
];
export function WaveIllustration() {
  return (
    <div className="wave-art" aria-hidden="true">
      <div className="wave-orbit orbit-one" />
      <div className="wave-orbit orbit-two" />
      <div className="wave-card">
        <div className="wave-card-title">
          <span>
            <AudioLines size={15} />
          </span>
          <div>
            <strong>Registro da consulta</strong>
            <small>Áudio e transcrição</small>
          </div>
          <i />
        </div>
        <div className="wave-bars">
          {barValues.map((v, i) => (
            <i key={i} style={{ "--height": v + "%" }} />
          ))}
        </div>
        <div className="wave-card-foot">
          <span>00:00</span>
          <span>02:48</span>
        </div>
      </div>
      <div className="wave-tick">
        <CheckCircle2 size={17} />
      </div>
    </div>
  );
}

export function VisitTable({
  visits,
  go,
  showPatient = true,
  pdfBase,
  empty = "Nenhuma consulta por aqui",
}) {
  if (!visits.length)
    return (
      <Empty
        title={empty}
        text="As consultas aparecem aqui depois que você cria um registro."
        icon={ClipboardList}
      />
    );
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {showPatient && <th>Paciente</th>}
            <th>Consulta</th>
            <th>
              Data <ArrowDown size={12} />
            </th>
            <th>Status</th>
            {pdfBase && <th>Anamnese em PDF</th>}
            <th>
              <span className="sr-only">Abrir</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {visits.map((visit) => (
            <tr key={visit.id}>
              {showPatient && (
                <td>
                  <button
                    className="cell-button patient-cell"
                    onClick={() => go("/pacientes/" + visit.patientId)}
                  >
                    <Avatar name={visit.patientName} />
                    <strong>{visit.patientName}</strong>
                  </button>
                </td>
              )}
              <td>
                <button
                  className="cell-button"
                  onClick={() => go("/consultas/" + visit.id)}
                >
                  {visit.title}
                </button>
              </td>
              <td>{date(visit.createdAt)}</td>
              <td>
                <Badge status={visit.status} />
              </td>
              {pdfBase && (
                <td>
                  {visit.status === "approved" ? (
                    <VisitPdfActions base={pdfBase} visit={visit} />
                  ) : (
                    "—"
                  )}
                </td>
              )}
              <td>
                <button
                  className="icon-button"
                  aria-label={"Abrir " + visit.title}
                  onClick={() => go("/consultas/" + visit.id)}
                >
                  <ChevronRight size={17} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Dashboard({ call, go }) {
  const state = useLoad(() => call("/overview"), [call]);
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [demo, setDemo] = useState({ error: "", pending: false });
  const data = state.value;
  const visits = useMemo(
    () =>
      (data?.visits || [])
        .filter(
          (v) =>
            (filter === "all" || v.status === filter) &&
            (v.patientName + " " + v.title)
              .toLocaleLowerCase()
              .includes(search.toLocaleLowerCase()),
        )
        .slice(0, 8),
    [data, filter, search],
  );
  async function openDemo() {
    setDemo({ pending: true, error: "" });
    try {
      const item = await call("/demo", { method: "POST", data: {} });
      go("/consultas/" + item.id);
    } catch (error) {
      setDemo({ pending: false, error: error.message });
    }
  }
  const cards = [
    ["Pacientes", "patients", Users, "mint"],
    ["Consultas", "total", ClipboardList, "lilac"],
    ["Em revisão", "drafts", FileText, "sand"],
    ["Aprovadas", "approved", CheckCircle2, "blue"],
  ];
  return (
    <div className="page dashboard">
      <div className="page-heading">
        <div>
          <p className="eyebrow">ESPAÇO CLÍNICO</p>
          <h1>Visão geral</h1>
          <p>Acompanhe pacientes, consultas e anamneses no seu espaço.</p>
        </div>
        <Button
          icon={Mic}
          variant="primary"
          onClick={() => go("/consultas/nova")}
        >
          Nova consulta
        </Button>
      </div>
      <section className="hero">
        <div className="hero-copy">
          <div className="hero-kicker">
            <span /> ANAMNESE ASSISTIDA
          </div>
          <h2>Da conversa ao prontuário.</h2>
          <p>
            Grave a consulta, revise a anamnese com o áudio original e encontre
            detalhes no histórico.
          </p>
          <Button
            icon={Mic}
            variant="primary"
            onClick={() => go("/consultas/nova")}
          >
            Iniciar consulta <ArrowRight size={15} />
          </Button>
        </div>
        <WaveIllustration />
      </section>
      <ErrorBox error={state.error || demo.error} />
      <div className="stats">
        {cards.map(([label, key, Icon, tone]) => (
          <section className="stat" key={key}>
            <span className={"stat-icon " + tone}>
              <Icon size={18} />
            </span>
            <p>{label}</p>
            <strong>{data?.counts[key] ?? "—"}</strong>
          </section>
        ))}
      </div>
      <section className="panel recent">
        <div className="panel-heading">
          <div>
            <h2>Consultas recentes</h2>
            <p>Últimos registros do espaço clínico.</p>
          </div>
          <PillLink onClick={() => go("/consultas")}>Ver todas</PillLink>
        </div>
        <div className="table-tools">
          <SearchBox
            value={search}
            onChange={setSearch}
            placeholder="Buscar consulta ou paciente"
          />
          <SelectFilter
            value={filter}
            onChange={setFilter}
            label="Filtrar por status"
          >
            <option value="all">Todos os status</option>
            {Object.entries(statuses).map(([value, [label]]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </SelectFilter>
        </div>
        {state.loading && !data ? (
          <Loading />
        ) : (
          <VisitTable visits={visits} go={go} />
        )}
      </section>
      <section className="demo-strip">
        <span>
          <FlaskConical size={18} />
        </span>
        <div>
          <strong>Experimente com uma consulta fictícia</strong>
          <p>Abra um caso com três vozes, áudio e rascunho para revisar.</p>
        </div>
        <Button
          className="demo-action"
          onClick={openDemo}
          disabled={demo.pending}
        >
          {demo.pending ? "Abrindo…" : "Abrir demonstração"}
          <ArrowRight size={15} />
        </Button>
      </section>
    </div>
  );
}

export function Visits({ call, go }) {
  const state = useLoad(() => call("/overview"), [call]);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const visits = (state.value?.visits || []).filter(
    (v) =>
      (filter === "all" || v.status === filter) &&
      (v.patientName + " " + v.title)
        .toLocaleLowerCase()
        .includes(search.toLocaleLowerCase()),
  );
  return (
    <div className="page">
      <div className="page-heading">
        <div>
          <h1>Consultas</h1>
          <p>Gravações, rascunhos e anamneses aprovadas.</p>
        </div>
        <Button
          icon={Plus}
          variant="primary"
          onClick={() => go("/consultas/nova")}
        >
          Nova consulta
        </Button>
      </div>
      <ErrorBox error={state.error} />
      <section className="panel">
        <div className="table-tools">
          <SearchBox
            value={search}
            onChange={setSearch}
            placeholder="Buscar consulta ou paciente"
          />
          <SelectFilter
            value={filter}
            onChange={setFilter}
            label="Filtrar por status"
          >
            <option value="all">Todos os status</option>
            {Object.entries(statuses).map(([key, [label]]) => (
              <option value={key} key={key}>
                {label}
              </option>
            ))}
          </SelectFilter>
        </div>
        {state.loading && !state.value ? (
          <Loading />
        ) : (
          <VisitTable visits={visits} go={go} />
        )}
      </section>
    </div>
  );
}
