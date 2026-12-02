import { z } from "zod";
import { profileLabels } from "./patient-details.js";
export const uuid = z.uuid();
export const string = (max = 160) => z.string().trim().min(1).max(max);
export const opt = (max) => z.string().trim().max(max).default("");
export const email = z.string().trim().toLowerCase().pipe(z.email().max(200));
export const orgDetails = z
  .object({
    legalName: z.string().trim().max(180),
    specialty: z.string().trim().max(100),
    taxId: z.string().trim().max(30),
    phone: z.string().trim().max(50),
    email: z.string().trim().max(200),
    address: z.string().trim().max(240),
    city: z.string().trim().max(100),
    region: z.string().trim().max(70),
  })
  .partial();
export const orgInput = z.object({
  name: string(),
  kind: z.enum([
    "clinic",
    "office",
    "hospital",
    "independent",
    "laboratory",
    "telehealth",
    "other",
  ]),
  details: orgDetails.optional(),
});
export const patientInput = z.object({
  name: string(),
  birthDate: z.union([z.iso.date(), z.literal("")]).default(""),
  email: z.union([email, z.literal("")]).default(""),
  phone: opt(50),
  notes: opt(2000),
  details: z
    .object(
      Object.fromEntries(
        Object.keys(profileLabels).map((name) => [
          name,
          z.string().trim().max(300),
        ]),
      ),
    )
    .partial()
    .optional(),
  custom: z.record(uuid, z.string().trim().max(2000)).optional(),
});

// Keep omitted fields absent when applying partial edits.
export function patientPatch(value) {
  const parsed = patientInput.partial().parse(value);
  return Object.fromEntries(
    Object.entries(parsed).filter(([key]) => Object.hasOwn(value, key)),
  );
}
