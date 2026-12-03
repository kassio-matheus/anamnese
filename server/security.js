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
};

function sessionValue(req, name) {
  const cookies = (req.headers.cookie ?? "").split(/;\s*/);
  const value = cookies
    .find((part) => part.startsWith(name + "="))
    ?.slice(name.length + 1);
  return /^[A-Za-z0-9_-]{43}$/.test(value ?? "") ? value : null;
}

async function sessionAccount(value) {
  if (!value) return null;
  const {
    rows: [user],
  } = await query(
    `SELECT a.id,a.name,s.expires_at AS "expiresAt", a.email LIKE '%@workspace.geminesis.invalid' AS demo
     FROM geminios.accounts a JOIN geminios.sessions s ON s.user_id=a.id
     WHERE s.token_hash=$1 AND s.expires_at>now()`,
    [hash(value)],
  );
  return user;
}

async function browserAccount(req) {
  const current = await sessionAccount(sessionValue(req, cookieName));
  if (current && !current.demo) return current;
  return (
    (await sessionAccount(sessionValue(req, "geminios_session"))) ?? current
  );
}

async function addSession(q, value, userId, days) {
  await q(
    "INSERT INTO geminios.sessions VALUES($1,$2,now()+$3*interval '1 day')",
    [hash(value), userId, days],
  );
}

function setBrowserCookie(res, value, days) {
  res.cookie(cookieName, value, { ...cookieOptions, maxAge: days * 86400000 });
}

async function accountWorkspace(q, user, preferredOrg) {
  const {
    rows: [org],
  } = await q(
    `SELECT o.id,o.name,o.kind FROM geminios.organizations o JOIN geminios.memberships m ON m.org_id=o.id
     WHERE m.user_id=$1 ORDER BY (o.id=$2::uuid) DESC NULLS LAST,o.created_at,o.id LIMIT 1`,
    [user.id, preferredOrg ?? null],
  );
  return org ? { ...org, demo: user.demo, userName: user.name } : null;
}

async function demoWorkspace(q, user, preferredDemo) {
  await q("SELECT pg_advisory_xact_lock(hashtextextended($1,901117))", [
    user.id,
  ]);
  const { rows: editions } = await q(
    "SELECT id FROM geminios.demo_datasets ORDER BY published_at DESC,id DESC LIMIT 2",
  );
  const edition = editions[0]?.id;
  const { rows } = await q(
    `SELECT o.id,o.name,o.kind,o.created_at AS "createdAt",e.dataset_id AS edition,
            i.org_id IS NOT NULL AS imported
     FROM geminios.memberships m JOIN geminios.organizations o ON o.id=m.org_id
     LEFT JOIN geminios.demo_workspace_editions e ON e.org_id=o.id AND e.user_id=m.user_id
     LEFT JOIN geminios.demo_data_imports i ON i.org_id=o.id
     WHERE m.user_id=$1 AND m.role='owner' ORDER BY o.created_at DESC,o.id`,
    [user.id],
  );
  let current = edition
    ? rows.find((item) => item.edition === edition)
    : rows[0];
  if (edition && !current) {
    current = rows.find((item) => !item.edition && !item.imported);
    if (!current && editions.length === 1)
      current = rows.find((item) => !item.edition && item.imported);
    if (!current) {
      const profile = { name: "Clínica Geminesis", kind: "clinic" };
      const id = await addOrg(q, user.id, profile);
      current = { id, ...profile, createdAt: new Date() };
      rows.unshift(current);
    }
    await q(
      "INSERT INTO geminios.demo_workspace_editions(user_id,dataset_id,org_id) VALUES($1,$2,$3)",
      [user.id, edition, current.id],
    );
  }
  if (!current) return null;
  const selected = rows.find((item) => item.id === preferredDemo) ?? current;
  return {
    id: selected.id,
    name: selected.name,
    kind: selected.kind,
    demo: true,
    demoSpaces: rows.map(({ id, createdAt }) => ({
      id,
      createdAt,
      current: id === current.id,
    })),
  };
}

