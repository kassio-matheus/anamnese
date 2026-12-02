import { useId, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Input } from "@/components/ui/input";

export function PasswordField({ label, mismatch, ...props }) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const toggle = (visible ? "Ocultar " : "Mostrar ") + label.toLowerCase();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="password-input">
        <Input
          {...props}
          id={id}
          type={visible ? "text" : "password"}
          required
          minLength={12}
          maxLength={128}
          aria-invalid={mismatch || undefined}
          aria-describedby={mismatch ? id + "-erro" : undefined}
        />
        <button
          type="button"
          className="password-toggle"
          onClick={() => setVisible(!visible)}
          aria-label={toggle}
          title={toggle}
          aria-pressed={visible}
          aria-controls={id}
        >
          {visible ? <EyeOff size={17} /> : <Eye size={17} />}
        </button>
      </div>
      {mismatch && (
        <small id={id + "-erro"} className="field-error" role="alert">
          Senhas incompatíveis
        </small>
      )}
    </div>
  );
}
