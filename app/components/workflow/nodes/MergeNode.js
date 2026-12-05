"use client";

import { useState } from "react";
import { Handle, Position } from "@xyflow/react";
import VendorLogo from "../../VendorLogo";
import ModelPickerMenu from "../../ModelPickerMenu";
import { KIND_META } from "../kinds";
import { useWorkflowContext } from "../WorkflowContext";
import { NodeHeader, AddNextButton } from "./NodeChrome";
import PromptFavoritesButton from "../PromptFavoritesButton";

// Nœud Fusion : combine deux images (A + B) — ex. avant/après côte à côte,
// ou produit détouré posé sur un fond — via un modèle d'édition d'image qui
// reçoit les deux comme références (même mécanique que l'édition d'image
// multi-référence déjà utilisée ailleurs dans l'app). Le prompt décrit
// COMMENT les combiner, puisque « A »/« B » ne sont pas du texte à
// substituer mais les deux images elles-mêmes.
export default function MergeNode({ id, data, selected }) {
  const { updateNodeData, modelOrder, setModelOrderList } = useWorkflowContext();
  const [openMenu, setOpenMenu] = useState(null);
  const catalog = KIND_META.image.catalog;
  const model = catalog.find((m) => m.id === data.modelId) || catalog[0];

  return (
    <div className={`wf-node wf-node-merge ${selected ? "selected" : ""}`}>
      <Handle type="target" position={Position.Left} id="a" className="wf-handle" style={{ top: "38%" }} />
      <Handle type="target" position={Position.Left} id="b" className="wf-handle" style={{ top: "62%" }} />
      <span className="wf-merge-label wf-merge-a">A</span>
      <span className="wf-merge-label wf-merge-b">B</span>

      <NodeHeader id={id} kind="merge" subtitle={model?.name} />

      <div className="wf-node-row nodrag">
        <ModelPickerMenu
          id={`model-${id}`}
          openMenu={openMenu}
          setOpenMenu={setOpenMenu}
          label={
            model ? (
              <>
                <span className="c-pill-badge">
                  <VendorLogo vendor={model.vendor} logo={model.logo} size={14} />
                </span>
                {model.name}
              </>
            ) : (
              "Modèle"
            )
          }
          catalog={catalog}
          order={modelOrder?.image}
          onReorder={(ids) => setModelOrderList("image", ids)}
          selectedId={model?.id}
          onSelect={(m) => updateNodeData(id, { modelId: m.id })}
        />
      </div>

      <div className="wf-node-textarea-wrap nodrag">
        <textarea
          className="wf-node-textarea nowheel"
          placeholder="Comment combiner A et B — ex. « A et B côte à côte », « B en arrière-plan de A »"
          value={data.promptTemplate || ""}
          onChange={(e) => updateNodeData(id, { promptTemplate: e.target.value })}
          rows={3}
        />
        <div className="wf-node-textarea-tools">
          <PromptFavoritesButton
            id={id}
            currentPrompt={data.promptTemplate}
            onApply={(text) => updateNodeData(id, { promptTemplate: text })}
          />
        </div>
      </div>

      <Handle type="source" position={Position.Right} className="wf-handle" />
      <AddNextButton id={id} kind="merge" />
    </div>
  );
}
