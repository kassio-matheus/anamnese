import { patientAge } from "./patient-age";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import { usePage, PageControls } from "./pagination";
import { DetailInputs, profileLabels } from "./profile-fields";
import {
  CalendarDays,
  ChevronRight,
  FileText,
  Mail,
  MessageSquare,
  Mic,
  Pencil,
  Phone,
  Plus,
  Users,
} from "lucide-react";
import { useState } from "react";
import {
  Avatar,
  Button,
  date,
  Empty,
  ErrorBox,
  Loading,
  Modal,
  SearchBox,
  useLoad,
} from "./shared";
import { VisitTable } from "./dashboard";

const emptyPatient = {
  name: "",
  birthDate: "",
  email: "",
  phone: "",
  notes: "",
};
export function PatientForm({ initial, capture, call, close, onSave }) {
  const [baseline] = useState(initial);
  const [values, set] = useState({ ...emptyPatient, ...initial, ...capture });
  const fields = useLoad(() => call("/patient-fields"), [call], {
    resources: ["patients"],
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const update = ({ target }) =>
    set({ ...values, [target.name]: target.value });
  async function submit(event) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      let data = values;
      if (baseline?.id) {
        data = Object.fromEntries(
          Object.keys(emptyPatient)
            .filter((key) => values[key] !== (baseline[key] ?? ""))
            .map((key) => [key, values[key]]),
        );
        for (const group of ["details", "custom"]) {
          const changed = Object.entries(values[group] ?? {}).filter(
            ([key, value]) => value !== (baseline[group]?.[key] ?? ""),
          );
          if (changed.length) data[group] = Object.fromEntries(changed);
        }
        if (!Object.keys(data).length) {
          onSave(initial);
          return;
        }
      }
      const record = await call(
        "/patients" + (initial?.id ? "/" + initial.id : ""),
        {
          method: initial?.id ? "PATCH" : "POST",
          data,
        },
      );
      onSave(record);
    } catch (err) {
      setError(err.message);
    } finally {
      setPending(false);
    }
  }
  return (
    <Modal
      title={initial?.id ? "Editar paciente" : "Novo paciente"}
      subtitle={
        capture
          ? "Confira os dados identificados na transcrição antes de salvar."
          : "Dados de identificação, contato e informações do paciente."
      }
      close={close}
    >
      <form className="form-stack" onSubmit={submit}>
        <ErrorBox error={error} />
        <label>
          Nome completo
          <Input
            autoFocus
            required
            name="name"
            value={values.name}
            onChange={update}
            maxLength={160}
            placeholder="Nome do paciente"
          />
        </label>
        <div className="form-grid">
          <label>
            Data de nascimento
            <Input
              type="date"
              name="birthDate"
              value={values.birthDate}
              onChange={update}
            />
          </label>
          <label>
            Telefone
            <Input
              type="tel"
              name="phone"
              value={values.phone}
              onChange={update}
              maxLength={50}
              placeholder="(00) 00000-0000"
            />
          </label>
        </div>
        <label>
          E-mail
          <Input
            type="email"
            name="email"
            value={values.email}
            onChange={update}
            maxLength={200}
            placeholder="nome@exemplo.com"
          />
        </label>
        <label>
          Observações cadastrais
          <Textarea
            name="notes"
            value={values.notes}
            onChange={update}
            rows={3}
            maxLength={2000}
          />
        </label>
        <details className="detail-group">
          <summary>Informações adicionais</summary>
          <DetailInputs
            labels={profileLabels}
            values={values.details}
            onChange={(details) => set({ ...values, details })}
          />
        </details>
        {fields.value?.length > 0 && (
          <details className="detail-group" open>
            <summary>Campos personalizados</summary>
            <DetailInputs
              multiline
              labels={Object.fromEntries(
                fields.value.map((field) => [field.id, field.label]),
              )}
              values={values.custom}
              onChange={(custom) => set({ ...values, custom })}
            />
          </details>
        )}
        <div className="modal-actions">
          <Button type="button" onClick={close}>
            Cancelar
          </Button>
          <Button variant="primary" disabled={pending}>
            {pending ? "Salvando…" : "Salvar paciente"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function Patients({ call, go }) {
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState(false);
  const state = usePage(call, "/patients", { q: search });
  const visible = state.value?.items ?? [];
  return (
    <div className="page">
      <div className="page-heading">
        <div>
          <h1>Pacientes</h1>
          <p>Cadastros e histórico de consultas por paciente.</p>
        </div>
        <Button icon={Plus} variant="primary" onClick={() => setModal(true)}>
          Novo paciente
        </Button>
      </div>
      <ErrorBox error={state.error} />
      <section className="panel">
        <div className="table-tools">
          <SearchBox
            value={search}
            onChange={setSearch}
            placeholder="Nome, e-mail ou parte do telefone"
          />
        </div>
        {state.loading && !state.value ? (
          <Loading />
        ) : visible.length ? (
          <div className="table-wrap">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nome</TableHead>
                  <TableHead>Nascimento e idade</TableHead>
                  <TableHead>E-mail</TableHead>
                  <TableHead>Telefone</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell>
                      <div className="patient-row-name">
                        <button
                          className="icon-button patient-start"
                          title={"Iniciar consulta com " + item.name}
                          aria-label={"Iniciar consulta com " + item.name}
                          onClick={() =>
                            go("/consultas/nova?paciente=" + item.id)
                          }
                        >
                          <Mic size={17} />
                        </button>
                        <button
                          className="cell-button patient-cell"
                          onClick={() => go("/pacientes/" + item.id)}
                        >
                          <Avatar name={item.name} />
                          <strong>{item.name}</strong>
                        </button>
                      </div>
                    </TableCell>
                    <TableCell>
                      {date(item.birthDate)}
                      {item.birthDate && (
                        <small className="cell-age">
                          {patientAge(item.birthDate)}
                        </small>
                      )}
                    </TableCell>
                    <TableCell>{item.email || "—"}</TableCell>
                    <TableCell>{item.phone || "—"}</TableCell>
                    <TableCell>
                      <button
                        className="icon-button"
                        onClick={() => go("/pacientes/" + item.id)}
                        aria-label={"Abrir " + item.name}
                      >
                        <ChevronRight size={17} />
                      </button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <Empty
            icon={Users}
            title={search ? "Nenhum resultado" : "Nenhum paciente cadastrado"}
            text={
              search
                ? "Experimente outro termo de busca."
                : "Crie o primeiro cadastro para organizar as consultas."
            }
          />
        )}
        <PageControls state={state} />
      </section>
      {modal && (
        <PatientForm
          call={call}
          close={() => setModal(false)}
          onSave={(record) => go("/pacientes/" + record.id)}
        />
      )}
    </div>
  );
}

export function Patient({ call, id, go, openChat, base }) {
  const state = useLoad(() => call("/patients/" + id), [call, id], {
    resources: ["patients"],
  });
  const history = usePage(call, "/patients/" + id);
  const [edit, setEdit] = useState(false);
  const record = state.value?.patient;
  if (!record)
    return (
      <div className="page">
        {state.loading ? <Loading /> : <ErrorBox error={state.error} />}
      </div>
    );
  return (
    <div className="page">
      <div className="breadcrumb">
        <button onClick={() => go("/pacientes")}>Pacientes</button>
        <ChevronRight size={13} />
        {record.name}
      </div>
      <div className="page-heading">
        <div className="person-title">
          <Avatar name={record.name} size="lg" />
          <div>
            <h1>{record.name}</h1>
            <p>Cadastro e histórico do paciente</p>
          </div>
        </div>
        <div className="row-actions">
          <Button icon={MessageSquare} onClick={() => openChat(record)}>
            Buscar no histórico
          </Button>
          <Button
            icon={Mic}
            variant="primary"
            onClick={() => go("/consultas/nova?paciente=" + id)}
          >
            Nova consulta
          </Button>
        </div>
      </div>
      <div className="panel profile">
        <div className="panel-heading">
          <div>
            <h2>Dados cadastrais</h2>
          </div>
          <Button icon={Pencil} onClick={() => setEdit(true)}>
            Editar
          </Button>
        </div>
        <div className="profile-grid">
          {[
            ["Nascimento", date(record.birthDate), CalendarDays],
            ["Idade", patientAge(record.birthDate), CalendarDays],
            ["E-mail", record.email || "—", Mail],
            ["Telefone", record.phone || "—", Phone],
            ["Observações", record.notes || "—", FileText],
            ...Object.entries(profileLabels)
              .filter(([key]) => record.details?.[key])
              .map(([key, label]) => [label, record.details[key], FileText]),
            ...(record.fields ?? []).map(({ id, label }) => [
              label,
              record.custom?.[id] || "—",
              FileText,
            ]),
          ].map(([label, value, Icon]) => (
            <div key={label}>
              <Icon size={17} />
              <span>
                <small>{label}</small>
                <strong>{value}</strong>
              </span>
            </div>
          ))}
        </div>
      </div>
      <div className="panel profile">
        <div className="panel-heading">
          <div>
            <h2>Histórico de consultas</h2>
          </div>
        </div>
        <ErrorBox error={history.error} />
        {history.loading ? (
          <Loading />
        ) : (
          <VisitTable
            visits={history.value?.visits?.items ?? []}
            go={go}
            showPatient={false}
            pdfBase={base}
          />
        )}
        <PageControls
          state={{
            ...history,
            next: history.value?.visits?.next ? history.next : null,
          }}
        />
      </div>
      {edit && (
        <PatientForm
          initial={record}
          call={call}
          close={() => setEdit(false)}
          onSave={(patient) => {
            state.replace({
              ...state.value,
              patient: { ...record, ...patient },
            });
            setEdit(false);
          }}
        />
      )}
    </div>
  );
}
