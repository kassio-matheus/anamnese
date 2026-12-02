import { Check } from "lucide-react";

export function CheckField({ children, ...props }) {
  return (
    <label className="check-field">
      <input type="checkbox" {...props} />
      <span className="check-indicator" aria-hidden="true">
        <Check size={13} strokeWidth={3} />
      </span>
      <span>{children}</span>
    </label>
  );
}
