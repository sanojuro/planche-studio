"use client";

import { useState } from "react";
import { PopOption } from "../../PillMenu";
import { KIND_META, validNextKinds } from "../kinds";
import { useWorkflowContext } from "../WorkflowContext";

// Pastille d'état pendant un run — agrégée sur toutes les lignes du batch
// pour CE nœud précis (voir nodeRunStatus dans WorkflowCanvas) : encore des
// lignes en cours → spinner ; sinon au moins un échec → croix rouge (avec le
// message au survol, et en clair juste en dessous du nœud) ; sinon au moins
// un succès → coche. Rien à montrer tant qu'aucun run n'a touché ce nœud.
function NodeRunBadge({ stat }) {
  if (!stat) return null;
  if (stat.running > 0) return <span className="wf-node-status wf-node-status-running" title="En cours" aria-label="En cours" />;
  if (stat.fail > 0) return <span className="wf-node-status wf-node-status-fail" title={stat.error || "Échec"} aria-label="Échec">✕</span>;
  if (stat.success > 0) return <span className="wf-node-status wf-node-status-success" title="Terminé" aria-label="Terminé">✓</span>;
  return null;
}

// En-tête commun à tous les nœuds : badge coloré + icône par type (repérage
// au coup d'œil, à la n8n), titre, sous-titre optionnel, bouton supprimer,
// et l'état du run en cours/dernier vu pour ce nœud.
export function NodeHeader({ id, kind, subtitle }) {
  const { removeNode, nodeRunStatus } = useWorkflowContext();
  const meta = KIND_META[kind];
  const Icon = meta.Icon;
  const stat = nodeRunStatus?.[id];
  return (
    <>
      <div className="wf-node-head">
        <span className="wf-node-icon" style={{ background: meta.color }}>
          <Icon />
        </span>
        <span className="wf-node-titles">
          <span className="wf-node-title">{meta.label}</span>
          {subtitle && <span className="wf-node-subtitle">{subtitle}</span>}
        </span>
        <NodeRunBadge stat={stat} />
        <button
          type="button"
          className="wf-node-del"
          onClick={() => removeNode(id)}
          aria-label="Supprimer ce nœud"
        >
          ×
        </button>
      </div>
      {stat?.fail > 0 && stat.error && <div className="wf-node-error">{stat.error}</div>}
    </>
  );
}

// Bouton « + » à la sortie d'un nœud sans arête encore tracée — le geste
// rapide de n8n pour enchaîner l'étape suivante sans aller chercher la
// palette en haut. Ne propose que les types cohérents avec ce nœud (voir
// validNextKinds) : depuis Voix/Musique, seul Sortie a un sens.
//
// `handleId` : pour un nœud à poignées de sortie nommées (Condition : « Si
// vrai »/« Sinon »), un bouton par poignée — chacun ne regarde que SA propre
// arête, pas celles de l'autre branche. `topPercent` les empile
// verticalement sans se chevaucher.
export function AddNextButton({ id, kind, handleId, topPercent = 50, label }) {
  const { hasOutgoing, addConnectedNode } = useWorkflowContext();
  const [open, setOpen] = useState(false);
  if (hasOutgoing(id, handleId)) return null;
  const options = validNextKinds(kind);

  return (
    <div className="wf-add-next nodrag" style={{ top: `${topPercent}%` }}>
      <button
        type="button"
        className="wf-add-next-btn"
        onClick={() => setOpen((v) => !v)}
        aria-label={label ? `Ajouter la suite (${label})` : "Ajouter la suite"}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        +
      </button>
      {open && (
        <div className="pop-panel wf-add-next-panel" role="menu">
          <div className="pop-head">✦ Ajouter</div>
          {options.map((k) => {
            const OptIcon = KIND_META[k].Icon;
            return (
              <PopOption
                key={k}
                selected={false}
                onClick={() => {
                  addConnectedNode(id, k, handleId);
                  setOpen(false);
                }}
              >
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
  );
}
