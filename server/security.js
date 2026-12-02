import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { addOrg, query, transaction } from "./db.js";

const token = () => randomBytes(32).toString("base64url");
const hash = (value) => createHash("sha256").update(value).digest("hex");
export const httpError = (status, message) =>
  Object.assign(new Error(message), { status });
function encryptionKey() {
  const key = process.env.APP_ENCRYPTION_KEY;
  if (!key || !/^[a-f0-9]{64}$/i.test(key))
    throw new Error(
      "APP_ENCRYPTION_KEY deve conter 64 caracteres hexadecimais.",
    );
  return Buffer.from(key, "hex");
}
export function seal(value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data]
    .map((part) => part.toString("base64url"))
    .join(".");
}
export function unseal(value) {
  const [iv, tag, data] = value
    .split(".")
    .map((part) => Buffer.from(part, "base64url"));
  const cipher = createDecipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAuthTag(tag);
  return Buffer.concat([cipher.update(data), cipher.final()]).toString("utf8");
}

const cookieName = "geminesis_workspace";
const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "strict",
  path: "/",
  maxAge: 365 * 86400000,
};

async function browserAccount(req) {
  const value = req.headers.cookie?.match(
    /(?:^|;\s*)geminesis_workspace=([A-Za-z0-9_-]{43})(?:;|$)/,
  )?.[1];
  if (!value) return null;
  const {
    rows: [user],
  } = await query(
    "SELECT a.id,a.name FROM geminios.accounts a JOIN geminios.sessions s ON s.user_id=a.id WHERE s.token_hash=$1 AND s.expires_at>now() AND a.email LIKE '%@workspace.geminesis.invalid'",
    [hash(value)],
  );
  return user;
}

export async function openWorkspace(req, res) {
  const user = await browserAccount(req);
  if (user) {
    const {
      rows: [org],
    } = await query(
      "SELECT o.id,o.name,o.kind FROM geminios.organizations o JOIN geminios.memberships m ON m.org_id=o.id WHERE m.user_id=$1",
      [user.id],
    );
    if (org) return org;
  }
  const id = randomUUID();
  const value = token();
  const profile = { name: "Clínica Geminesis", kind: "clinic" };
  const orgId = await transaction(async (q) => {
    await q("INSERT INTO geminios.accounts VALUES($1,$2,$3,$4)", [
      id,
      profile.name,
      id + "@workspace.geminesis.invalid",
      "",
    ]);
    const orgId = await addOrg(q, id, profile);
    await q(
      "INSERT INTO geminios.sessions VALUES($1,$2,now()+interval '365 days')",
      [hash(value), id],
    );
    return orgId;
  });
  res.cookie(cookieName, value, cookieOptions);
  return { id: orgId, ...profile };
}

export async function account(req, res, next) {
  const user = await browserAccount(req);
  if (!user) throw httpError(401, "Recarregue a página para abrir seu espaço.");
  req.user = user;
  next();
}
export async function organization(req, res, next) {
  if (!/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(req.params.orgId))
    throw httpError(404, "Espaço não encontrado.");
  const {
    rows: [org],
  } = await query(
    "SELECT o.*,m.role FROM geminios.organizations o JOIN geminios.memberships m ON m.org_id=o.id WHERE o.id=$1 AND m.user_id=$2",
    [req.params.orgId, req.user.id],
  );
  if (!org) throw httpError(404, "Espaço não encontrado.");
  req.org = org;
  next();
}
export function owner(req, res, next) {
  if (req.org.role !== "owner")
    throw httpError(
      403,
      "Somente administradores podem alterar esta configuração.",
    );
  next();
}