const personalSessionDays = 90;
const renewalWindow = 30 * 86400000;
const accessLifetime = 30 * 60 * 1000;
export function issueWorkspaceAccess(email, orgId) {
  return seal(
    JSON.stringify({
      use: "geminesis-browser-access",
      id: randomUUID(),
      email: email.trim().toLowerCase(),
      orgId,
      expires: Date.now() + accessLifetime,
    }),
  );
}

async function redeemWorkspaceAccess(res, access, preferredOrg) {
  const invalid = () =>
    httpError(403, "Este link de acesso expirou ou já foi utilizado.");
  let grant;
  try {
    grant = JSON.parse(unseal(access));
  } catch {
    throw invalid();
  }
  if (
    grant.use !== "geminesis-browser-access" ||
    !Number.isFinite(grant.expires) ||
    grant.expires <= Date.now() ||
    grant.expires > Date.now() + accessLifetime
  )
    throw invalid();
  const value = token();
  const org = await transaction(async (q) => {
    const {
      rows: [user],
    } = await q(
      "SELECT id,name,false AS demo FROM geminios.accounts WHERE email=$1 AND email NOT LIKE '%@workspace.geminesis.invalid'",
      [grant.email],
    );
    if (!user) throw invalid();
    const workspace = await accountWorkspace(
      q,
      user,
      grant.orgId ?? preferredOrg,
    );
    if (!workspace || (grant.orgId && workspace.id !== grant.orgId))
      throw invalid();
    const { rowCount } = await q(
      "INSERT INTO geminios.redeemed_workspace_links VALUES($1,$2) ON CONFLICT DO NOTHING",
      [grant.id, new Date(grant.expires)],
    );
    if (!rowCount) throw invalid();
    await addSession(q, value, user.id, personalSessionDays);
    return workspace;
  });
  setBrowserCookie(res, value, personalSessionDays);
  return org;
}

export async function workspaceLink(user, orgId) {
  if (user.demo)
    throw httpError(
      403,
      "Abra sua clínica vinculada para gerar um link de acesso.",
    );
  const {
    rows: [account],
  } = await query("SELECT email FROM geminios.accounts WHERE id=$1", [user.id]);
  if (!account) throw httpError(404, "Conta não encontrada.");
  return issueWorkspaceAccess(account.email, orgId);
}

export async function openWorkspace(
  req,
  res,
  { access, preferredOrg, preferredDemo },
) {
  if (access) return redeemWorkspaceAccess(res, access, preferredOrg);
  const user = await browserAccount(req);
  if (user) {
    const org = user.demo
      ? await transaction((q) => demoWorkspace(q, user, preferredDemo))
      : await accountWorkspace(query, user, preferredOrg);
    if (org) {
      if (!user.demo) {
        const value = sessionValue(req, cookieName);
        const legacy = sessionValue(req, "geminios_session");
        const current = legacy ? await sessionAccount(value) : user;
        if (!current || current.id !== user.id) {
          const tokenValue = token();
          await addSession(query, tokenValue, user.id, personalSessionDays);
          setBrowserCookie(res, tokenValue, personalSessionDays);
        } else if (
          value &&
          current.expiresAt.getTime() - Date.now() < renewalWindow
        ) {
          const { rowCount } = await query(
            "UPDATE geminios.sessions SET expires_at=greatest(expires_at,now()+$2*interval '1 day') WHERE token_hash=$1 AND expires_at>now()",
            [hash(value), personalSessionDays],
          );
          if (rowCount) setBrowserCookie(res, value, personalSessionDays);
        }
        if (legacy)
          res.clearCookie("geminios_session", {
            httpOnly: true,
            secure: cookieOptions.secure,
            sameSite: "strict",
            path: "/",
          });
      }
      return org;
    }
  }
  const id = randomUUID();
  const value = token();
  const profile = { name: "Clínica Geminesis", kind: "clinic" };
  const workspace = await transaction(async (q) => {
    await q("INSERT INTO geminios.accounts VALUES($1,$2,$3,$4)", [
      id,
      profile.name,
      id + "@workspace.geminesis.invalid",
      "",
    ]);
    await addOrg(q, id, profile);
    await addSession(q, value, id, 365);
    return demoWorkspace(q, { id });
  });
  setBrowserCookie(res, value, 365);
  return workspace;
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
