import { useEffect, useState } from "react";
import { Check, ChevronLeft, ChevronRight, ChevronsUpDown } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Button, ErrorBox, Loading } from "./shared";
import { useWorkspaceRevision } from "./workspace-sync";

export function usePage(call, endpoint, filters = {}) {
  const revision = useWorkspaceRevision(
    endpoint === "/patients"
      ? ["patients"]
      : endpoint.startsWith("/patients/")
        ? ["patients", "visits"]
        : endpoint === "/visits"
          ? ["visits"]
          : [],
  );
  const key = JSON.stringify(filters);
  const [trail, setTrail] = useState({ key, cursors: [null] });
  const cursors = trail.key === key ? trail.cursors : [null];
  const cursor = cursors.at(-1);
  const [result, setResult] = useState({});
  const [version, refresh] = useState(0);
  const identity = endpoint + key + (cursor ?? "") + ":" + version;
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams(
      Object.entries(JSON.parse(key)).filter(([, v]) => v !== "" && v != null),
    );
    if (cursor) params.set("cursor", cursor);
    const timer = setTimeout(
      async () => {
        try {
          const value = await call(endpoint + "?" + params, {
            signal: controller.signal,
          });
          if (!controller.signal.aborted)
            setResult({ identity, value, error: "" });
        } catch (e) {
          if (!controller.signal.aborted)
            setResult({ identity, error: e.message });
        }
      },
      JSON.parse(key).q ? 240 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [call, endpoint, key, cursor, identity, revision]);
  const current = result.identity === identity ? result : {};
  const continuation = current.value?.next ?? current.value?.visits?.next;
  return {
    value: current.value,
    error: current.error,
    loading: !current.value && !current.error,
    page: cursors.length,
    previous:
      cursors.length > 1
        ? () => setTrail({ key, cursors: cursors.slice(0, -1) })
        : null,
    next: continuation
      ? () => setTrail({ key, cursors: [...cursors, continuation] })
      : null,
    refresh: () => refresh((number) => number + 1),
  };
}

export function PageControls({ state }) {
  return (
    <div className="page-controls">
      <Button
        type="button"
        icon={ChevronLeft}
        disabled={!state.previous}
        onClick={state.previous}
      >
        Anterior
      </Button>
      <span>Página {state.page}</span>
      <Button type="button" disabled={!state.next} onClick={state.next}>
        Próxima <ChevronRight size={15} />
      </Button>
    </div>
  );
}

export function PatientPicker({
  call,
  value,
  onChange,
  placeholder = "Selecionar paciente",
  allowEmpty = false,
  disabled = false,
}) {
  const [open, setOpen] = useState(false);
  const [q, setQuery] = useState("");
  const state = usePage(open ? call : idle, "/patients", { q, limit: 15 });
  function select(record) {
    onChange(record);
    setOpen(false);
    setQuery("");
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          role="combobox"
          aria-label={placeholder}
          aria-expanded={open}
          disabled={disabled}
          className="patient-picker"
        >
          <span>{value?.name || placeholder}</span>
          <ChevronsUpDown size={15} />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="patient-popover">
        <Command shouldFilter={false}>
          <CommandInput
            placeholder="Nome, e-mail ou parte do telefone"
            value={q}
            onValueChange={setQuery}
          />
          <CommandList>
            {state.loading ? (
              <Loading />
            ) : state.error ? (
              <ErrorBox error={state.error} />
            ) : (
              <>
                {allowEmpty && (
                  <CommandGroup>
                    <CommandItem
                      value="todos-os-pacientes"
                      onSelect={() => select(null)}
                    >
                      Todos os pacientes
                    </CommandItem>
                  </CommandGroup>
                )}
                {!state.value?.items.length && (
                  <div className="picker-empty">
                    Nenhum paciente encontrado.
                  </div>
                )}
                <CommandGroup>
                  {state.value?.items.map((record) => (
                    <CommandItem
                      key={record.id}
                      value={record.id}
                      onSelect={() => select(record)}
                    >
                      <span>{record.name}</span>
                      <small>
                        {record.email || record.phone || record.birthDate}
                      </small>
                      {record.id === value?.id && <Check size={15} />}
                    </CommandItem>
                  ))}
                </CommandGroup>
              </>
            )}
          </CommandList>
        </Command>
        <PageControls state={state} />
      </PopoverContent>
    </Popover>
  );
}
const idle = () => Promise.resolve({ items: [], next: null });
