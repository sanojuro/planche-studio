"use client";

import { useRef } from "react";
import { Handle, Position } from "@xyflow/react";
import { useWorkflowContext } from "../WorkflowContext";
import { NodeHeader, AddNextButton } from "./NodeChrome";

// Parseur CSV minimal (virgules, champs entre guillemets avec "" pour
// échapper un guillemet interne) — suffisant pour un import de colonnes
// simples, pas besoin d'une dépendance dédiée pour ça.
function parseCSV(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else {
      field += c;
    }
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

// Nœud Entrée : une valeur par ligne = une ligne du batch. Chaque étape aval
// résout `{input}` avec cette valeur — un CSV importé (colonnes en plus de
// la première) alimente aussi `{nomDeColonne}` pour CETTE ligne précise
// (voir rowVariables, consommé par app/api/workflow/run).
export default function SourceNode({ id, data, selected }) {
  const { updateNodeData } = useWorkflowContext();
  const fileRef = useRef(null);
  const rows = (data.text || "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const extraVars = data.rowVariables?.[0]?.length || 0;

  const handleCsv = (file) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = parseCSV(String(reader.result || ""));
      if (parsed.length < 2) return; // besoin d'un en-tête + au moins une ligne
      const headers = parsed[0].map((h) => h.trim());
      const dataRows = parsed.slice(1).filter((r) => r.some((c) => c.trim()));
      const text = dataRows.map((r) => (r[0] || "").trim()).join("\n");
      const rowVariables = dataRows.map((r) =>
        headers.slice(1).map((key, i) => ({ key, value: (r[i + 1] || "").trim() })).filter((v) => v.key)
      );
      updateNodeData(id, { text, rowVariables });
    };
    reader.readAsText(file);
  };

  return (
    <div className={`wf-node wf-node-source ${selected ? "selected" : ""}`}>
      <NodeHeader
        id={id}
        kind="source"
        subtitle={`${rows.length} ligne${rows.length !== 1 ? "s" : ""}${extraVars ? ` · ${extraVars} variable${extraVars !== 1 ? "s" : ""} (CSV)` : ""}`}
      />
      <textarea
        className="wf-node-textarea nodrag nowheel"
        placeholder={"Une valeur par ligne, ex :\nChaise en bois\nLampe design\nVase en céramique"}
        value={data.text || ""}
        onChange={(e) => updateNodeData(id, { text: e.target.value, rowVariables: undefined })}
        rows={4}
      />
      <input
        ref={fileRef}
        type="file"
        accept=".csv,text/csv"
        className="wf-node-file-input"
        onChange={(e) => handleCsv(e.target.files?.[0])}
      />
      <button type="button" className="wf-node-csv-btn nodrag" onClick={() => fileRef.current?.click()}>
        ⇪ Importer un CSV
      </button>
      <Handle type="source" position={Position.Right} className="wf-handle" />
      <AddNextButton id={id} kind="source" />
    </div>
  );
}
