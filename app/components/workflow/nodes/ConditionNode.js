"use client";

import { useState } from "react";
import { Handle, Position } from "@xyflow/react";
import { PillMenu, PopOption } from "../../PillMenu";
import { useWorkflowContext } from "../WorkflowContext";
import { NodeHeader, AddNextButton } from "./NodeChrome";

const OPERATORS = [
  { id: "contains", label: "contient" },
  { id: "equals", label: "est exactement" },
  { id: "starts_with", label: "commence par" },
];

// Nœud Condition : branche selon la valeur de la ligne d'entrée — deux
// sorties nommées (« Si vrai » / « Sinon »), une par branche. L'évaluation
// réelle n'a lieu qu'à l'exécution (pas encore construite) ; ce nœud pose la
// structure du graphe dès maintenant.
export default function ConditionNode({ id, data, selected }) {
  const { updateNodeData } = useWorkflowContext();
  const [openMenu, setOpenMenu] = useState(null);
  const operator = OPERATORS.find((o) => o.id === data.operator) || OPERATORS[0];

  return (
    <div className={`wf-node wf-node-condition ${selected ? "selected" : ""}`}>
      <Handle type="target" position={Position.Left} className="wf-handle" />
      <NodeHeader id={id} kind="condition" subtitle={`{input} ${operator.label} « ${data.value || "…"} »`} />

      <div className="wf-node-row nodrag">
        <PillMenu id={`op-${id}`} openMenu={openMenu} setOpenMenu={setOpenMenu} label={operator.label}>
          {OPERATORS.map((o) => (
            <PopOption
              key={o.id}
              selected={o.id === operator.id}
              onClick={() => {
                updateNodeData(id, { operator: o.id });
                setOpenMenu(null);
              }}
            >
              {o.label}
            </PopOption>
          ))}
        </PillMenu>
      </div>

      <input
        className="wf-node-newfolder-input nodrag"
        placeholder="ex. vidéo"
        value={data.value || ""}
        onChange={(e) => updateNodeData(id, { value: e.target.value })}
      />

      <div className="wf-cond-branches">
        <span className="wf-cond-branch-label wf-cond-then">Si vrai</span>
        <span className="wf-cond-branch-label wf-cond-else">Sinon</span>
      </div>

      <Handle type="source" position={Position.Right} id="then" className="wf-handle wf-handle-then" style={{ top: "78%" }} />
      <Handle type="source" position={Position.Right} id="else" className="wf-handle wf-handle-else" style={{ top: "92%" }} />
      <AddNextButton id={id} kind="condition" handleId="then" topPercent={78} label="Si vrai" />
      <AddNextButton id={id} kind="condition" handleId="else" topPercent={92} label="Sinon" />
    </div>
  );
}
