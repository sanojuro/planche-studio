"use client";

import { Handle, Position } from "@xyflow/react";
import { useWorkflowContext } from "../WorkflowContext";
import { NodeHeader, AddNextButton } from "./NodeChrome";

// Nœud Boucle/Multiplie : une seule ligne d'entrée devient N lignes, une par
// variante (ex. {style} → "realistic"/"illustration"/"3D render"/
// "watercolor") — même prompt en aval, juste `{variableKey}` qui change par
// copie. La multiplication elle-même a lieu côté serveur, une fois, au
// lancement (voir expandRowsWithLoop dans lib/workflowEngine.js) : ce nœud
// ne fait que relayer le texte reçu pendant l'exécution de chaque ligne déjà
// dupliquée.
export default function LoopNode({ id, data, selected }) {
  const { updateNodeData } = useWorkflowContext();
  const variants = (data.values || "").split("\n").map((l) => l.trim()).filter(Boolean);

  return (
    <div className={`wf-node wf-node-loop ${selected ? "selected" : ""}`}>
      <Handle type="target" position={Position.Left} className="wf-handle" />
      <NodeHeader
        id={id}
        kind="loop"
        subtitle={`× ${variants.length || 0} via {${data.variableKey || "style"}}`}
      />

      <input
        className="wf-node-newfolder-input nodrag"
        placeholder="Nom de la variable, ex : style"
        value={data.variableKey || ""}
        onChange={(e) => updateNodeData(id, { variableKey: e.target.value.replace(/[^\w-]/g, "") })}
      />
      <textarea
        className="wf-node-textarea nodrag nowheel"
        placeholder={"Une variante par ligne, ex :\nrealistic\nillustration\n3D render\nwatercolor"}
        value={data.values || ""}
        onChange={(e) => updateNodeData(id, { values: e.target.value })}
        rows={4}
      />

      <Handle type="source" position={Position.Right} className="wf-handle" />
      <AddNextButton id={id} kind="loop" />
    </div>
  );
}
