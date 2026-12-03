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
const publicCookieName = "geminesis_public_workspace";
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
  const legacy = await sessionAccount(sessionValue(req, "geminios_session"));
  if (legacy && !legacy.demo) return legacy;
  return (
    (await sessionAccount(sessionValue(req, publicCookieName))) ??
    legacy ??
    current
  );
}

async function addSession(q, value, userId, days) {
  await q(
    `INSERT INTO geminios.sessions(token_hash,user_id,expires_at)
     VALUES($1,$2,now()+$3*interval '1 day')`,
    [hash(value), userId, days],
  );
}

const demoProfile = { name: "Clínica Geminesis", kind: "clinic" };

async function createDemoAccount(q) {
  const id = randomUUID();
  await q("INSERT INTO geminios.accounts VALUES($1,$2,$3,$4)", [
    id,
    demoProfile.name,
    id + "@workspace.geminesis.invalid",
    "",
  ]);
  return { id, demo: true };
}

function setBrowserCookie(res, value, days, name = cookieName) {
  res.cookie(name, value, { ...cookieOptions, maxAge: days * 86400000 });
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

async function publicDemoWorkspace(q) {
  const lookup = async () => {
    const {
      rows: [record],
    } = await q(
      "SELECT org_id FROM geminios.public_demo_workspace WHERE singleton",
    );
    return record?.org_id;
  };
  const existing = await lookup();
  if (existing) return existing;

  await q("SELECT pg_advisory_xact_lock(901118)");
  const concurrent = await lookup();
  if (concurrent) return concurrent;

  const owner = await createDemoAccount(q);
  const id = await addOrg(q, owner.id, demoProfile);
  await q("INSERT INTO geminios.public_demo_workspace(org_id) VALUES($1)", [
    id,
  ]);
  await q(
    `INSERT INTO geminios.demo_workspace_editions(user_id,dataset_id,org_id)
     SELECT $1,id,$2 FROM geminios.demo_datasets ORDER BY published_at DESC,id DESC LIMIT 1`,
    [owner.id, id],
  );
  return id;
}

async function demoWorkspace(q, user, preferredDemo) {
  const sharedId = await publicDemoWorkspace(q);
  await q(
    `INSERT INTO geminios.memberships(org_id,user_id,role) VALUES($1,$2,'clinician')
     ON CONFLICT DO NOTHING`,
    [sharedId, user.id],
  );
  const { rows } = await q(
    `SELECT o.id,o.name,o.kind,o.created_at AS "createdAt",m.role
     FROM geminios.memberships m JOIN geminios.organizations o ON o.id=m.org_id
     WHERE m.user_id=$1 ORDER BY (o.id=$2) DESC,o.created_at DESC,o.id`,
    [user.id, sharedId],
  );
  const selected = rows.find((item) => item.id === preferredDemo) ?? rows[0];
  return {
    id: selected.id,
    name: selected.name,
    kind: selected.kind,
    demo: true,
    publicDemo: selected.id === sharedId,
    demoSpaces: rows.map(({ id, name, createdAt, role }) => ({
      id,
      name,
      createdAt,
      current: id === sharedId,
      shared: id !== sharedId && role !== "owner",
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

async function redeemWorkspaceAccess(req, res, access, preferredOrg) {
  const invalid = () =>
    httpError(403, "Este link de acesso expirou ou já foi utilizado.");
  let grant;
  try {
    grant = JSON.parse(unseal(access));
  } catch {
    throw invalid();
  }
  if (
    !["geminesis-browser-access", "geminesis-demo-access"].includes(
      grant?.use,
    ) ||
    !Number.isFinite(grant.expires) ||
    grant.expires <= Date.now() ||
    grant.expires > Date.now() + accessLifetime
  )
    throw invalid();
  if (grant.use === "geminesis-demo-access") {
    const visitor = await browserAccount(req);
    if (visitor && !visitor.demo)
      throw httpError(
        409,
        "Abra o link de demonstração em outro navegador ou em uma janela anônima.",
      );
    const value = token();
    const workspace = await transaction(async (q) => {
      const { rowCount } = await q(
        `SELECT 1 FROM geminios.memberships m JOIN geminios.accounts a ON a.id=m.user_id
         WHERE m.org_id=$1 AND m.user_id=$2 AND m.role='owner'
           AND a.email LIKE '%@workspace.geminesis.invalid'`,
        [grant.orgId, grant.issuedBy],
      );
      if (!rowCount) throw invalid();
      const claimed = await q(
        "INSERT INTO geminios.redeemed_workspace_links VALUES($1,$2) ON CONFLICT DO NOTHING",
        [grant.id, new Date(grant.expires)],
      );
      if (!claimed.rowCount) throw invalid();
      const user = visitor ?? (await createDemoAccount(q));
      await q(
        "INSERT INTO geminios.memberships(org_id,user_id,role) VALUES($1,$2,'clinician') ON CONFLICT DO NOTHING",
        [grant.orgId, user.id],
      );
      const selected = await demoWorkspace(q, user, grant.orgId);
      if (!selected || selected.id !== grant.orgId) throw invalid();
      if (!visitor) await addSession(q, value, user.id, 365);
      return selected;
    });
    if (!visitor) setBrowserCookie(res, value, 365);
    return workspace;
  }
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

export async function workspaceLink(req, orgId) {
  const user = req.user;
  if (user.demo) {
    if (req.org.role !== "owner")
      throw httpError(
        403,
        "Peça a quem criou este espaço para gerar outro link.",
      );
    return seal(
      JSON.stringify({
        use: "geminesis-demo-access",
        id: randomUUID(),
        issuedBy: user.id,
        orgId,
        expires: Date.now() + accessLifetime,
      }),
    );
  }
  const {
    rows: [account],
  } = await query("SELECT email FROM geminios.accounts WHERE id=$1", [user.id]);
  if (!account) throw httpError(404, "Conta não encontrada.");
  return issueWorkspaceAccess(account.email, orgId);
}

export async function openWorkspace(
  req,
  res,
  { access, preferredOrg, preferredDemo, publicDemo = false },
) {
  if (access) return redeemWorkspaceAccess(req, res, access, preferredOrg);
  const normal = await browserAccount(req);
  const user =
    publicDemo && normal && !normal.demo
      ? await sessionAccount(sessionValue(req, publicCookieName))
      : normal;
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
  const value = token();
  const workspace = await transaction(async (q) => {
    const visitor = await createDemoAccount(q);
    await addSession(q, value, visitor.id, 365);
    return demoWorkspace(q, visitor);
  });
  setBrowserCookie(
    res,
    value,
    365,
    publicDemo && normal && !normal.demo ? publicCookieName : cookieName,
  );
  return workspace;
}

export async function account(req, res, next) {
  let user = await browserAccount(req);
  if (
    user &&
    !user.demo &&
    sessionValue(req, publicCookieName) &&
    /^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(req.params.orgId ?? "")
  ) {
    const { rowCount } = await query(
      "SELECT 1 FROM geminios.public_demo_workspace WHERE org_id=$1",
      [req.params.orgId],
    );
    if (rowCount)
      user =
        (await sessionAccount(sessionValue(req, publicCookieName))) ?? user;
  }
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
    `SELECT o.*,m.role,EXISTS(SELECT 1 FROM geminios.public_demo_workspace d WHERE d.org_id=o.id) AS "publicDemo"
     FROM geminios.organizations o JOIN geminios.memberships m ON m.org_id=o.id
     WHERE o.id=$1 AND m.user_id=$2`,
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
