"use client";

import { useState } from "react";
import { Reorder } from "framer-motion";
import { PillMenu, PopOption } from "./PillMenu";
import VendorLogo from "./VendorLogo";

function IconGrip() {
  return (
    <svg width="10" height="16" viewBox="0 0 10 16" fill="currentColor" aria-hidden="true">
      <circle cx="2.5" cy="2.5" r="1.4" />
      <circle cx="7.5" cy="2.5" r="1.4" />
      <circle cx="2.5" cy="8" r="1.4" />
      <circle cx="7.5" cy="8" r="1.4" />
      <circle cx="2.5" cy="13.5" r="1.4" />
      <circle cx="7.5" cy="13.5" r="1.4" />
    </svg>
  );
}

// Ligne d'un modèle en mode Trier — mirror de SortableModelRow (app/page.js).
function SortableModelRow({ m }) {
  return (
    <Reorder.Item
      value={m}
      as="div"
      className="pop-option pop-option-sortable"
      whileDrag={{ scale: 1.02, boxShadow: "0 10px 28px rgba(0,0,0,0.4)", zIndex: 1 }}
      transition={{ type: "spring", stiffness: 500, damping: 34 }}
    >
      <span className="pop-grip" aria-hidden="true">
        <IconGrip />
      </span>
      <span className="pop-model">
        <span className="pop-model-icon">
          <VendorLogo vendor={m.vendor} logo={m.logo} size={20} />
        </span>
        <span className="pop-model-text">
          <span className="pop-model-name">{m.name}</span>
          {m.desc && <span className="pop-model-desc">{m.desc}</span>}
        </span>
      </span>
    </Reorder.Item>
  );
}

// Ordre choisi en premier, puis le reste du catalogue dans son ordre
// d'origine — mirror d'applyModelOrder (app/page.js), redupliqué ici pour que
// ce composant reste utilisable sans importer page.js.
function applyOrder(catalog, order) {
  if (!order?.length) return catalog;
  const byId = new Map(catalog.map((m) => [m.id, m]));
  const ordered = order.map((mid) => byId.get(mid)).filter(Boolean);
  const seen = new Set(order);
  const rest = catalog.filter((m) => !seen.has(m.id));
  return [...ordered, ...rest];
}

// Sélecteur de modèle avec recherche + tri par glisser-déposer — même
// comportement que le sélecteur du composer principal, pour que l'ordre
// personnalisé choisi une fois (via `order`/`onReorder`, adossés au même
// modelOrder par utilisateur) vaille aussi bien ici que dans les Workflows.
export default function ModelPickerMenu({ id, openMenu, setOpenMenu, label, catalog, order, onReorder, selectedId, onSelect }) {
  const [search, setSearch] = useState("");
  const [sortMode, setSortMode] = useState(false);
  const models = applyOrder(catalog, order);

  return (
    <PillMenu id={id} openMenu={openMenu} setOpenMenu={setOpenMenu} label={label}>
      {!sortMode && (
        <div className="pop-search">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input
            placeholder="Rechercher…"
            aria-label="Rechercher un modèle"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      )}
      <div className="pop-head pop-head-row">
        <span>✦ Modèles</span>
        <button
          type="button"
          className={`pop-sort-toggle ${sortMode ? "active" : ""}`}
          onClick={(e) => {
            e.stopPropagation();
            setSortMode((v) => !v);
          }}
        >
          {sortMode ? "Confirmer" : "Trier"}
        </button>
      </div>
      {sortMode ? (
        <Reorder.Group
          as="div"
          axis="y"
          className="pop-sort-list"
          values={models}
          onReorder={(newModels) => onReorder(newModels.map((m) => m.id))}
        >
          {models.map((m) => (
            <SortableModelRow key={m.id} m={m} />
          ))}
        </Reorder.Group>
      ) : (
        models
          .filter((m) => m.name.toLowerCase().includes(search.toLowerCase()))
          .map((m) => (
            <PopOption
              key={m.id}
              selected={m.id === selectedId}
              onClick={() => {
                onSelect(m);
                setOpenMenu(null);
                setSearch("");
              }}
            >
              <span className="pop-model">
                <span className="pop-model-icon">
                  <VendorLogo vendor={m.vendor} logo={m.logo} size={20} />
                </span>
                <span className="pop-model-text">
                  <span className="pop-model-name">{m.name}</span>
                  {m.desc && <span className="pop-model-desc">{m.desc}</span>}
                </span>
              </span>
            </PopOption>
          ))
      )}
    </PillMenu>
  );
}
