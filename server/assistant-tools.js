import { z } from "zod";
import { query } from "./db.js";
import { patientPage } from "./crm.js";
import {
  detailedPatient,
  fieldsFor,
  profileLabels,
} from "./patient-details.js";
import { countVisits, listVisits, overview } from "./visits.js";
import {
  clinicalSources,
  audioExcerpt,
  guidance,
  patientSource,
  sourcePage,
  visitSources,
} from "./chat.js";
import {
  orgInput,
  orgDetails,
  patientInput,
  patientPatch,
  string,
  uuid,
} from "./inputs.js";
import { fileKinds, clipInput, visitAttachment } from "./visit-files.js";
import {
  scopedVisit,
  proposeApproval,
  proposeNoteChange,
  proposeVoiceChange,
  noteChangeInput,
  voiceChangeInput,
} from "./assistant-actions.js";
import { hasAI } from "./ai.js";
import { httpError } from "./security.js";

const term = z.string().max(120).optional();
const limit = z.number().int().min(1).max(30).default(10);
const paging = { limit, cursor: z.string().max(4096).optional() };
const status = z
  .enum(["approved", "draft", "failed", "processing", "queued"])
  .optional();
const visitFilters = {
  patientId: uuid.optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  somenteMinhas: z.boolean().optional(),
};
export const historyExportInput = z.object({
  ...visitFilters,
  status,
  q: term,
});
const changeFields = z.object({
  name: term,
  birthDate: term,
  email: z.string().max(200).optional(),
  phone: term,
  notes: z.string().max(2000).optional(),
  details: z
    .object(
      Object.fromEntries(
        Object.keys(profileLabels).map((key) => [
          key,
          z.string().max(300).optional(),
        ]),
      ),
    )
    .optional(),
  custom: z
    .array(z.object({ fieldId: uuid, value: z.string().max(2000) }))
    .max(50)
    .optional(),
});
const definitions = {
  pacientes: [
    "Pesquise por nome, e-mail ou parte do telefone usando q. Acentos e formatação do telefone são opcionais. Sem q, últimos cadastros por data decrescente. total corresponde ao filtro. Para pacientes atendidos use atendidos.",
    z.object({ q: term, ...paging }),
  ],
  atendidos: [
    "Pacientes distintos por atendimento mais recente. Use somenteMeus para atendidos pelo profissional conectado.",
    z.object({ somenteMeus: z.boolean(), limit }),
  ],
  cadastro: [
    "Leia todo o cadastro de um paciente, inclusive campos personalizados.",
    z.object({
      patientId: uuid,
      termos: term,
      offset: z.number().int().min(0).max(200000).default(0),
    }),
  ],
  consultas: [
    "Liste consultas em ordem de data, pesquise pelo título ou nome e filtre pelo paciente e status.",
    z.object({ ...visitFilters, status, q: term, ...paging }),
  ],
  historico: [
    "Pesquise fontes aprovadas em todo o histórico. Com paciente identificado use o patientId. Para rascunhos ou mais trechos use consultas e ler_consulta.",
    z.object({
      patientId: uuid.optional(),
      termos: z.string().min(1).max(500),
    }),
  ],
  ler_consulta: [
    "Leia anamnese, questionário e falas originais da consulta, inclusive em revisão. Para falas específicas use termos curtos ou pagine com offset.",
    z.object({
      visitId: uuid,
      termos: term,
      offset: z.number().int().min(0).max(200000).default(0),
    }),
  ],
  espaco: [
    "Consulte contagens, atividade semanal, dados da organização, modelo da IA, campos personalizados e ajuda da plataforma.",
    z.object({
      recurso: z.enum(["atividade", "organizacao", "campos", "ajuda"]),
    }),
  ],
  preparar_paciente: [
    "Prepare cadastro ou alteração solicitada. Em atualização use patientId real e apenas campos explicitamente pedidos. Campos customizados usam fieldId real de espaco(campos).",
    z.object({ patientId: uuid.optional(), campos: changeFields }),
  ],
  preparar_consulta: [
    "Prepare exclusão ou reprocessamento de uma consulta identificada. iniciar abre a captura com o paciente escolhido.",
    z.object({
      acao: z.enum(["excluir", "reprocessar", "iniciar"]),
      visitId: uuid.optional(),
      patientId: uuid.optional(),
    }),
  ],
  aprovar_consulta: [
    "Prepare a aprovação do rascunho já salvo de uma consulta específica só se o usuário pedir. Use visitId obtido de consultas ou contexto autorizado. Se houver mais de uma candidata e não houver critério claro, peça esclarecimento. Depois da confirmação pode anexar PDF, imagem, áudio integral ou transcrição. Se pedirem vários arquivos, inclua todos em arquivos.",
    z.object({
      visitId: uuid,
      arquivos: z
        .array(z.enum(["pdf", "imagem", "audio", "transcricao"]))
        .max(4)
        .optional(),
    }),
  ],
  arquivos_consulta: [
    "Entregue PDF aprovado, imagem PNG do resumo, áudio integral, recorte tocável ou transcrição clínica TXT da consulta. Para recorte de uma fala busque ler_consulta ou historico para obter segmentId e use intervalo.trecho. Para tempo explícito use inicio/fim em segundos, até 90 s. Nunca invente intervalo ou ID. Use o mesmo visitId na origem e no arquivo. Uma chamada pode trazer vários formatos.",
    z.object({
      visitId: uuid,
      formatos: z.array(z.enum(fileKinds)).min(1).max(5),
      intervalo: clipInput.optional(),
    }),
  ],
  recortar_audio: [
    "Crie um arquivo WAV com apenas a fala pedida. Use em solicitações de recorte e para ouvir só uma fala. Localize o segmentId em ler_consulta ou historico, ou use o tempo explícito do usuário. Informe intervalo.trecho para usar os tempos registrados da fala.",
    z.object({ visitId: uuid, intervalo: clipInput.optional() }),
  ],
  editar_anamnese: [
    "Prepare correção de uma seção de rascunho apenas quando solicitada e com texto informado pelo usuário ou claramente apoiado no trecho indicado. Não crie condutas ou diagnósticos. IDs de evidência são opcionais e devem vir das ferramentas da mesma consulta.",
    noteChangeInput.omit({ revision: true }).extend({ visitId: uuid }),
  ],
  corrigir_voz: [
    "Prepare a atribuição de uma fala da consulta ao papel informado pelo usuário. Use o segmentId real de ler_consulta, jamais a posição visual ou a numeração da citação.",
    voiceChangeInput.omit({ revision: true }).extend({ visitId: uuid }),
  ],
  criar_consulta_texto: [
    "Prepare consulta de um paciente a partir de uma transcrição fornecida pelo usuário. Preserve a transcrição e peça confirmação de consentimento na nova proposta. Nunca invente conversa nem converta resumo ou anexo em transcrição sem pedido explícito.",
    z.object({
      patientId: uuid,
      titulo: string(),
      transcricao: string(120000),
    }),
  ],
  contar_consultas: [
    "Conte consultas reais agrupadas por situação, com período inclusivo AAAA-MM-DD, paciente ou somenteMinhas. Use para perguntas de quantidade.",
    z.object(visitFilters),
  ],
  exportar_consultas: [
    "Entregue CSV do histórico, com filtros opcionais por paciente, período, situação ou título. Para prontuário em PDF use arquivos_consulta.",
    historyExportInput,
  ],
  buscar_campos: [
    "Encontre pacientes por um valor em dados complementares como profissão, convênio ou campo personalizado.",
    z.object({ valor: string(120), ...paging }),
  ],
  preparar_organizacao: [
    "Prepare alteração de nome, tipo ou dados de contato da organização atual.",
    z.object({
      name: string().optional(),
      kind: orgInput.shape.kind.optional(),
      details: orgDetails.optional(),
    }),
  ],
  preparar_campo: [
    "Prepare criação de um campo personalizado de paciente no espaço.",
    z.object({ label: string(80), prompt: string(240) }),
  ],
};

