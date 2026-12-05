"use client";

import { useWorkflowContext } from "../WorkflowContext";

// Post-it libre, posé n'importe où sur le canvas — aucune poignée (ne se
// connecte à rien) et jamais lu par l'exécution : juste un aide-mémoire du
// genre « ce prompt marche bien » ou « à tester avec un autre modèle ».
export default function NoteNode({ id, data, selected }) {
  const { updateNodeData, removeNode } = useWorkflowContext();
  return (
    <div className={`wf-node wf-node-note ${selected ? "selected" : ""}`}>
      <div className="wf-note-head">
        <span className="wf-note-label">✎ Note</span>
        <button type="button" className="wf-node-del" onClick={() => removeNode(id)} aria-label="Supprimer cette note">
          ×
        </button>
      </div>
      <textarea
        className="wf-note-textarea nodrag nowheel"
        placeholder="Écris une note…"
        value={data.text || ""}
        onChange={(e) => updateNodeData(id, { text: e.target.value })}
        rows={4}
      />
    </div>
  );
}
