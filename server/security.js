import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import { query } from "./db.js";

const scrypt = promisify(scryptCallback);
export const token = () => randomBytes(32).toString("base64url");
export const hash = (value) => createHash("sha256").update(value).digest("hex");
export const safeEqual = (left, right) =>
  timingSafeEqual(Buffer.from(hash(left)), Buffer.from(hash(right)));
export const httpError = (status, message) =>
  Object.assign(new Error(message), { status });
export async function passwordHash(
  password,
  salt = randomBytes(16).toString("hex"),
) {
  return salt + ":" + (await scrypt(password, salt, 64)).toString("hex");
}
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

const cookieName = "geminios_session";
const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "strict",
  path: "/",
};
export function sessionCookie(req) {
  return req.headers.cookie?.match(
    /(?:^|;\s*)geminios_session=([A-Za-z0-9_-]{43})(?:;|$)/,
  )?.[1];
}
export async function setSession(res, userId) {
  const value = token();
  await query(
    "INSERT INTO geminios.sessions VALUES($1,$2,now()+interval '7 days')",
    [hash(value), userId],
  );
  res.cookie(cookieName, value, { ...cookieOptions, maxAge: 7 * 86400000 });
}
export async function clearSession(req, res) {
  const value = sessionCookie(req);
  if (value)
    await query("DELETE FROM geminios.sessions WHERE token_hash=$1", [
      hash(value),
    ]);
  res.clearCookie(cookieName, cookieOptions);
}
export async function account(req, res, next) {
  const value = sessionCookie(req);
  if (!value) throw httpError(401, "Entre para acessar o espaço.");
  const {
    rows: [user],
  } = await query(
    "SELECT a.id,a.name,a.email FROM geminios.accounts a JOIN geminios.sessions s ON s.user_id=a.id WHERE s.token_hash=$1 AND s.expires_at>now()",
    [hash(value)],
  );
  if (!user) throw httpError(401, "Sua sessão expirou.");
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