export const assistantTools = Object.entries(definitions).map(
  ([name, [description, schema]]) => {
    const { $schema, ...parameters } = z.toJSONSchema(schema, { io: "input" });
    return { type: "function", name, description, parameters, strict: false };
  },
);

const visitSource = (v) => ({
  visitId: v.id,
  patientId: v.patientId,
  patientName: v.patientName,
  date: v.createdAt,
  kind: "Consulta",
  body: v.title + " · " + v.status,
});

async function recentAttended(orgId, userId, count, scoped) {
  const { rows } = await query(
    `SELECT * FROM (SELECT DISTINCT ON (v.patient_id) v.id,v.title,v.status,v.patient_id AS "patientId",v.patient_name AS "patientName",v.created_at AS "createdAt"
    FROM geminios.visits v WHERE v.org_id=$1 AND ($2::uuid IS NULL OR v.created_by=$2) AND ($4::uuid IS NULL OR v.patient_id=$4)
    ORDER BY v.patient_id,v.created_at DESC,v.id DESC) recents ORDER BY "createdAt" DESC,id DESC LIMIT $3`,
    [orgId, userId, count, scoped ?? null],
  );
  const missing = rows.filter((v) => !v.patientName).map((v) => v.patientId);
  if (missing.length) {
    const { items } = await patientPage(orgId, {
      ids: missing,
      limit: missing.length,
    });
    const names = new Map(items.map((p) => [p.id, p.name]));
    rows.forEach((v) => {
      v.patientName ||= names.get(v.patientId);
    });
  }
  return rows.map(visitSource);
}

