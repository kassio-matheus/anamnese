import { randomUUID } from "node:crypto";
import pg from "pg";

export const db = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 12,
});
export const query = (sql, values) => db.query(sql, values);
export async function transaction(action) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await action((sql, values) => client.query(sql, values));
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export const initialize = () =>
  transaction(async (q) => {
    await q("SELECT pg_advisory_xact_lock(901114)");
    await q(`
    CREATE SCHEMA IF NOT EXISTS geminios;
    CREATE TABLE IF NOT EXISTS geminios.accounts (
      id uuid PRIMARY KEY, name text NOT NULL, email text UNIQUE NOT NULL, password text NOT NULL
    );
    CREATE TABLE IF NOT EXISTS geminios.organizations (
      id uuid PRIMARY KEY, name text NOT NULL, kind text NOT NULL,
      ai_key text, ai_model text NOT NULL DEFAULT 'gpt-4.1-mini', created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS geminios.memberships (
      org_id uuid REFERENCES geminios.organizations NOT NULL,
      user_id uuid REFERENCES geminios.accounts NOT NULL,
      role text NOT NULL CHECK (role IN ('owner','clinician')),
      PRIMARY KEY (org_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS geminios.sessions (
      token_hash text PRIMARY KEY, user_id uuid REFERENCES geminios.accounts NOT NULL, expires_at timestamptz NOT NULL
    );
    CREATE TABLE IF NOT EXISTS geminios.invites (
      token_hash text PRIMARY KEY, org_id uuid REFERENCES geminios.organizations NOT NULL,
      expires_at timestamptz NOT NULL, used_at timestamptz
    );
    CREATE TABLE IF NOT EXISTS geminios.visits (
      id uuid PRIMARY KEY, org_id uuid REFERENCES geminios.organizations NOT NULL,
      patient_id uuid NOT NULL, title text NOT NULL, created_by uuid REFERENCES geminios.accounts NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(), consent_at timestamptz NOT NULL,
      mode text NOT NULL, duration numeric NOT NULL DEFAULT 0,
      status text NOT NULL CHECK (status IN ('queued','processing','failed','draft','approved')),
      error text, lease uuid, lease_until timestamptz, attempts int NOT NULL DEFAULT 0,
      transcript jsonb, speakers jsonb NOT NULL DEFAULT '{}', note jsonb, captured jsonb,
      revision int NOT NULL DEFAULT 0, approved_at timestamptz, approved_by uuid REFERENCES geminios.accounts
    );
    CREATE INDEX IF NOT EXISTS visits_org_date ON geminios.visits (org_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS geminios.visit_pdfs (
      visit_id uuid PRIMARY KEY REFERENCES geminios.visits(id) ON DELETE CASCADE,
      data bytea NOT NULL CHECK (octet_length(data) > 0),
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS geminios.visit_pdf_accesses (
      visit_id uuid NOT NULL REFERENCES geminios.visit_pdfs(visit_id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES geminios.accounts(id),
      accessed_at timestamptz NOT NULL DEFAULT clock_timestamp()
    );
    CREATE TABLE IF NOT EXISTS geminios.audio (
      visit_id uuid PRIMARY KEY REFERENCES geminios.visits ON DELETE CASCADE, mime text NOT NULL, data bytea NOT NULL
    );
    CREATE TABLE IF NOT EXISTS geminios.sources (
      visit_id uuid REFERENCES geminios.visits ON DELETE CASCADE, source_id text NOT NULL, kind text NOT NULL,
      body text NOT NULL, starts_at numeric, embedding real[], PRIMARY KEY (visit_id, source_id)
    );
    CREATE INDEX IF NOT EXISTS sources_search ON geminios.sources USING gin (to_tsvector('portuguese', body));
  `);
  });

export async function addOrg(q, userId, { name, kind }) {
  const id = randomUUID();
  await q("INSERT INTO geminios.organizations(id,name,kind) VALUES($1,$2,$3)", [
    id,
    name,
    kind,
  ]);
  await q("INSERT INTO geminios.memberships VALUES($1,$2,'owner')", [
    id,
    userId,
  ]);
  return id;
}
