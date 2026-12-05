"use client";

import { useCallback, useState } from "react";
import { BaseEdge, EdgeLabelRenderer, getBezierPath, useReactFlow } from "@xyflow/react";
import { PopOption } from "../../PillMenu";
import { KIND_META, validNextKinds } from "../kinds";

let seq = 0;
function newId(prefix) {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq}`;
}

// Types insérables au milieu d'une arête déjà tracée : il faut qu'ils
// puissent RECEVOIR (hasTarget) ce que le nœud source envoie ET RENVOYER
// (hasSource) quelque chose que le nœud cible accepte — en pratique, ça
// exclut Entrée (jamais de cible) et Sortie (jamais de source), ne laisse
// que Image/Vidéo, cohérent avec les règles déjà posées dans kinds.js.
function validInsertKinds(sourceType, targetType) {
  return Object.keys(KIND_META).filter((k) => {
    const meta = KIND_META[k];
    if (!meta.hasTarget || !meta.hasSource) return false;
    if (!validNextKinds(sourceType).includes(k)) return false;
    if (!validNextKinds(k).includes(targetType)) return false;
    return true;
  });
}

// Arête avec un bouton « + » qui apparaît en s'approchant (survol d'une
// piste large et invisible, la ligne visible de 1.5px étant trop fine à
// viser) — insère un nœud pile au milieu, sans repasser par la palette.
export default function AddOnEdge({
  id,
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerEnd,
  style,
}) {
  const { getNode, setNodes, setEdges } = useReactFlow();
  const [hovered, setHovered] = useState(false);
  const [open, setOpen] = useState(false);
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });

  const sourceNode = getNode(source);
  const targetNode = getNode(target);
  const options = sourceNode && targetNode ? validInsertKinds(sourceNode.type, targetNode.type) : [];

  const insertNode = useCallback(
    (kind) => {
      if (!sourceNode || !targetNode) return;
      const newNodeId = newId(kind);
      const position = {
        x: (sourceNode.position.x + targetNode.position.x) / 2,
        y: (sourceNode.position.y + targetNode.position.y) / 2,
      };
      setNodes((nds) => [...nds, { id: newNodeId, type: kind, position, data: {} }]);
      setEdges((eds) => [
        ...eds.filter((e) => e.id !== id),
        { id: newId("edge"), source, target: newNodeId, type: "addOn", markerEnd, style },
        { id: newId("edge"), source: newNodeId, target, type: "addOn", markerEnd, style },
      ]);
      setOpen(false);
      setHovered(false);
    },
    [sourceNode, targetNode, setNodes, setEdges, id, source, target, markerEnd, style]
  );

  // Reprend l'épaisseur/couleur d'accent déjà posées pour le survol du
  // bouton « + » (voir la piste large juste dessous) — l'arête ET sa flèche
  // s'éclairent en même temps, pour que le survol se voie même avant que le
  // curseur touche le petit cercle.
  const active = hovered || open;
  const edgeStyle = active ? { ...style, stroke: "var(--accent)", strokeWidth: 2 } : style;
  const edgeMarkerEnd = active && markerEnd ? { ...markerEnd, color: "var(--accent)" } : markerEnd;

  return (
    <>
      <BaseEdge id={id} path={edgePath} markerEnd={edgeMarkerEnd} style={edgeStyle} />
      <path
        d={edgePath}
        fill="none"
        stroke="transparent"
        strokeWidth={24}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      />
      {(hovered || open) && options.length > 0 && (
        <EdgeLabelRenderer>
          <div
            className="wf-edge-add nodrag nopan"
            style={{
              position: "absolute",
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: "all",
            }}
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
          >
            <button
              type="button"
              className="wf-add-next-btn"
              onClick={() => setOpen((v) => !v)}
              aria-label="Insérer un nœud"
              aria-haspopup="menu"
              aria-expanded={open}
            >
              +
            </button>
            {open && (
              <div className="pop-panel wf-add-next-panel wf-edge-add-panel" role="menu">
                <div className="pop-head">✦ Insérer</div>
                {options.map((k) => {
                  const OptIcon = KIND_META[k].Icon;
                  return (
                    <PopOption key={k} selected={false} onClick={() => insertNode(k)}>
                      <span className="wf-add-next-option">
                        <span className="wf-node-icon wf-node-icon-sm" style={{ background: KIND_META[k].color }}>
                          <OptIcon />
                        </span>
                        {KIND_META[k].label}
                      </span>
                    </PopOption>
                  );
                })}
              </div>
            )}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
