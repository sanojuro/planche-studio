// Logique pure du moteur d'exécution des Workflows — aucune dépendance
// navigateur ni base de données, pour rester testable et partagée entre
// app/api/workflow/run et app/api/workflow/callback sans dupliquer les
// règles déjà posées côté canvas (app/components/workflow/kinds.js).

// Ordre topologique de Kahn, PAR NŒUD (pas par poignée) : suffisant pour
// savoir dans quel ordre créer les tâches, la logique de poignée nommée
// (Condition/Fusion) est gérée séparément dans buildNodeOpts/routing.
export function topoOrder(nodes, edges) {
  const indeg = new Map(nodes.map((n) => [n.id, 0]));
  const children = new Map(nodes.map((n) => [n.id, []]));
  for (const e of edges) {
    if (!indeg.has(e.target) || !children.has(e.source)) continue;
    indeg.set(e.target, (indeg.get(e.target) || 0) + 1);
    children.get(e.source).push(e);
  }
  const queue = nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id);
  const order = [];
  const indegCopy = new Map(indeg);
  while (queue.length) {
    const id = queue.shift();
    order.push(id);
    for (const e of children.get(id) || []) {
      indegCopy.set(e.target, indegCopy.get(e.target) - 1);
      if (indegCopy.get(e.target) === 0) queue.push(e.target);
    }
  }
  // Un nœud absent de `order` (graphe cyclique) est simplement ignoré par
  // l'appelant plutôt que de faire échouer tout le run.
  return order;
}

// Un même `{input}`/`{nom}` partout — la même syntaxe que celle déjà promise
// dans les placeholders du canvas (SourceNode/GenerationNode/MergeNode).
export function resolveTemplate(template, rowValue, variables) {
  let out = String(template || "");
  out = out.split("{input}").join(rowValue ?? "");
  for (const v of variables || []) {
    if (v?.key) out = out.split(`{${v.key}}`).join(v.value ?? "");
  }
  return out;
}

const OPERATORS = {
  contains: (a, b) => a.includes(b),
  equals: (a, b) => a === b,
  starts_with: (a, b) => a.startsWith(b),
};

// Vrai/faux pour un nœud Condition — même trio d'opérateurs que
// ConditionNode.js (contains/equals/starts_with), appliqué à la valeur
// TEXTE reçue (celle de la ligne, transmise telle quelle par Entrée).
export function evalCondition(receivedText, data) {
  const op = OPERATORS[data?.operator] || OPERATORS.contains;
  return op(String(receivedText ?? ""), String(data?.value ?? ""));
}

// Types qui déclenchent un vrai appel kie.ai (tâche asynchrone) — les
// autres (source/reference/condition/output) se résolvent sans file
// d'attente, voir buildInitialRowState et advanceRow.
export const GENERATIVE_KINDS = new Set(["image", "video", "speech", "music", "merge"]);

// État de départ d'une ligne : Entrée et Image de référence n'ont rien à
// attendre (leur "résultat" est déjà connu au moment du clic sur Lancer),
// donc marqués `success` d'emblée — ça amorce la propagation dès le
// premier passage de advanceRow sans code spécial.
export function buildInitialNodeStates(nodes, rowValue) {
  const states = {};
  for (const n of nodes) {
    if (n.type === "source") {
      states[n.id] = { status: "success", resultText: rowValue };
    } else if (n.type === "reference") {
      states[n.id] = n.data?.url
        ? { status: "success", resultUrl: n.data.url }
        : { status: "fail", error: "Aucune image de référence chargée." };
    } else {
      states[n.id] = { status: "pending" };
    }
  }
  return states;
}

// Résultats (texte ou URL) des parents d'un nœud, dans l'ordre de ses
// arêtes entrantes — sert à la fois de `refs` (image/vidéo/fusion) et de
// valeur transmise (Condition, dont la seule sortie est un passe-plat).
function parentResults(nodeId, edges, nodeStates, handleId) {
  return edges
    .filter((e) => e.target === nodeId && (handleId === undefined || (e.targetHandle || null) === handleId))
    .map((e) => nodeStates[e.source])
    .filter((s) => s?.status === "success");
}