export async function runTool(
  name,
  input,
  { org, user, scoped, approvalFiles = [], clipQuestion, includeFullAudio },
) {
  if (!Object.hasOwn(definitions, name))
    throw httpError(422, "Ferramenta desconhecida.");
  const a = definitions[name][1].parse(input);
  if (scoped && a.patientId && a.patientId !== scoped)
    throw httpError(
      403,
      "Esta conversa está limitada ao paciente selecionado.",
    );
  const patientId = scoped || a.patientId;
  switch (name) {
    case "pacientes": {
      const page = await patientPage(org.id, {
        ...a,
        id: scoped,
        recent: true,
      });
      return {
        items: page.items.map((p) => ({
          kind: "Cadastro",
          patientId: p.id,
          patientName: p.name,
          date: p.createdAt,
          body: p.name,
        })),
        next: page.next,
        total: page.total,
      };
    }
    case "atendidos":
      return {
        items: await recentAttended(
          org.id,
          a.somenteMeus ? user.id : null,
          a.limit,
          scoped,
        ),
      };
    case "cadastro":
      return sourcePage(
        [patientSource(await detailedPatient(org.id, patientId))],
        a.offset,
        a.termos,
      );
    case "consultas": {
      const page = await listVisits(org.id, {
        ...a,
        patientId,
        createdBy: a.somenteMinhas ? user.id : undefined,
      });
      return { items: page.items.map(visitSource), next: page.next };
    }
    case "historico":
      return { items: await clinicalSources(org, patientId, a.termos, true) };
    case "ler_consulta":
      return visitSources(org.id, a.visitId, scoped, a.offset, a.termos);
    case "espaco": {
      if (a.recurso === "ajuda") return { items: guidance };
      if (a.recurso === "campos")
        return {
          items: (await fieldsFor(org.id)).map((f) => ({
            kind: "Campo personalizado",
            target: "/configuracoes",
            body: JSON.stringify(f),
          })),
        };
      if (a.recurso === "atividade" && scoped)
        return {
          items: [],
          message:
            "Consulte a ferramenta consultas com o paciente selecionado.",
        };
      const data =
        a.recurso === "atividade"
          ? await overview(org)
          : {
              nome: org.name,
              tipo: org.kind,
              cadastroOrganizacao: org.details,
              modelo: org.ai_model,
              iaConectada: hasAI(org),
              profissional: user.name,
              papel: org.role,
            };
      return {
        items: [
          {
            kind: a.recurso,
            target: a.recurso === "atividade" ? "/" : "/configuracoes",
            body: JSON.stringify(
              a.recurso === "atividade"
                ? { totais: data.counts, atividade: data.activity }
                : data,
            ),
          },
        ],
      };
    }
    case "buscar_campos": {
      const { rows } = await query(
        `SELECT d.patient_id AS id FROM geminios.patient_details d WHERE d.org_id=$1 AND ($2::uuid IS NULL OR d.patient_id=$2) AND ($3::uuid IS NULL OR d.patient_id>$3)
        AND EXISTS (SELECT 1 FROM jsonb_each_text(d.details || d.custom_values) x WHERE strpos(lower(x.value),lower($4))>0)
        ORDER BY d.patient_id LIMIT $5`,
        [
          org.id,
          scoped ?? null,
          a.cursor ? uuid.parse(a.cursor) : null,
          a.valor,
          a.limit + 1,
        ],
      );
      const ids = rows.slice(0, a.limit).map((r) => r.id);
      const people = ids.length
        ? await patientPage(org.id, { ids, limit: ids.length })
        : { items: [] };
      return {
        items: people.items.map(patientSource),
        next: rows.length > a.limit ? ids.at(-1) : null,
      };
    }
    case "preparar_organizacao": {
      if (org.role !== "owner")
        throw httpError(
          403,
          "Apenas administradores podem alterar a organização.",
        );
      const changes = { ...a, ...a.details };
      delete changes.details;
      if (!Object.keys(changes).length)
        throw httpError(422, "Informe o que deve mudar.");
      const labels = {
        name: "Nome",
        kind: "Tipo",
        legalName: "Razão social",
        taxId: "Registro",
        specialty: "Especialidade",
        address: "Endereço",
        phone: "Telefone",
        email: "E-mail",
        city: "Cidade",
        region: "Região",
      };
      return {
        action: {
          title: "Alterar organização " + org.name,
          detail: Object.entries(changes)
            .map(([k, v]) => labels[k] + ": " + v)
            .join("\n"),
          method: "PATCH",
          path: "/settings",
          data: a,
        },
      };
    }
    case "preparar_paciente": {
      if (scoped && !a.patientId)
        throw httpError(422, "Use o ID do paciente selecionado para editar.");
      const fields = { ...a.campos };
      if (fields.custom)
        fields.custom = Object.fromEntries(
          fields.custom.map((f) => [f.fieldId, f.value]),
        );
      const data = patientId
        ? patientPatch(fields)
        : patientInput.parse(fields);
      if (!Object.keys(data).length)
        throw httpError(422, "Informe o que deve mudar.");
      const current = patientId
        ? await detailedPatient(org.id, patientId)
        : null;
      const labels = {
        name: "Nome",
        birthDate: "Nascimento",
        email: "E-mail",
        phone: "Telefone",
        notes: "Observações",
        ...profileLabels,
      };
      if (fields.custom) {
        const known = current?.fields ?? (await fieldsFor(org.id));
        for (const key of Object.keys(fields.custom)) {
          const field = known.find((f) => f.id === key);
          if (!field)
            throw httpError(422, "Campo personalizado não encontrado.");
          labels[key] = field.label;
        }
      }
      const { details, custom, ...basic } = fields;
      return {
        action: {
          title:
            (current ? "Alterar cadastro de " : "Cadastrar ") +
            (current?.name || data.name),
          detail: Object.entries({ ...basic, ...details, ...custom })
            .map(([k, v]) => (labels[k] || k) + ": " + (v || "(remover)"))
            .join("\n"),
          method: current ? "PATCH" : "POST",
          path: current ? "/patients/" + patientId : "/patients",
          data,
        },
      };
    }
    case "preparar_consulta": {
      if (a.acao === "iniciar") {
        if (patientId) await detailedPatient(org.id, patientId);
        return {
          items: [
            {
              kind: "Iniciar consulta",
              target:
                "/consultas/nova" + (patientId ? "?paciente=" + patientId : ""),
              body: "Abra a captura, confirme o consentimento e grave a consulta.",
            },
          ],
        };
      }
      const record = await scopedVisit(org, uuid.parse(a.visitId), scoped);
      const del = a.acao === "excluir";
      if (!del && record.status !== "failed")
        throw httpError(
          409,
          "Somente consultas com falha podem ser reprocessadas.",
        );
      return {
        action: {
          title:
            (del ? "Excluir consulta" : "Reprocessar consulta") +
            " · " +
            record.title,
          detail: [
            record.patientName,
            new Date(record.createdAt).toLocaleDateString("pt-BR", {
              timeZone: "America/Maceio",
            }),
          ]
            .filter(Boolean)
            .join(" · "),
          method: del ? "DELETE" : "POST",
          path: "/visits/" + record.id + (del ? "" : "/retry"),
        },
      };
    }
    case "aprovar_consulta": {
      const record = await scopedVisit(org, a.visitId, scoped);
      return {
        action: proposeApproval(record, [
          ...new Set([...(a.arquivos ?? ["pdf"]), ...approvalFiles]),
        ]),
      };
    }
    case "editar_anamnese": {
      const record = await scopedVisit(org, a.visitId, scoped);
      return {
        action: proposeNoteChange(record, a.section, a.text, a.evidence),
      };
    }
    case "corrigir_voz": {
      const record = await scopedVisit(org, a.visitId, scoped);
      return { action: proposeVoiceChange(record, a.segmentId, a.role) };
    }
    case "recortar_audio":
    case "arquivos_consulta": {
      const record = await scopedVisit(org, a.visitId, scoped);
      const attachments = [],
        errors = [];
      const formats = new Set(a.formatos ?? ["recorte"]);
      if (clipQuestion && formats.has("audio")) {
        formats.add("recorte");
        if (!includeFullAudio) formats.delete("audio");
      }
      for (const kind of formats) {
        try {
          const interval =
            kind === "recorte"
              ? (a.intervalo ??
                (clipQuestion && audioExcerpt(record, clipQuestion)))
              : undefined;
          if (kind === "recorte" && !interval)
            throw httpError(
              422,
              "Indique a fala específica ou o início e o fim do recorte. Consulte ler_consulta para localizar o segmentId.",
            );
          attachments.push(visitAttachment(record, kind, interval));
        } catch (error) {
          if (!error.status) throw error;
          errors.push(error.message);
        }
      }
      return { items: [visitSource(record)], attachments, errors };
    }
    case "criar_consulta_texto": {
      const record = await detailedPatient(org.id, patientId);
      return {
        action: {
          kind: "consultation",
          title: "Criar consulta · " + a.titulo,
          detail: "Paciente: " + record.name,
          preview: [{ label: "Transcrição fornecida", text: a.transcricao }],
          method: "POST",
          path: "/visits",
          data: {
            patientId,
            title: a.titulo,
            mode: "manual",
            transcript: a.transcricao,
          },
          consent: true,
        },
      };
    }
    case "contar_consultas": {
      const data = await countVisits(org.id, {
        ...a,
        patientId,
        createdBy: a.somenteMinhas ? user.id : undefined,
      });
      return {
        items: [
          {
            kind: "Contagem de consultas",
            target: patientId ? "/pacientes/" + patientId : "/consultas",
            body: JSON.stringify(data),
          },
        ],
      };
    }
    case "exportar_consultas": {
      const filters = { ...a, patientId };
      const expected = await listVisits(org.id, {
        ...filters,
        limit: 100,
        createdBy: a.somenteMinhas ? user.id : undefined,
      });
      if (!expected.items.length)
        return {
          items: [],
          message: "Nenhuma consulta corresponde aos filtros.",
        };
      const params = new URLSearchParams(
        Object.entries(filters).filter(([, value]) => value != null),
      );
      return {
        attachments: [
          {
            type: "csv",
            title: "Histórico de consultas em CSV",
            description: expected.next
              ? "Primeiras 100 consultas. Use um período menor para exportar o restante."
              : expected.items.length + " consultas",
            path: "/visit-history.csv?" + params,
            patientId,
          },
        ],
        totalExported: expected.items.length,
        limited: Boolean(expected.next),
      };
    }
    case "preparar_campo": {
      if (org.role !== "owner" && !org.publicDemo)
        throw httpError(403, "Apenas administradores podem criar campos.");
      return {
        action: {
          title: "Criar campo " + a.label,
          detail: a.prompt,
          method: "POST",
          path: "/patient-fields",
          data: a,
        },
      };
    }
  }
}
