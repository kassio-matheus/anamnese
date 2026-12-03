import { DeleteVisit } from "./delete-visit";
import { Card } from "@/components/ui/card";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import { usePage, PageControls, PatientPicker } from "./pagination";
import { Sparkles } from "lucide-react";
import {
  ArrowDown,
  BarChart3,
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
import { useState } from "react";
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
  call,
  onDeleted,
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
      <Table>
        <TableHeader>
          <TableRow>
            {showPatient && <TableHead>Paciente</TableHead>}
            <TableHead>Consulta</TableHead>
            <TableHead>
              Data <ArrowDown size={12} />
            </TableHead>
            <TableHead>Status</TableHead>
            {pdfBase && <TableHead>Anamnese em PDF</TableHead>}
            <TableHead>
              <span className="sr-only">Abrir</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {visits.map((visit) => (
            <TableRow key={visit.id}>
              {showPatient && (
                <TableCell>
                  <button
                    className="cell-button patient-cell"
                    onClick={() => go("/pacientes/" + visit.patientId)}
                  >
                    <Avatar name={visit.patientName} />
                    <strong>{visit.patientName}</strong>
                  </button>
                </TableCell>
              )}
              <TableCell>
                <button
                  className="cell-button"
                  onClick={() => go("/consultas/" + visit.id)}
                >
                  {visit.title}
                </button>
              </TableCell>
              <TableCell>{date(visit.createdAt)}</TableCell>
              <TableCell>
                <Badge status={visit.status} />
              </TableCell>
              {pdfBase && (
                <TableCell>
                  {visit.status === "approved" ? (
                    <VisitPdfActions base={pdfBase} visit={visit} />
                  ) : (
                    "—"
                  )}
                </TableCell>
              )}
              <TableCell>
                {onDeleted && (
                  <DeleteVisit
                    visit={visit}
                    call={call}
                    onDeleted={onDeleted}
                    compact
                  />
                )}
                <button
                  className="icon-button"
                  aria-label={"Abrir " + visit.title}
                  onClick={() => go("/consultas/" + visit.id)}
                >
                  <ChevronRight size={17} />
                </button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

export function Dashboard({ call, go, href, openChat }) {
  const state = useLoad(() => call("/overview"), [call], {
    resources: ["patients", "visits"],
  });
  const [demo, setDemo] = useState({ error: "", pending: false });
  const data = state.value;
  const visits = data?.visits ?? [];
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
    ["Pacientes", "patients", Users, "mint", "/pacientes", "Ir para Pacientes"],
    [
      "Consultas",
      "total",
      ClipboardList,
      "lilac",
      "/consultas",
      "Ir para Consultas",
    ],
    [
      "Em revisão",
      "drafts",
      FileText,
      "sand",
      "/consultas?status=draft",
      "Ir para Consultas em revisão",
    ],
    [
      "Aprovadas",
      "approved",
      CheckCircle2,
      "blue",
      "/consultas?status=approved",
      "Ir para Consultas aprovadas",
    ],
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
          Iniciar consulta
        </Button>
      </div>
      <div className="command-hero">
        <div className="command-orb">
          <Sparkles size={23} />
        </div>
        <div>
          <h2>Encontre respostas no histórico</h2>
          <p>
            Consulte relatos de pacientes, detalhes das anamneses e recursos do
            espaço.
          </p>
        </div>
        <Button icon={Sparkles} onClick={openChat}>
          Abrir assistente <ArrowRight size={15} />
        </Button>
      </div>
      <ErrorBox error={state.error || demo.error} />
      <div className="stats">
        {cards.map(([label, key, Icon, tone, to, actionLabel]) => (
          <a
            className="stat-link"
            key={key}
            href={href ? href(to) : to}
            aria-label={actionLabel}
            onClick={(event) => {
              if (
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey ||
                event.button !== 0
              )
                return;
              event.preventDefault();
              go(to);
            }}
          >
            <Card className="stat">
              <span className={"stat-icon " + tone}>
                <Icon size={18} />
              </span>
              <p>{label}</p>
              <strong>{data?.counts[key] ?? "—"}</strong>
            </Card>
          </a>
        ))}
      </div>
      <Card className="panel activity-panel">
        <div className="panel-heading">
          <div>
            <h2>Volume de consultas</h2>
            <p>Últimos sete dias</p>
          </div>
          <span className="stat-icon mint">
            <BarChart3 size={17} />
          </span>
        </div>
        {data?.activity && (
          <div className="activity-chart">
            {data.activity.map(({ day, total }) => {
              const label = new Date(day + "T12:00:00").toLocaleDateString(
                "pt-BR",
                { weekday: "short" },
              );
              const max = Math.max(
                ...data.activity.map((point) => point.total),
                1,
              );
              return (
                <div
                  className="activity-point"
                  key={day}
                  aria-label={day + ": " + total + " consultas"}
                >
                  <div className="activity-track">
                    <span
                      className="activity-bar"
                      style={{
                        "--amount": Math.round((total / max) * 100) + "%",
                      }}
                    >
                      <small>{total}</small>
                    </span>
                  </div>
                  <span>{label}</span>
                </div>
              );
            })}
          </div>
        )}
      </Card>
      <section className="panel recent">
        <div className="panel-heading">
          <div>
            <h2>Consultas recentes</h2>
            <p>Últimos registros do espaço clínico.</p>
          </div>
          <PillLink onClick={() => go("/consultas")}>Ver todas</PillLink>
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

export function Visits({ call, go, base, initialStatus }) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState(() =>
    initialStatus && Object.hasOwn(statuses, initialStatus)
      ? initialStatus
      : "all",
  );
  const [patient, setPatient] = useState(null);
  const state = usePage(call, "/visits", {
    q: search,
    status: filter === "all" ? null : filter,
    patientId: patient?.id,
  });
  const visits = state.value?.items ?? [];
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
          <PatientPicker
            call={call}
            value={patient}
            onChange={setPatient}
            placeholder="Todos os pacientes"
            allowEmpty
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
          <VisitTable
            visits={visits}
            go={go}
            pdfBase={base}
            call={call}
            onDeleted={state.refresh}
          />
        )}
        <PageControls state={state} />
      </section>
    </div>
  );
}
