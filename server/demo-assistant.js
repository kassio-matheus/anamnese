import { hasAI } from "./ai.js";
import { query, transaction } from "./db.js";
import { uuid } from "./inputs.js";
import { httpError } from "./security.js";

const model = "gpt-4.1-mini";
const day = "(now() AT TIME ZONE 'America/Maceio')::date";
const limits = { browser: 15, total: 120 };

export async function demoAssistantProvider(user, org) {
  if (!user.demo || hasAI(org)) return null;
  if (process.env.DEMO_OPENAI_API_KEY)
    return { demoApiKey: process.env.DEMO_OPENAI_API_KEY, ai_model: model };
  const source = uuid.safeParse(process.env.DEMO_OPENAI_SOURCE_WORKSPACE);
  if (!source.success) return null;
  const {
    rows: [provider],
  } = await query(
    "SELECT ai_key FROM geminios.organizations WHERE id=$1 AND ai_key IS NOT NULL",
    [source.data],
  );
  return provider ? { ...provider, ai_model: model } : null;
}

export async function reserveDemoAssistant(userId, units) {
  await transaction(async (q) => {
    for (const [scope, limit] of [
      [userId, limits.browser],
      ["all", limits.total],
    ]) {
      const { rowCount } = await q(
        `INSERT INTO geminios.demo_assistant_usage AS usage(day,scope,units)
         VALUES(${day},$1,$2)
         ON CONFLICT(day,scope) DO UPDATE SET units=usage.units+EXCLUDED.units
         WHERE usage.units+EXCLUDED.units <= $3`,
        [scope, units, limit],
      );
      if (!rowCount)
        throw httpError(
          429,
          scope === "all"
            ? "A demonstração atingiu o limite diário de IA. Você pode voltar amanhã ou usar uma chave própria em Configurações."
            : "Você usou a cota de IA da demonstração de hoje. Volte amanhã ou use uma chave própria em Configurações.",
        );
    }
  });
}
