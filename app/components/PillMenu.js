"use client";

// Un popover de pill (modèle, format, qualité…) ancré à gauche de sa pastille
// sortait de l'écran dès que la pastille n'était pas tout à gauche de la
// barre — le format et la qualité, plus loin dans la rangée, débordaient
// systématiquement sur mobile. Même principe que `placeCardMenu` (app/page.js) :
// on mesure à l'ouverture et on bascule côté droit si besoin.
function placePopPanel(node) {
  if (!node) return;
  node.classList.remove("pop-panel-flip");
  const r = node.getBoundingClientRect();
  if (r.right > window.innerWidth - 8) node.classList.add("pop-panel-flip");
}

export function PillMenu({ id, openMenu, setOpenMenu, label, title, children }) {
  const open = openMenu === id;
  return (
    <div className="pop-wrap">
      <button
        type="button"
        className={`c-pill ${open ? "open" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        // Pas d'aria-label ici : il masquerait la valeur affichée dans le
        // bouton (« Auto », « 1K »…), qui est justement l'information utile.
        title={typeof title === "string" ? title : undefined}
        onClick={() => setOpenMenu(open ? null : id)}
      >
        {label}
        {/* Un caractère "▾" à 9px devient un point illisible selon la police —
            un tracé vectoriel reste net à n'importe quelle taille. */}
        <svg className="c-pill-caret" width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div
          ref={placePopPanel}
          // `nowheel`/`nodrag` : sans effet en dehors d'un canvas React Flow
          // (aucune règle ne cible ces classes ailleurs), mais à l'intérieur
          // d'un nœud Workflow, React Flow interceptait la molette pour
          // zoomer le canvas au lieu de faire défiler cette liste — la liste
          // de modèles semblait alors bloquée dès qu'elle dépassait la
          // hauteur visible.
          className={`pop-panel pop-panel-${id} nowheel nodrag`}
          role="menu"
          aria-label={typeof title === "string" ? title : undefined}
        >
          {title && <div className="pop-head">{title}</div>}
          {children}
        </div>
      )}
    </div>
  );
}

export function PopOption({ selected, onClick, children }) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={selected}
      className={`pop-option ${selected ? "selected" : ""}`}
      onClick={onClick}
    >
      {children}
      {selected && <span className="pop-check" aria-hidden="true">✓</span>}
    </button>
  );
}
