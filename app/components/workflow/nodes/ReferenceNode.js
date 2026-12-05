"use client";

import { useRef, useState } from "react";
import { Handle, Position } from "@xyflow/react";
import { useWorkflowContext } from "../WorkflowContext";
import { NodeHeader, AddNextButton } from "./NodeChrome";

// Nœud Image de référence : une image fixe, uploadée une fois, que le
// modèle doit suivre (style, composition, couleurs) pour CHAQUE ligne du
// batch — contrairement à l'Entrée, elle ne change pas d'une génération à
// l'autre. Ne se connecte qu'à ce qui sait consommer une image (voir
// validNextKinds dans kinds.js).
export default function ReferenceNode({ id, data, selected }) {
  const { updateNodeData, uploadImage } = useWorkflowContext();
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef(null);

  const handleFile = async (file) => {
    if (!file) return;
    if (!file.type?.startsWith("image/")) {
      setError("Ce fichier n'est pas une image.");
      return;
    }
    setError("");
    setUploading(true);
    try {
      const url = await uploadImage(file);
      updateNodeData(id, { url });
    } catch (e) {
      setError(e.message || "Échec de l'upload.");
    }
    setUploading(false);
  };

  return (
    <div className={`wf-node wf-node-reference ${selected ? "selected" : ""}`}>
      <NodeHeader id={id} kind="reference" subtitle={data.url ? "Image chargée" : "Aucune image"} />

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="wf-node-file-input"
        onChange={(e) => handleFile(e.target.files?.[0])}
      />

      {/* Glisser une image depuis le Finder dépose directement ici — même
          effet que le bouton, juste plus rapide quand on a déjà le fichier
          ouvert dans une fenêtre. */}
      <div
        className={`wf-ref-drop nodrag ${dragOver ? "wf-ref-drop-active" : ""}`}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setDragOver(false);
          handleFile(e.dataTransfer.files?.[0]);
        }}
      >
        {data.url ? (
          <button
            type="button"
            className="wf-ref-thumb"
            onClick={() => inputRef.current?.click()}
            title="Changer l'image"
          >
            <img src={data.url} alt="Référence" />
            <span className="wf-ref-thumb-overlay">Changer</span>
          </button>
        ) : (
          <button
            type="button"
            className="wf-ref-upload"
            onClick={() => inputRef.current?.click()}
            disabled={uploading}
          >
            {uploading ? "Envoi…" : dragOver ? "Dépose l'image ici" : "+ Choisir ou glisser une image"}
          </button>
        )}
      </div>
      {error && <div className="wf-node-error">{error}</div>}

      <Handle type="source" position={Position.Right} className="wf-handle" />
      <AddNextButton id={id} kind="reference" />
    </div>
  );
}
