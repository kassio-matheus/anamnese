import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

test("o histórico mostra os links de visualizar e baixar apenas na consulta aprovada", async (t) => {
  const vite = await createServer({
    server: { middlewareMode: true, watch: null, hmr: false },
    appType: "custom",
  });
  t.after(() => vite.close());
  const { VisitTable } = await vite.ssrLoadModule("/web/dashboard.jsx");
  const visits = [
    { id: "aprovada", title: "Consulta aprovada", status: "approved" },
    { id: "rascunho", title: "Rascunho", status: "draft" },
  ];
  const html = renderToStaticMarkup(
    createElement(VisitTable, {
      visits,
      pdfBase: "/orgs/clinica",
      showPatient: false,
    }),
  );
  const anchors = html.match(/<a\s[^>]*>/g) ?? [];
  assert.equal(anchors.length, 2);
  const view = anchors.find((tag) =>
    tag.includes('href="/api/orgs/clinica/visits/aprovada/pdf?view=inline"'),
  );
  const download = anchors.find((tag) =>
    tag.includes('href="/api/orgs/clinica/visits/aprovada/pdf"'),
  );
  assert.ok(
    view && download,
    "Esperava visualizar e baixar o PDF da consulta aprovada",
  );
  assert.match(view, /target="_blank"/);
  assert.match(
    view,
    /aria-label="Visualizar PDF de Consulta aprovada em nova aba"/,
  );
  assert.match(download, /aria-label="Baixar PDF de Consulta aprovada"/);
});
