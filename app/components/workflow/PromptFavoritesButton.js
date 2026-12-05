"use client";

import { useEffect, useState } from "react";
import { PillMenu, PopOption } from "../PillMenu";

const STORAGE_KEY = "planche-prompt-favorites";

function loadFavorites() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
  } catch {
    return [];
  }
}

function saveFavorites(list) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {}
}

// Bibliothèque de prompts réutilisables, commune à tous les nœuds de
// génération — en localStorage (par appareil, comme le reste de Planche
// tant qu'on n'est pas connecté) : cliquer un favori remplace le prompt du
// nœud, « Enregistrer celui-ci » ajoute le prompt courant à la liste.
export default function PromptFavoritesButton({ id, currentPrompt, onApply }) {
  const [open, setOpen] = useState(null);
  const [favorites, setFavorites] = useState([]);

  useEffect(() => {
    setFavorites(loadFavorites());
  }, []);

  const addCurrent = () => {
    const text = (currentPrompt || "").trim();
    if (!text || favorites.some((f) => f.text === text)) return;
    const next = [{ id: `fav-${Date.now()}`, text }, ...favorites].slice(0, 50);
    setFavorites(next);
    saveFavorites(next);
  };

  const removeFavorite = (favId, e) => {
    e.stopPropagation();
    const next = favorites.filter((f) => f.id !== favId);
    setFavorites(next);
    saveFavorites(next);
  };

  return (
    <PillMenu
      id={`favs-${id}`}
      openMenu={open}
      setOpenMenu={setOpen}
      title="Prompts favoris"
      label={
        <span className="wf-fav-star" aria-hidden="true">
          ★
        </span>
      }
    >
      <button type="button" className="wf-fav-add" onClick={addCurrent} disabled={!currentPrompt?.trim()}>
        + Enregistrer le prompt actuel
      </button>
      {favorites.length === 0 && <div className="wf-lib-empty">Aucun favori pour l&apos;instant.</div>}
      {favorites.map((f) => (
        <div key={f.id} className="wf-fav-row">
          <PopOption
            selected={false}
            onClick={() => {
              onApply(f.text);
              setOpen(null);
            }}
          >
            <span className="wf-fav-text">{f.text}</span>
          </PopOption>
          <button type="button" className="wf-lib-del" onClick={(e) => removeFavorite(f.id, e)} aria-label="Supprimer ce favori">
            ×
          </button>
        </div>
      ))}
    </PillMenu>
  );
}
