import { randomUUID } from "node:crypto";
import pg from "pg";
import { defaultModel } from "./clinical.js";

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
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM information_schema.columns WHERE table_schema='geminios' AND table_name='organizations'
        AND column_name='ai_model' AND column_default NOT LIKE '%${defaultModel}%'
      ) THEN
        UPDATE geminios.organizations SET ai_model='${defaultModel}'
          WHERE ai_model IN ('gpt-4.1-mini','gpt-4o-mini','gpt-5.4-mini');
        ALTER TABLE geminios.organizations ALTER COLUMN ai_model SET DEFAULT '${defaultModel}';
      END IF;
    END $$;
    CREATE TABLE IF NOT EXISTS geminios.memberships (
      org_id uuid REFERENCES geminios.organizations NOT NULL,
      user_id uuid REFERENCES geminios.accounts NOT NULL,
      role text NOT NULL CHECK (role IN ('owner','clinician')),
      PRIMARY KEY (org_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS geminios.sessions (
      token_hash text PRIMARY KEY, user_id uuid REFERENCES geminios.accounts NOT NULL, expires_at timestamptz NOT NULL
    );
    ALTER TABLE geminios.sessions ADD COLUMN IF NOT EXISTS demo_workspace_id uuid;
    CREATE TABLE IF NOT EXISTS geminios.redeemed_workspace_links (
      id uuid PRIMARY KEY, expires_at timestamptz NOT NULL
    );
    CREATE TABLE IF NOT EXISTS geminios.demo_datasets (
      id uuid PRIMARY KEY, patients jsonb NOT NULL, fields jsonb NOT NULL,
      profiles jsonb NOT NULL, visits jsonb NOT NULL, sources jsonb NOT NULL
    );
    ALTER TABLE geminios.demo_datasets ADD COLUMN IF NOT EXISTS published_at timestamptz NOT NULL DEFAULT clock_timestamp();
    CREATE TABLE IF NOT EXISTS geminios.demo_workspace_editions (
      user_id uuid REFERENCES geminios.accounts ON DELETE CASCADE,
      dataset_id uuid REFERENCES geminios.demo_datasets NOT NULL,
      org_id uuid NOT NULL UNIQUE REFERENCES geminios.organizations ON DELETE CASCADE,
      PRIMARY KEY(user_id,dataset_id)
    );
    CREATE TABLE IF NOT EXISTS geminios.demo_dataset_audio (
      dataset_id uuid REFERENCES geminios.demo_datasets ON DELETE CASCADE,
      visit_id uuid, mime text NOT NULL, data bytea NOT NULL,
      PRIMARY KEY(dataset_id,visit_id)
    );
    CREATE TABLE IF NOT EXISTS geminios.public_demo_workspace (
      singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
      org_id uuid UNIQUE NOT NULL REFERENCES geminios.organizations
    );
    CREATE TABLE IF NOT EXISTS geminios.demo_data_imports (
      org_id uuid PRIMARY KEY REFERENCES geminios.organizations ON DELETE CASCADE,
      first_visit uuid
    );
    CREATE TABLE IF NOT EXISTS geminios.chat_threads (
      id uuid PRIMARY KEY, org_id uuid NOT NULL, user_id uuid NOT NULL,
      FOREIGN KEY(org_id,user_id) REFERENCES geminios.memberships ON DELETE CASCADE,
      title text NOT NULL, patient_id uuid, patient_name text,
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      pending_request uuid, pending_until timestamptz
    );
    CREATE INDEX IF NOT EXISTS chat_threads_recent ON geminios.chat_threads(org_id,user_id,updated_at DESC,id DESC);
    CREATE TABLE IF NOT EXISTS geminios.chat_turns (
      thread_id uuid REFERENCES geminios.chat_threads ON DELETE CASCADE,
      id uuid NOT NULL, position bigint GENERATED ALWAYS AS IDENTITY,
      question text NOT NULL, reply jsonb NOT NULL, uploaded jsonb NOT NULL DEFAULT '[]',
      attachment_context text NOT NULL DEFAULT '',
      PRIMARY KEY(thread_id,id)
    );
    CREATE INDEX IF NOT EXISTS chat_turns_position ON geminios.chat_turns(thread_id,position DESC);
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
    CREATE TABLE IF NOT EXISTS geminios.visit_voice_samples (
      visit_id uuid REFERENCES geminios.visits ON DELETE CASCADE,
      role text NOT NULL CHECK (role IN ('profissional','paciente')),
      mime text NOT NULL, data bytea NOT NULL,
      PRIMARY KEY(visit_id,role)
    );
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname='visit_voice_samples_supported_roles'
        AND conrelid='geminios.visit_voice_samples'::regclass
      ) THEN
        ALTER TABLE geminios.visit_voice_samples DROP CONSTRAINT IF EXISTS visit_voice_samples_role_check;
        ALTER TABLE geminios.visit_voice_samples ADD CONSTRAINT visit_voice_samples_supported_roles
          CHECK (role IN ('profissional','paciente','acompanhante'));
      END IF;
    END $$;
    CREATE TABLE IF NOT EXISTS geminios.sources (
      visit_id uuid REFERENCES geminios.visits ON DELETE CASCADE, source_id text NOT NULL, kind text NOT NULL,
      body text NOT NULL, starts_at numeric, embedding real[], PRIMARY KEY (visit_id, source_id)
    );
    CREATE EXTENSION IF NOT EXISTS pg_trgm;
    ALTER TABLE geminios.organizations ADD COLUMN IF NOT EXISTS details jsonb NOT NULL DEFAULT '{}';
    ALTER TABLE geminios.visits ADD COLUMN IF NOT EXISTS speaker_overrides jsonb NOT NULL DEFAULT '{}';
    ALTER TABLE geminios.visits ADD COLUMN IF NOT EXISTS excluded_segments jsonb NOT NULL DEFAULT '[]';
    ALTER TABLE geminios.visits ADD COLUMN IF NOT EXISTS intake jsonb NOT NULL DEFAULT '[]';
    ALTER TABLE geminios.visits ADD COLUMN IF NOT EXISTS patient_name text;
    ALTER TABLE geminios.visits ADD COLUMN IF NOT EXISTS bookmarks jsonb NOT NULL DEFAULT '[]';
    CREATE TABLE IF NOT EXISTS geminios.patient_details (
      org_id uuid REFERENCES geminios.organizations NOT NULL, patient_id uuid NOT NULL,
      details jsonb NOT NULL DEFAULT '{}', custom_values jsonb NOT NULL DEFAULT '{}',
      PRIMARY KEY(org_id, patient_id)
    );
    CREATE TABLE IF NOT EXISTS geminios.patient_fields (
      id uuid PRIMARY KEY, org_id uuid REFERENCES geminios.organizations NOT NULL,
      label text NOT NULL, prompt text NOT NULL, UNIQUE(org_id,label)
    );
    CREATE INDEX IF NOT EXISTS visits_title_search ON geminios.visits USING gin(title gin_trgm_ops);
    CREATE INDEX IF NOT EXISTS visits_name_search ON geminios.visits USING gin(patient_name gin_trgm_ops);
    CREATE INDEX IF NOT EXISTS visits_cursor ON geminios.visits(org_id,created_at DESC,id DESC);
    CREATE INDEX IF NOT EXISTS visits_patient_cursor ON geminios.visits(org_id,patient_id,created_at DESC,id DESC);
    CREATE INDEX IF NOT EXISTS visits_status_cursor ON geminios.visits(org_id,status,created_at DESC,id DESC);
    CREATE INDEX IF NOT EXISTS memberships_user ON geminios.memberships(user_id,org_id);
    CREATE INDEX IF NOT EXISTS sources_search ON geminios.sources USING gin (to_tsvector('portuguese', body));
    CREATE TABLE IF NOT EXISTS geminios.workspace_versions (
      org_id uuid PRIMARY KEY REFERENCES geminios.organizations ON DELETE CASCADE,
      patients bigint NOT NULL DEFAULT 0,
      visits bigint NOT NULL DEFAULT 0,
      settings bigint NOT NULL DEFAULT 0
    );
    CREATE OR REPLACE FUNCTION geminios.advance_workspace_version() RETURNS trigger
    LANGUAGE plpgsql AS $$
    DECLARE
      workspace uuid;
      resource text := TG_ARGV[0];
    BEGIN
      IF TG_TABLE_NAME = 'organizations' THEN
        workspace := NEW.id;
      ELSIF TG_OP = 'DELETE' THEN
        workspace := OLD.org_id;
      ELSE
        workspace := NEW.org_id;
      END IF;
      IF EXISTS (SELECT 1 FROM geminios.organizations WHERE id=workspace) THEN
        INSERT INTO geminios.workspace_versions(org_id,patients,visits,settings)
          VALUES(workspace,(resource='patients')::int,(resource='visits')::int,(resource='settings')::int)
        ON CONFLICT(org_id) DO UPDATE SET
          patients=workspace_versions.patients+EXCLUDED.patients,
          visits=workspace_versions.visits+EXCLUDED.visits,
          settings=workspace_versions.settings+EXCLUDED.settings;
      END IF;
      RETURN NULL;
    END $$;
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='workspace_visits_version' AND tgrelid='geminios.visits'::regclass) THEN
        CREATE CONSTRAINT TRIGGER workspace_visits_version
          AFTER INSERT OR DELETE OR UPDATE OF status,title,patient_name,revision
          ON geminios.visits DEFERRABLE INITIALLY DEFERRED
          FOR EACH ROW EXECUTE FUNCTION geminios.advance_workspace_version('visits');
        CREATE CONSTRAINT TRIGGER workspace_patients_version
          AFTER INSERT OR UPDATE OR DELETE ON geminios.patient_details DEFERRABLE INITIALLY DEFERRED
          FOR EACH ROW EXECUTE FUNCTION geminios.advance_workspace_version('patients');
        CREATE CONSTRAINT TRIGGER workspace_fields_version
          AFTER INSERT OR UPDATE OR DELETE ON geminios.patient_fields DEFERRABLE INITIALLY DEFERRED
          FOR EACH ROW EXECUTE FUNCTION geminios.advance_workspace_version('patients');
        CREATE CONSTRAINT TRIGGER workspace_import_version
          AFTER INSERT ON geminios.demo_data_imports DEFERRABLE INITIALLY DEFERRED
          FOR EACH ROW EXECUTE FUNCTION geminios.advance_workspace_version('patients');
        CREATE CONSTRAINT TRIGGER workspace_settings_version
          AFTER UPDATE OF name,kind,details,ai_key,ai_model ON geminios.organizations DEFERRABLE INITIALLY DEFERRED
          FOR EACH ROW EXECUTE FUNCTION geminios.advance_workspace_version('settings');
      END IF;
    END $$;
  `);
  });

export async function addOrg(q, userId, { name, kind, details = {} }) {
  const id = randomUUID();
  await q(
    "INSERT INTO geminios.organizations(id,name,kind,details) VALUES($1,$2,$3,$4)",
    [id, name, kind, details],
  );
  await q("INSERT INTO geminios.memberships VALUES($1,$2,'owner')", [
    id,
    userId,
  ]);
  return id;
}
