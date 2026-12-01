import { twenty } from "../server/crm.js";

const graph = async (query, variables) =>
  (await twenty("/metadata", { method: "POST", body: { query, variables } }))
    .data;

const objects = {
  nameSingular: "clinicalPatient",
  namePlural: "clinicalPatients",
  labelSingular: "Paciente",
  labelPlural: "Pacientes",
  description: "Cadastro de pacientes dos espaços clínicos Gêminios.",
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

const objectList = `query { objects(paging: {first: 100}) {
  edges { node { id nameSingular fields(paging: {first: 100}) { edges { node { id name } } } } }
} }`;
try {
  const {
    objects: { edges },
  } = await graph(objectList);
  const record = edges
    .map(({ node }) => node)
    .find((node) => node.nameSingular === objects.nameSingular);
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
  for (const field of fields) {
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
  for (const view of getViews.filter(
    (item) => item.key === "INDEX" || item.type === "FIELDS_WIDGET",
  )) {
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
  }
  console.log(
    "Objeto Pacientes, campos e visões clínicas confirmados no Twenty.",
  );
} catch (error) {
  console.error(error.message, error.details ?? "");
  process.exitCode = 1;
}
