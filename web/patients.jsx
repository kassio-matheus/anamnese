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
  const [values, set] = useState({ ...emptyPatient, ...initial, ...capture });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const update = ({ target }) =>
    set({ ...values, [target.name]: target.value });
  async function submit(event) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const record = await call(
        "/patients" + (initial?.id ? "/" + initial.id : ""),
        {
          method: initial?.id ? "PATCH" : "POST",
          data: values,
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
          : "O cadastro será salvo no Twenty."
      }
      close={close}
    >
      <form className="form-stack" onSubmit={submit}>
        <ErrorBox error={error} />
        <label>
          Nome completo
          <input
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
            <input
              type="date"
              name="birthDate"
              value={values.birthDate}
              onChange={update}
            />
          </label>
          <label>
            Telefone
            <input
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
          <input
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
          <textarea
            name="notes"
            value={values.notes}
            onChange={update}
            rows={3}
            maxLength={2000}
          />
        </label>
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
  const state = useLoad(() => call("/patients"), [call]);
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState(false);
  const normalized = (str) =>
    str.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const visible = (state.value || []).filter((p) =>
    normalized([p.name, p.email, p.phone].join(" ")).includes(
      normalized(search),
    ),
  );
  return (
    <div className="page">
      <div className="page-heading">
        <div>
          <h1>Pacientes</h1>
          <p>Cadastros no Twenty e histórico de consultas por paciente.</p>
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
            placeholder="Buscar por nome, e-mail ou telefone"
          />
        </div>
        {state.loading && !state.value ? (
          <Loading />
        ) : visible.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Nome</th>
                  <th>Nascimento</th>
                  <th>E-mail</th>
                  <th>Telefone</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {visible.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <button
                        className="cell-button patient-cell"
                        onClick={() => go("/pacientes/" + item.id)}
                      >
                        <Avatar name={item.name} />
                        <strong>{item.name}</strong>
                      </button>
                    </td>
                    <td>{date(item.birthDate)}</td>
                    <td>{item.email || "—"}</td>
                    <td>{item.phone || "—"}</td>
                    <td>
                      <button
                        className="icon-button"
                        onClick={() => go("/pacientes/" + item.id)}
                        aria-label={"Abrir " + item.name}
                      >
                        <ChevronRight size={17} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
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
  const state = useLoad(() => call("/patients/" + id), [call, id]);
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
            ["E-mail", record.email || "—", Mail],
            ["Telefone", record.phone || "—", Phone],
            ["Observações", record.notes || "—", FileText],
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
        <VisitTable
          visits={state.value.visits}
          go={go}
          showPatient={false}
          pdfBase={base}
        />
      </div>
      {edit && (
        <PatientForm
          initial={record}
          call={call}
          close={() => setEdit(false)}
          onSave={(patient) => {
            state.replace({ ...state.value, patient });
            setEdit(false);
          }}
        />
      )}
    </div>
  );
}
