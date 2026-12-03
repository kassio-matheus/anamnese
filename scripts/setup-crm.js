import { patientSearchFields, twenty } from "../server/crm.js";

const graph = async (query, variables) =>
  (await twenty("/metadata", { method: "POST", body: { query, variables } }))
    .data;

const objects = {
  nameSingular: "clinicalPatient",
  namePlural: "clinicalPatients",
  labelSingular: "Paciente",
  labelPlural: "Pacientes",
  description: "Cadastro de pacientes dos espaços clínicos Geminesis.",
  icon: "IconUserHeart",
  color: "green",
  isLabelSyncedWithName: false,
};
const fields = [
  {
    name: "tenantRef",
    label: "ID do espaço clínico",
    type: "TEXT",
    icon: "IconBuildingHospital",
  },
  {
    name: "birthDate",
    label: "Nascimento",
    type: "DATE",
    icon: "IconCalendar",
  },
  { name: "contactEmail", label: "E-mail", type: "TEXT", icon: "IconMail" },
  { name: "contactPhone", label: "Telefone", type: "TEXT", icon: "IconPhone" },
  {
    name: "profileNotes",
    label: "Observações cadastrais",
    type: "TEXT",
    icon: "IconNotes",
  },
];
const searchFields = [
  {
    name: "nameSearch",
    label: "Busca por nome",
    type: "TEXT",
    icon: "IconSearch",
  },
  {
    name: "phoneSearch",
    label: "Busca por telefone",
    type: "TEXT",
    icon: "IconSearch",
  },
];

const objectList = `query { objects(paging: {first: 100}) {
  edges { node { id nameSingular fields(paging: {first: 100}) { edges { node { id name } } } } }
} }`;

async function backfillPatientSearch() {
  const path = "/rest/clinicalPatients?";
  const fields = "id,tenantRef,name,contactPhone,nameSearch,phoneSearch,updatedAt";
  let cursor;
  let updated = 0;
  let conflicts = 0;
  do {
    const params = new URLSearchParams({
      fields,
      limit: "60",
      order_by: "id[AscNullsFirst]",
    });
    if (cursor) params.set("starting_after", cursor);
    const { data, pageInfo } = await twenty(path + params);
    for (let offset = 0; offset < data.clinicalPatients.length; offset += 4) {
      await Promise.all(
        data.clinicalPatients.slice(offset, offset + 4).map(async (record) => {
          const search = patientSearchFields({
            name: record.name ?? "",
            phone: record.contactPhone ?? "",
          });
          const body = Object.fromEntries(
            Object.entries(search).filter(
              ([field, value]) => value !== record[field],
            ),
          );
          if (!Object.keys(body).length) return;

          // Skip records edited since this page was read.
          const before = new Date(Date.parse(record.updatedAt) + 1).toISOString();
          const filter = `and(id[eq]:${record.id},updatedAt[lt]:${JSON.stringify(before)})`;
          const params = new URLSearchParams({ filter, fields: "id" });
          const { data } = await twenty(path + params, { method: "PATCH", body });
          if (data.updateClinicalPatients.length) updated += 1;
          else conflicts += 1;
        }),
      );
    }
    cursor = pageInfo?.hasNextPage ? pageInfo.endCursor : null;
  } while (cursor);
  console.log("Busca de pacientes atualizada.", { updated, conflicts });
  if (conflicts) process.exitCode = 1;
}

async function configureViews(id) {
  const installed = (await graph(objectList)).objects.edges
    .map(({ node }) => node)
    .find((node) => node.id === id);
  const fieldNames = new Map(
    installed.fields.edges.map(({ node }) => [node.id, node.name]),
  );
  const { getViews } = await graph(
    `query Configure($id: String) {
    getViews(objectMetadataId: $id) {
      id name type key viewFields { id fieldMetadataId position isVisible size }
    }
  }`,
    { id },
  );
  const layout = new Map([
    ["name", 235],
    ["birthDate", 140],
    ["contactPhone", 155],
    ["contactEmail", 225],
    ["profileNotes", 260],
  ]);
  const order = [...layout.keys()];
  const originalViewName = "All Pacientes";
  const displayName = "Todos os pacientes";
  for (const view of getViews.filter(
    (item) =>
      item.type === "FIELDS_WIDGET" ||
      (item.type === "TABLE" &&
        (item.key === "INDEX" ||
          [originalViewName, displayName].includes(item.name))),
  )) {
    if (view.type === "TABLE") {
      const viewFields = new Set(
        view.viewFields.map(({ fieldMetadataId }) => fieldMetadataId),
      );
      for (const [fieldMetadataId, name] of fieldNames) {
        if (!layout.has(name) || viewFields.has(fieldMetadataId)) continue;
        await graph(
          `mutation Configure($input: CreateViewFieldInput!) {
          createViewField(input: $input) { id }
        }`,
          {
            input: {
              fieldMetadataId,
              viewId: view.id,
              isVisible: true,
              size: layout.get(name),
              position: order.indexOf(name),
            },
          },
        );
      }
    }
    for (const field of view.viewFields) {
      const name = fieldNames.get(field.fieldMetadataId);
      const isVisible = layout.has(name);
      const position = isVisible
        ? order.indexOf(name)
        : field.position + (field.position < 20 ? 20 : 0);
      const size = layout.get(name) ?? field.size;
      if (
        field.position === position &&
        field.isVisible === isVisible &&
        field.size === size
      )
        continue;
      await graph(
        `mutation Configure($input: UpdateViewFieldInput!) {
        updateViewField(input: $input) { id }
      }`,
        { input: { id: field.id, update: { position, isVisible, size } } },
      );
    }
    if (view.type === "TABLE" && view.name === originalViewName) {
      await graph(
        `mutation Configure($id: String!, $input: UpdateViewInput!) {
        updateView(id: $id, input: $input) { id }
      }`,
        { id: view.id, input: { name: displayName } },
      );
    }
  }
  console.log(
    "Objeto Pacientes, campos e visões clínicas confirmados no Twenty.",
  );
}

try {
  const searchOnly = process.argv.includes("--patient-search-only");
  const {
    objects: { edges },
  } = await graph(objectList);
  const record = edges
    .map(({ node }) => node)
    .find((node) => node.nameSingular === objects.nameSingular);
  if (searchOnly && !record) throw new Error("Objeto Pacientes não encontrado.");
  const existing = new Set(
    record?.fields.edges.map(({ node }) => node.name) ?? [],
  );
  const id =
    record?.id ??
    (
      await graph(
        `mutation Install($input: CreateOneObjectInput!) {
    createOneObject(input: $input) { id }
  }`,
        { input: { object: objects } },
      )
    ).createOneObject.id;
  for (const field of searchOnly ? searchFields : [...fields, ...searchFields]) {
    if (existing.has(field.name)) continue;
    await graph(
      `mutation Install($input: CreateOneFieldMetadataInput!) {
      createOneField(input: $input) { id }
    }`,
      {
        input: {
          field: {
            ...field,
            objectMetadataId: id,
            isActive: true,
            isNullable: true,
            isLabelSyncedWithName: false,
          },
        },
      },
    );
  }
  if (!searchOnly) await configureViews(id);
  await backfillPatientSearch();
} catch (error) {
  console.error(error.message, error.details ?? "");
  process.exitCode = 1;
}
