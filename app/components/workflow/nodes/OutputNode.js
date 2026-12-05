"use client";

import { useState } from "react";
import { Handle, Position } from "@xyflow/react";
import { PillMenu, PopOption } from "../../PillMenu";
import { useWorkflowContext } from "../WorkflowContext";
import { NodeHeader } from "./NodeChrome";

// Nœud terminal : range le résultat de la ou des branches qui y arrivent
// dans un Dossier existant (réutilise createFolder/addToFolder de l'app —
// pas de nouveau concept "Projet"). Accepte plusieurs arêtes entrantes.
export default function OutputNode({ id, data, selected }) {
  const { updateNodeData, folders, createFolder } = useWorkflowContext();
  const [openMenu, setOpenMenu] = useState(null);
  const [newFolderName, setNewFolderName] = useState("");
  const folder = folders.find((f) => f.id === data.folderId);

  return (
    <div className={`wf-node wf-node-output ${selected ? "selected" : ""}`}>
      <Handle type="target" position={Position.Left} className="wf-handle" />
      <NodeHeader id={id} kind="output" subtitle={folder?.name} />

      <div className="wf-node-row nodrag">
        <PillMenu
          id={`folder-${id}`}
          openMenu={openMenu}
          setOpenMenu={setOpenMenu}
          label={folder ? folder.name : "Choisir un dossier"}
        >
          {folders.length === 0 && (
            <div className="pop-head">Aucun dossier pour l'instant</div>
          )}
          {folders.map((f) => (
            <PopOption
              key={f.id}
              selected={f.id === data.folderId}
              onClick={() => {
                updateNodeData(id, { folderId: f.id });
                setOpenMenu(null);
              }}
            >
              {f.name}
            </PopOption>
          ))}
          <div className="pop-head">✦ Nouveau dossier</div>
          <div className="wf-node-newfolder">
            <input
              className="wf-node-newfolder-input"
              placeholder="Nom du dossier…"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || !newFolderName.trim()) return;
                const newId = createFolder(newFolderName.trim());
                if (newId) updateNodeData(id, { folderId: newId });
                setNewFolderName("");
                setOpenMenu(null);
              }}
            />
          </div>
        </PillMenu>
      </div>
    </div>
  );
}
