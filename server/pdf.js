import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buffer } from "node:stream/consumers";
import PDFDocument from "pdfkit";
import { intakeQuestions, sections } from "./clinical.js";

const logo = ["../dist/geminesis.png", "../public/geminesis.png"]
  .map((path) => fileURLToPath(new URL(path, import.meta.url)))
  .find((path) => existsSync(path));

export function renderPDF(record, patientName, org) {
  const pdf = new PDFDocument({
    size: "A4",
    margin: 58,
    info: { Title: "Anamnese aprovada", Author: org.name },
  });
  const fmt = (d) =>
    new Intl.DateTimeFormat("pt-BR", {
      dateStyle: "full",
      timeZone: "America/Maceio",
    }).format(new Date(d));
  if (logo) pdf.image(logo, { width: 125 }).moveDown();
  if (record.mode === "demo")
    pdf.font("Helvetica-Bold").text("DEMONSTRAÇÃO · CASO FICTÍCIO");
  pdf
    .fillColor("#31664f")
    .font("Helvetica-Bold")
    .fontSize(11)
    .text(org.name.toUpperCase());
  pdf.moveDown(1.2).fillColor("#22282b").fontSize(28).text("Anamnese aprovada");
  pdf
    .moveDown(0.6)
    .font("Helvetica")
    .fontSize(11)
    .text("Paciente: " + patientName);
  pdf.text("Consulta: " + fmt(record.createdAt));
  pdf.text("Revisão: " + record.reviewer + " · " + fmt(record.approvedAt));
  pdf.moveDown(1.3);
  for (const [id, label] of sections) {
    const entry = record.note[id];
    if (!entry?.text) continue;
    if (pdf.y > 720) pdf.addPage();
    pdf.fillColor("#31664f").font("Helvetica-Bold").fontSize(11).text(label);
    pdf
      .moveDown(0.35)
      .fillColor("#22282b")
      .font("Helvetica")
      .text(entry.text, { lineGap: 4 });
    const times = [
      ...new Set(
        entry.evidence
          .map((id) => record.transcript.find((item) => item.id === id)?.start)
          .filter((value) => value != null),
      ),
    ];
    if (times.length)
      pdf
        .moveDown(0.4)
        .fillColor("#65736d")
        .fontSize(9)
        .text(
          "Trechos do áudio: " +
            times
              .map(
                (v) =>
                  Math.floor(v / 60) +
                  ":" +
                  String(Math.floor(v % 60)).padStart(2, "0"),
              )
              .join(", "),
        );
    pdf.moveDown(1.2);
  }
  if (record.intake?.some((item) => item.text)) {
    if (pdf.y > 650) pdf.addPage();
    pdf
      .moveDown()
      .font("Helvetica-Bold")
      .fontSize(15)
      .fillColor("#31664f")
      .text("Questionário de anamnese");
    for (const [id, , question] of intakeQuestions) {
      const entry = record.intake.find((item) => item.id === id);
      if (!entry?.text) continue;
      pdf.moveDown(0.7).font("Helvetica-Bold").fontSize(10).text(question);
      pdf.moveDown(0.2).font("Helvetica").fillColor("#22282b").text(entry.text);
    }
  }
  pdf.end();
  return buffer(pdf);
}
