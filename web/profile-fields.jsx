import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";

export const profileLabels = {
  preferredName: "Nome preferido",
  occupation: "Profissão",
  address: "Endereço",
  household: "Com quem mora",
  emergencyName: "Contato de emergência",
  emergencyPhone: "Telefone de emergência",
  pronouns: "Pronomes",
  insurance: "Convênio",
};
export const orgLabels = {
  legalName: "Razão social",
  specialty: "Especialidade ou área de atuação",
  taxId: "CNPJ ou registro profissional",
  phone: "Telefone",
  email: "E-mail institucional",
  address: "Endereço",
  city: "Cidade",
  region: "Estado / Região",
};

export function DetailInputs({ labels, values, onChange, multiline = false }) {
  const Field = multiline ? Textarea : Input;
  return (
    <div className="form-grid">
      {Object.entries(labels).map(([key, label]) => (
        <label key={key}>
          {label}
          <Field
            value={values?.[key] ?? ""}
            maxLength={multiline ? 2000 : key === "address" ? 240 : 100}
            onChange={(e) => onChange({ ...values, [key]: e.target.value })}
          />
        </label>
      ))}
    </div>
  );
}
