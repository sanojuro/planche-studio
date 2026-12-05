"use client";

import { useState } from "react";
import { Handle, Position } from "@xyflow/react";
import { PillMenu, PopOption } from "../../PillMenu";
import ModelPickerMenu from "../../ModelPickerMenu";
import VendorLogo from "../../VendorLogo";
import { KIND_META } from "../kinds";
import { useWorkflowContext } from "../WorkflowContext";
import { NodeHeader, AddNextButton } from "./NodeChrome";
import PromptFavoritesButton from "../PromptFavoritesButton";

// Un seul composant pour les 4 types plutôt que 4 quasi-doublons — `type`
// vient du `nodeTypes` React Flow (voir WorkflowCanvas), c'est la clé qu'on
// a enregistrée pour ce nœud.
export default function GenerationNode({ id, data, selected, type }) {
  const kind = type;
  const meta = KIND_META[kind];
  const { updateNodeData, modelOrder, setModelOrderList } = useWorkflowContext();
  const [openMenu, setOpenMenu] = useState(null);
  const catalog = meta.catalog || [];
  const model = catalog.find((m) => m.id === data.modelId) || catalog[0];
  const ratio = data.ratio || model?.aspectRatios?.[0];
  const variations = data.variations || 1;

  return (
    <div className={`wf-node wf-node-gen wf-node-${kind} ${selected ? "selected" : ""}`}>
      {meta.hasTarget && <Handle type="target" position={Position.Left} className="wf-handle" />}
      <NodeHeader id={id} kind={kind} subtitle={model?.name} />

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
          order={modelOrder?.[kind]}
          onReorder={(ids) => setModelOrderList(kind, ids)}
          selectedId={model?.id}
          onSelect={(m) => updateNodeData(id, { modelId: m.id, ratio: undefined })}
        />

        {model?.aspectRatios?.length > 0 && (
          <PillMenu
            id={`ratio-${id}`}
            openMenu={openMenu}
            setOpenMenu={setOpenMenu}
            label={ratio}
          >
            {model.aspectRatios.map((r) => (
              <PopOption
                key={r}
                selected={r === ratio}
                onClick={() => {
                  updateNodeData(id, { ratio: r });
                  setOpenMenu(null);
                }}
              >
                {r}
              </PopOption>
            ))}
          </PillMenu>
        )}

        <div className="wf-variations nodrag" title="Nombre de variations générées par ligne">
          <button
            type="button"
            className="wf-variations-btn"
            onClick={() => updateNodeData(id, { variations: Math.max(1, variations - 1) })}
            disabled={variations <= 1}
            aria-label="Moins de variations"
          >
            −
          </button>
          <span className="wf-variations-count">{variations}×</span>
          <button
            type="button"
            className="wf-variations-btn"
            onClick={() => updateNodeData(id, { variations: Math.min(4, variations + 1) })}
            disabled={variations >= 4}
            aria-label="Plus de variations"
          >
            +
          </button>
        </div>
      </div>

      <div className="wf-node-textarea-wrap nodrag">
        <textarea
          className="wf-node-textarea nowheel"
          placeholder="Prompt — utilise {input} pour la valeur de la ligne"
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
      <AddNextButton id={id} kind={kind} />
    </div>
  );
}
