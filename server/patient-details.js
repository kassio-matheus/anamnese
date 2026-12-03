import { query, transaction } from "./db.js";
import { patient, writePatient } from "./crm.js";
import { httpError } from "./security.js";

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

export async function fieldsFor(orgId) {
  const { rows } = await query(
    "SELECT id,label,prompt FROM geminios.patient_fields WHERE org_id=$1 ORDER BY label,id LIMIT 50",
    [orgId],
  );
  return rows;
}

export async function detailedPatient(orgId, id) {
  const [
    record,
    {
      rows: [extra],
    },
    fields,
  ] = await Promise.all([
    patient(orgId, id),
    query(
      "SELECT details,custom_values FROM geminios.patient_details WHERE org_id=$1 AND patient_id=$2",
      [orgId, id],
    ),
    fieldsFor(orgId),
  ]);
  return {
    ...record,
    details: extra?.details ?? {},
    custom: extra?.custom_values ?? {},
    fields,
  };
}

export async function savePatient(orgId, input, id) {
  if (input.custom && Object.keys(input.custom).length) {
    const allowed = new Set((await fieldsFor(orgId)).map((field) => field.id));
    if (Object.keys(input.custom).some((key) => !allowed.has(key)))
      throw httpError(422, "Campo personalizado inválido.");
  }
  const record = await writePatient(orgId, input, id);
  const profile = await transaction(async (q) => {
    const { rows: [saved] } = await q(
      `INSERT INTO geminios.patient_details(org_id,patient_id,details,custom_values) VALUES($1,$2,$3,$4)
    ON CONFLICT(org_id,patient_id) DO UPDATE SET details=geminios.patient_details.details || EXCLUDED.details,
    custom_values=geminios.patient_details.custom_values || EXCLUDED.custom_values
    RETURNING details,custom_values AS custom`,
      [orgId, record.id, input.details ?? {}, input.custom ?? {}],
    );
    if (id && input.name !== undefined)
      await q(
        "UPDATE geminios.visits SET patient_name=$3 WHERE org_id=$1 AND patient_id=$2 AND patient_name IS DISTINCT FROM $3",
        [orgId, id, record.name],
      );
    return saved;
  });
  return {
    ...record,
    ...profile,
  };
}
