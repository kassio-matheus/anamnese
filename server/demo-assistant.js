import { hasAI } from "./ai.js";
import { query } from "./db.js";
import { uuid } from "./inputs.js";

export async function withDemoAI(org) {
  if (hasAI(org)) return org;
  const key = process.env.DEMO_OPENAI_API_KEY;
  const source = uuid.safeParse(process.env.DEMO_OPENAI_SOURCE_WORKSPACE);
  if (!key && !source.success) return org;
  const {
    rows: [demo],
  } = await query(
    `SELECT sponsor.ai_key AS encrypted
     FROM geminios.memberships m
     JOIN geminios.accounts account ON account.id=m.user_id
     LEFT JOIN geminios.organizations sponsor ON sponsor.id=$2
     WHERE m.org_id=$1 AND m.role='owner'
       AND account.email LIKE '%@workspace.geminesis.invalid'
     LIMIT 1`,
    [org.id, source.success ? source.data : null],
  );
  if (demo && (key || demo.encrypted))
    Object.defineProperty(org, "demoAI", {
      value: key ? { key } : { encrypted: demo.encrypted },
    });
  return org;
}