// Une passe d'avancement sur UNE ligne : résout tout ce qui peut l'être sans
// appel réseau (Condition), et retourne la liste des nœuds génératifs
// désormais prêts à lancer une tâche kie.ai (tous leurs parents en succès,
// eux-mêmes encore `pending`). Rappelée après chaque callback jusqu'à ce
// qu'il n'y ait plus rien à démarrer.
export function advanceRow(nodes, edges, nodeStates, rowValue, variables) {
  const ready = [];
  let changed = true;
  while (changed) {
    changed = false;
    for (const n of nodes) {
      const state = nodeStates[n.id];
      if (!state || state.status !== "pending") continue;

      const incoming = edges.filter((e) => e.target === n.id);
      const parents = incoming.map((e) => nodeStates[e.source]);
      if (incoming.length > 0 && parents.some((p) => !p || p.status === "pending")) continue; // pas encore tous résolus
      if (incoming.length > 0 && parents.every((p) => p.status !== "success")) {
        // Tous les parents sont arrivés à un état terminal, aucun n'a réussi
        // (échec, ou branche Condition non retenue) : ce nœud ne tournera
        // jamais — on l'annonce plutôt que de le laisser "pending" pour rien.
        nodeStates[n.id] = { status: "skipped" };
        changed = true;
        continue;
      }

      if (n.type === "loop") {
        // Relais transparent au niveau de l'exécution : la vraie
        // multiplication (une ligne de base → N lignes, une par variante) a
        // déjà eu lieu en amont, côté route (voir expandRowsWithLoop) —
        // avant que cette ligne précise n'existe. Ici, pour CETTE ligne déjà
        // expansée, le nœud Loop ne fait que transmettre le texte reçu, comme
        // Condition sans le branchement.
        const input = parentResults(n.id, edges, nodeStates)[0];
        nodeStates[n.id] = { status: "success", resultText: input?.resultText };
        changed = true;
        continue;
      }

      if (n.type === "condition") {
        const input = parentResults(n.id, edges, nodeStates)[0];
        const truthy = evalCondition(input?.resultText, n.data);
        nodeStates[n.id] = { status: "success", resultText: input?.resultText, branch: truthy ? "then" : "else" };
        changed = true;
        // La branche NON retenue est explicitement fermée : sans ça, ses
        // enfants resteraient "pending" indéfiniment (aucun parent en échec
        // à détecter, juste un parent qui n'alimente jamais leur poignée).
        const otherHandle = truthy ? "else" : "then";
        for (const e of edges) {
          if (e.source === n.id && (e.sourceHandle || null) === otherHandle) {
            if (nodeStates[e.target]?.status === "pending") nodeStates[e.target] = { status: "skipped" };
          }
        }
        continue;
      }

      if (n.type === "output") {
        // Le type de CHAQUE url (pas un seul type pour tout le nœud) : un
        // Sortie peut être nourri par plusieurs branches de nature
        // différente (ex. une branche Image et une branche Voix en
        // parallèle) — insert_workflow_generation a besoin du bon type par
        // résultat, pas d'une valeur unique approximative.
        const items = [];
        for (const e of incoming) {
          const parent = nodeStates[e.source];
          if (parent?.status !== "success") continue;
          const kind = nodes.find((x) => x.id === e.source)?.type === "merge" ? "image" : nodes.find((x) => x.id === e.source)?.type;
          const urls = parent.resultUrls || (parent.resultUrl ? [parent.resultUrl] : []);
          for (const u of urls) items.push({ url: u, kind });
        }
        nodeStates[n.id] = { status: "success", items };
        changed = true;
        continue;
      }

      if (GENERATIVE_KINDS.has(n.type)) {
        ready.push(n.id);
      }
    }
  }
  return ready;
}

// Même extraction que app/api/mcp/[[...slug]]/route.js (dupliquée là-bas
// aussi, voir son commentaire : MCP et l'app web sont deux implémentations
// indépendantes qui ne partagent que le catalogue) — Suno ne renvoie pas la
// forme générique `{resultUrls:[...]}` mais son propre format natif
// `{data:[{audio_url, duration, ...}]}`.
export function extractResultUrls(resultJson) {
  let parsed = {};
  try {
    parsed = JSON.parse(resultJson || "{}");
  } catch {
    return [];
  }
  const depuisSuno = Array.isArray(parsed.data)
    ? parsed.data.map((t) => t.audio_url || t.audioUrl || t.url).filter(Boolean)
    : null;
  const depuisPistes = Array.isArray(parsed.resultObject?.tracks)
    ? parsed.resultObject.tracks.map((t) => t.audio_url || t.audioUrl || t.url).filter(Boolean)
    : null;
  return (
    depuisSuno ||
    parsed.resultUrls ||
    parsed.result_urls ||
    parsed.resultObject?.resultUrls ||
    parsed.resultObject?.audioUrls ||
    depuisPistes ||
    []
  );
}

// Fusionne les variables globales du graphe avec celles propres à UNE ligne
// (import CSV, ou variante posée par un nœud Loop/Multiply — voir
// expandRowsWithLoop) : la ligne gagne en cas de même clé, sans perdre les
// variables globales qu'elle ne redéfinit pas.
export function mergeRowVariables(variables, rowVariables) {
  if (!rowVariables?.length) return variables || [];
  const overridden = new Set(rowVariables.map((v) => v.key));
  return [...(variables || []).filter((v) => !overridden.has(v.key)), ...rowVariables];
}

// Un seul nœud "loop" est honoré par run (voir LoopNode.js) : multiplie
// chaque ligne de base par ses variantes, en ajoutant/écrasant la variable
// `variableKey` pour chaque copie (ex. {style} → "realistic", "illustration",
// "3D render", "watercolor" — 4 lignes au lieu d'1, même valeur de départ).
// D'éventuels nœuds Loop suivants sont ignorés plutôt que de combiner
// plusieurs multiplicateurs à la fois.
export function expandRowsWithLoop(baseRows, nodes) {
  const loopNode = (nodes || []).find((n) => n.type === "loop");
  if (!loopNode) return baseRows;
  const key = (loopNode.data?.variableKey || "style").trim() || "style";
  const variants = (loopNode.data?.values || "").split("\n").map((v) => v.trim()).filter(Boolean);
  if (!variants.length) return baseRows;
  return baseRows.flatMap((r) =>
    variants.map((variant) => ({
      value: r.value,
      variantLabel: variant,
      variables: [...(r.variables || []).filter((v) => v.key !== key), { key, value: variant }],
    }))
  );
}

// Construit exactement l'objet attendu par `buildRequest` (lib/models.js)
// pour UN nœud génératif d'une ligne donnée — même contrat que le reste de
// l'app (generate/generateAudio dans app/page.js), pour ne dupliquer aucune
// règle de modèle ici.
export function buildNodeOpts(node, edges, nodeStates, rowValue, variables) {
  const prompt = resolveTemplate(node.data?.promptTemplate, rowValue, variables);
  const refs = parentResults(node.id, edges, nodeStates)
    .map((r) => r.resultUrl)
    .filter(Boolean);
  return {
    prompt,
    ratio: node.data?.ratio,
    resolution: node.data?.ratio,
    duration: node.data?.duration,
    mode: node.data?.mode,
    audio: node.data?.audio,
    refs,
  };
}
