"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  Controls,
  ConnectionLineType,
  addEdge,
  useNodesState,
  useEdgesState,
  useReactFlow,
  MarkerType,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { WorkflowContext } from "./workflow/WorkflowContext";
import { KIND_META, validNextKinds } from "./workflow/kinds";
import { estimateCost } from "../../lib/models";
import { supabase } from "../../lib/supabase";
import SourceNode from "./workflow/nodes/SourceNode";
import GenerationNode from "./workflow/nodes/GenerationNode";
import OutputNode from "./workflow/nodes/OutputNode";
import ReferenceNode from "./workflow/nodes/ReferenceNode";
import ConditionNode from "./workflow/nodes/ConditionNode";
import LoopNode from "./workflow/nodes/LoopNode";
import MergeNode from "./workflow/nodes/MergeNode";
import NoteNode from "./workflow/nodes/NoteNode";
import AddOnEdge from "./workflow/edges/AddOnEdge";

// Stables en dehors du composant : React Flow avertit (et perd l'état de
// glisser-déposer) si `nodeTypes`/`edgeTypes` changent d'identité entre deux
// rendus.
const NODE_TYPES = {
  source: SourceNode,
  reference: ReferenceNode,
  condition: ConditionNode,
  loop: LoopNode,
  merge: MergeNode,
  image: GenerationNode,
  video: GenerationNode,
  speech: GenerationNode,
  music: GenerationNode,
  output: OutputNode,
  note: NoteNode,
};

const EDGE_TYPES = { addOn: AddOnEdge };

const PALETTE_KINDS = ["source", "reference", "condition", "loop", "image", "video", "speech", "music", "merge", "output", "note"];

// Config de départ propre à certains types — les autres se contentent de
// `{}` (leurs composants savent retomber sur un premier modèle du
// catalogue). Sans ça, un nouveau nœud Condition affichait « contient
// "…" » — vide et peu engageant.
function defaultDataFor(kind) {
  if (kind === "condition") return { operator: "contains", value: "vidéo" };
  if (kind === "loop") return { variableKey: "style", values: "" };
  return {};
}

// Un batch de N lignes traité par un nœud à V variations coûte V× le prix
// d'UNE génération, par ligne — indépendant du nombre réel de branches
// visitées (l'exécution, pas encore construite, décidera qui tourne
// vraiment). Affiché comme un ordre de grandeur, pas une facture exacte. Un
// nœud Boucle multiplie ce nombre de lignes par son nombre de variantes,
// exactement comme il le fera à l'exécution (voir expandRowsWithLoop).
function estimateWorkflowCost(nodes) {
  const sourceRowCount = nodes
    .filter((n) => n.type === "source")
    .reduce((sum, n) => sum + (n.data?.text || "").split("\n").filter((l) => l.trim()).length, 0) || 1;

  const loopNode = nodes.find((n) => n.type === "loop");
  const loopMultiplier = loopNode
    ? Math.max(1, (loopNode.data?.values || "").split("\n").filter((l) => l.trim()).length)
    : 1;
  const rowCount = sourceRowCount * loopMultiplier;

  let total = 0;
  for (const n of nodes) {
    const catalog = KIND_META[n.type]?.catalog || (n.type === "merge" ? KIND_META.image.catalog : null);
    if (!catalog) continue;
    const model = catalog.find((m) => m.id === n.data?.modelId) || catalog[0];
    if (!model) continue;
    const variations = n.data?.variations || 1;
    const perUnit = estimateCost(model, {
      ratio: n.data?.ratio,
      resolution: n.data?.ratio,
      duration: n.data?.duration,
      mode: n.data?.mode,
      audio: n.data?.audio,
      refs: [],
      prompt: n.data?.promptTemplate || "",
    });
    total += perUnit * variations * rowCount;
  }
  return { total: Math.round(total), rowCount };
}

// Type MIME custom pour le drag-and-drop palette → canvas : évite toute
// collision avec un glisser-déposer de fichier ou de texte natif du
// navigateur, qui porterait d'autres types (Files, text/plain…).
const DND_MIME = "application/planche-node-kind";

const EDGE_OPTIONS = {
  type: "addOn",
  markerEnd: { type: MarkerType.ArrowClosed, color: "var(--text-faint)", width: 16, height: 16 },
  style: { strokeWidth: 1.5, stroke: "var(--text-faint)" },
};

let seq = 0;
function newId(prefix) {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq}`;
}

// Petit bip synthétisé — pas de fichier audio à héberger, un simple
// oscillateur suffit à signaler « c'est fini » sans quitter la page.
function playChime() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.connect(g);
    g.connect(ctx.destination);
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.15, ctx.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5);
    o.start();
    o.stop(ctx.currentTime + 0.5);
  } catch {}
}

// Notification navigateur quand le run se termine hors onglet actif — la
// permission est demandée au clic sur « Lancer » (geste utilisateur requis
// par les navigateurs), jamais au chargement de la page.
function notifyRunFinished(rows) {
  playChime();
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const total = rows?.length || 0;
  const failed = (rows || []).filter((r) => r.status === "failed").length;
  try {
    new Notification("Workflow terminé", {
      body: failed > 0 ? `${total - failed}/${total} lignes réussies, ${failed} en échec.` : `${total} ligne${total !== 1 ? "s" : ""} terminée${total !== 1 ? "s" : ""}.`,
      icon: "/icon.svg",
    });
  } catch {}
}

// « il y a 3 min » plutôt qu'un horodatage brut — cohérent avec le reste de
// l'historique de Planche, plus lisible dans une liste courte.
function relativeTime(ts) {
  if (!ts) return "";
  const diff = Math.max(0, Date.now() - ts);
  const min = Math.round(diff / 60000);
  if (min < 1) return "à l'instant";
  if (min < 60) return `il y a ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `il y a ${h} h`;
  const d = Math.round(h / 24);
  return `il y a ${d} j`;
}

function starterGraph() {
  const src = newId("source");
  const img = newId("image");
  const out = newId("output");
  return {
    nodes: [
      { id: src, type: "source", position: { x: 40, y: 160 }, data: { text: "" } },
      { id: img, type: "image", position: { x: 380, y: 120 }, data: {} },
      { id: out, type: "output", position: { x: 740, y: 160 }, data: {} },
    ],
    edges: [
      { id: newId("edge"), source: src, target: img, ...EDGE_OPTIONS },
      { id: newId("edge"), source: img, target: out, ...EDGE_OPTIONS },
    ],
  };
}

// Modèles prêts à charger — un point de départ, pas un compte utilisateur :
// non enregistrés tant qu'on ne clique pas Enregistrer, distincts de
// « Charger » (qui liste les workflows DÉJÀ sauvés sur le compte).
const TEMPLATES = [
  {
    name: "Batch statiques",
    build: starterGraph,
  },
  {
    name: "Batch UGC",
    build: () => {
      const src = newId("source");
      const img = newId("image");
      const vid = newId("video");
      const voice = newId("speech");
      const out = newId("output");
      return {
        nodes: [
          { id: src, type: "source", position: { x: 40, y: 220 }, data: { text: "" } },
          { id: img, type: "image", position: { x: 380, y: 120 }, data: {} },
          { id: vid, type: "video", position: { x: 720, y: 120 }, data: {} },
          { id: voice, type: "speech", position: { x: 380, y: 380 }, data: {} },
          { id: out, type: "output", position: { x: 1060, y: 220 }, data: {} },
        ],
        edges: [
          { id: newId("edge"), source: src, target: img, ...EDGE_OPTIONS },
          { id: newId("edge"), source: img, target: vid, ...EDGE_OPTIONS },
          { id: newId("edge"), source: vid, target: out, ...EDGE_OPTIONS },
          { id: newId("edge"), source: src, target: voice, ...EDGE_OPTIONS },
          { id: newId("edge"), source: voice, target: out, ...EDGE_OPTIONS },
        ],
      };
    },
  },
  {
    name: "Pipeline ad complète",
    build: () => {
      const src = newId("source");
      const img = newId("image");
      const vid = newId("video");
      const music = newId("music");
      const out = newId("output");
      return {
        nodes: [
          { id: src, type: "source", position: { x: 40, y: 220 }, data: { text: "" } },
          { id: img, type: "image", position: { x: 380, y: 120 }, data: {} },
          { id: vid, type: "video", position: { x: 720, y: 120 }, data: {} },
          { id: music, type: "music", position: { x: 380, y: 380 }, data: {} },
          { id: out, type: "output", position: { x: 1060, y: 220 }, data: {} },
        ],
        edges: [
          { id: newId("edge"), source: src, target: img, ...EDGE_OPTIONS },
          { id: newId("edge"), source: img, target: vid, ...EDGE_OPTIONS },
          { id: newId("edge"), source: vid, target: out, ...EDGE_OPTIONS },
          { id: newId("edge"), source: src, target: music, ...EDGE_OPTIONS },
          { id: newId("edge"), source: music, target: out, ...EDGE_OPTIONS },
        ],
      };
    },
  },
];

function WorkflowCanvasInner({
  user,
  authHeaders,
  folders,
  createFolder,
  workflows,
  saveWorkflow,
  deleteWorkflow,
  modelOrder,
  setModelOrderList,
  toggleFav = () => {},
  metaOf = () => ({ fav: false }),
}) {
  const initial = useMemo(() => starterGraph(), []);
  const [nodes, setNodes, onNodesChange] = useNodesState(initial.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initial.edges);
  const [activeId, setActiveId] = useState(null);
  const [name, setName] = useState("Nouveau workflow");
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [variablesOpen, setVariablesOpen] = useState(false);
  const [variables, setVariables] = useState([]); // [{key, value}] — {var} dans les prompts
  const [justSaved, setJustSaved] = useState(false);
  const [runId, setRunId] = useState(null);
  const [runStatus, setRunStatus] = useState(null); // {graph, rows, status}
  const [runError, setRunError] = useState("");
  const [runLoading, setRunLoading] = useState(false);
  const [pollEpoch, setPollEpoch] = useState(0);
  const [runsOpen, setRunsOpen] = useState(false);
  const [pastRuns, setPastRuns] = useState([]);
  // Masqués localement de la galerie du run affiché (le "dislike" léger, pas
  // persisté — se réinitialise dès qu'on regarde un autre run) : voir
  // hiddenResults ci-dessous.
  const [hiddenResults, setHiddenResults] = useState(() => new Set());
  const runStatusRef = useRef(null);
  const { screenToFlowPosition } = useReactFlow();

  useEffect(() => {
    setHiddenResults(new Set());
  }, [runId]);

  useEffect(() => {
    runStatusRef.current = runStatus;
  }, [runStatus]);

  // Sonde légère tant que le canvas est ouvert — purement pour l'affichage :
  // l'exécution elle-même avance via les webhooks kie.ai (voir
  // app/api/workflow/callback), même si cet onglet est fermé entre-temps.
  useEffect(() => {
    if (!runId) return;
    let cancelled = false;
    const tick = async () => {
      if (cancelled || !supabase) return;
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) return;
      try {
        const res = await fetch(`/api/workflow/run/${runId}`, {
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        const json = await res.json();
        if (cancelled || !res.ok) return;
        const wasRunning = runStatusRef.current?.status === "running";
        setRunStatus(json);
        if (wasRunning && json.status !== "running") notifyRunFinished(json.rows);
      } catch {}
    };
    tick();
    const interval = setInterval(() => {
      if (runStatusRef.current && runStatusRef.current.status !== "running") {
        clearInterval(interval);
        return;
      }
      tick();
    }, 4000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [runId, pollEpoch]);

  // Upload d'une image de référence (nœud Image de référence) — même route
  // que le reste de l'app (/api/upload), avec les en-têtes d'auth déjà
  // fournis par page.js.
  const uploadImage = useCallback(
    async (file) => {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/upload", { method: "POST", headers: authHeaders(), body: form });
      const json = await res.json();
      if (!res.ok || !json.url) throw new Error(json.error || "Échec de l'upload.");
      return json.url;
    },
    [authHeaders]
  );

  const updateNodeData = useCallback(
    (id, patch) => {
      setNodes((nds) => nds.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...patch } } : n)));
    },
    [setNodes]
  );

  const removeNode = useCallback(
    (id) => {
      setNodes((nds) => nds.filter((n) => n.id !== id));
      setEdges((eds) => eds.filter((e) => e.source !== id && e.target !== id));
    },
    [setNodes, setEdges]
  );

  // Ctrl/Cmd+D : clone le nœud sélectionné juste à côté, sans ses arêtes —
  // pour ajuster juste le prompt ou le modèle d'une variante sans repartir
  // de zéro.
  const duplicateNode = useCallback(
    (n) => {
      const id = newId(n.type);
      setNodes((nds) => [
        ...nds.map((x) => ({ ...x, selected: false })),
        { ...n, id, selected: true, position: { x: n.position.x + 32, y: n.position.y + 32 }, data: { ...n.data } },
      ]);
    },
    [setNodes]
  );

  // Un id (+ poignée, pour les nœuds à sorties multiples comme Condition)
  // par arête déjà tracée — sert au bouton « + » (n8n : on ne le montre que
  // tant que CETTE sortie précise est encore libre).
  const outgoingKeys = useMemo(
    () => new Set(edges.map((e) => `${e.source}::${e.sourceHandle || ""}`)),
    [edges]
  );
  const hasOutgoing = useCallback(
    (id, handleId) => outgoingKeys.has(`${id}::${handleId || ""}`),
    [outgoingKeys]
  );

  // Même règle que isValidConnection ci-dessous, mais appliquée aux deux
  // bouts de la chaîne : on crée directement le nœud suivant, positionné à
  // droite, déjà relié — le raccourci que propose le bouton « + ».
  const addConnectedNode = useCallback(
    (sourceId, kind, sourceHandle) => {
      const source = nodes.find((n) => n.id === sourceId);
      const id = newId(kind);
      const position = source
        ? { x: source.position.x + 340, y: source.position.y }
        : { x: 400, y: 200 };
      setNodes((nds) => [...nds, { id, type: kind, position, data: defaultDataFor(kind) }]);
      setEdges((eds) =>
        addEdge(
          { id: newId("edge"), source: sourceId, sourceHandle: sourceHandle || undefined, target: id, ...EDGE_OPTIONS },
          eds
        )
      );
    },
    [nodes, setNodes, setEdges]
  );

  const isValidConnection = useCallback(
    (connection) => {
      if (connection.source === connection.target) return false;
      const sourceNode = nodes.find((n) => n.id === connection.source);
      const targetNode = nodes.find((n) => n.id === connection.target);
      if (!sourceNode || !targetNode) return false;
      return validNextKinds(sourceNode.type).includes(targetNode.type);
    },
    [nodes]
  );

  const onConnect = useCallback(
    (connection) => {
      setEdges((eds) => addEdge({ ...connection, id: newId("edge"), ...EDGE_OPTIONS }, eds));
    },
    [setEdges]
  );

  const addNode = useCallback(
    (kind) => {
      const id = newId(kind);
      const count = nodes.length;
      setNodes((nds) => [
        ...nds,
        {
          id,
          type: kind,
          position: { x: 80 + (count % 5) * 60, y: 80 + Math.floor(count / 5) * 140 },
          data: defaultDataFor(kind),
        },
      ]);
    },
    [nodes.length, setNodes]
  );

  // Glisser-déposer palette → canvas : dépose le nœud pile où le pointeur
  // relâche, plutôt que la position fixe de `addNode` (garde le clic simple
  // comme raccourci, ne le retire pas).
  const onPaletteDragStart = useCallback((e, kind) => {
    e.dataTransfer.setData(DND_MIME, kind);
    e.dataTransfer.effectAllowed = "move";
  }, []);

  const onCanvasDragOver = useCallback((e) => {
    if (!e.dataTransfer.types.includes(DND_MIME)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  }, []);

  const onCanvasDrop = useCallback(
    (e) => {
      const kind = e.dataTransfer.getData(DND_MIME);
      if (!kind || !KIND_META[kind]) return;
      e.preventDefault();
      // Décalage pour centrer la carte (260px de large) sous le pointeur au
      // lieu d'y caler son coin haut-gauche.
      const position = screenToFlowPosition({ x: e.clientX - 130, y: e.clientY - 24 });
      const id = newId(kind);
      setNodes((nds) => [...nds, { id, type: kind, position, data: defaultDataFor(kind) }]);
    },
    [screenToFlowPosition, setNodes]
  );

  const handleNew = useCallback(() => {
    const g = starterGraph();
    setNodes(g.nodes);
    setEdges(g.edges);
    setActiveId(null);
    setName("Nouveau workflow");
    setVariables([]);
  }, [setNodes, setEdges]);

  const handleLoadGraph = useCallback(
    (g, title) => {
      setNodes(g.nodes || []);
      setEdges((g.edges || []).map((e) => ({ ...EDGE_OPTIONS, ...e })));
      setActiveId(null);
      setName(title || "Nouveau workflow");
      setVariables([]);
      setTemplatesOpen(false);
    },
    [setNodes, setEdges]
  );

  const buildWorkflowPayload = useCallback(() => {
    const id = activeId || newId("wf");
    const existing = workflows.find((w) => w.id === id);
    return {
      id,
      name: name.trim() || "Sans titre",
      graph: {
        nodes: nodes.map(({ id: nid, type, position, data }) => ({ id: nid, type, position, data })),
        edges: edges.map(({ id: eid, source, target, sourceHandle, targetHandle }) => ({
          id: eid,
          source,
          target,
          sourceHandle: sourceHandle ?? null,
          targetHandle: targetHandle ?? null,
        })),
        variables,
      },
      createdAt: existing?.createdAt || Date.now(),
      updatedAt: Date.now(),
    };
  }, [activeId, name, nodes, edges, variables, workflows]);

  const handleSave = useCallback(() => {
    const workflow = buildWorkflowPayload();
    saveWorkflow(workflow);
    setActiveId(workflow.id);
    setJustSaved(true);
    setTimeout(() => setJustSaved(false), 1800);
  }, [buildWorkflowPayload, saveWorkflow]);

  // Clone le workflow ouvert sous un nouveau nom/id — pour partir d'une base
  // qui marche déjà et juste changer l'Entrée ou un prompt, sans toucher à
  // l'original (ni écraser son historique de runs, propre à son id).
  const handleDuplicate = useCallback(() => {
    const source = buildWorkflowPayload();
    const cloned = {
      id: newId("wf"),
      name: `${source.name} (copie)`,
      graph: source.graph,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    saveWorkflow(cloned);
    setNodes(cloned.graph.nodes);
    setEdges(cloned.graph.edges.map((e) => ({ ...EDGE_OPTIONS, ...e })));
    setActiveId(cloned.id);
    setName(cloned.name);
    setVariables(cloned.graph.variables || []);
  }, [buildWorkflowPayload, saveWorkflow, setNodes, setEdges]);

  // « Lancer » enregistre d'abord (l'exécution part toujours d'un workflow
  // sauvé, jamais d'un brouillon en mémoire — sinon le run ne pourrait pas
  // survivre à un rechargement de la page), puis démarre le run côté
  // serveur : celui-ci avance ensuite tout seul via les webhooks kie.ai,
  // fermer l'onglet ne l'interrompt pas.
  // `preview` : n'exécute que la première ligne — pour valider un pipeline
  // avant de brûler les crédits sur tout un batch de 50 lignes.
  const handleRun = useCallback(
    async (preview = false) => {
      setRunError("");
      if (!supabase) {
        setRunError("Connecte-toi pour lancer un workflow.");
        return;
      }
      // Demandée ici, jamais au chargement de la page : un clic est le geste
      // utilisateur que les navigateurs exigent pour ce prompt.
      if (typeof Notification !== "undefined" && Notification.permission === "default") {
        Notification.requestPermission().catch(() => {});
      }
      setRunLoading(true);
      try {
        const workflow = buildWorkflowPayload();
        saveWorkflow(workflow);
        setActiveId(workflow.id);

        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (!session) {
          setRunError("Connecte-toi pour lancer un workflow.");
          setRunLoading(false);
          return;
        }
        const res = await fetch("/api/workflow/run", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}`, ...authHeaders() },
          body: JSON.stringify({ graph: workflow.graph, workflowId: workflow.id, previewOnly: preview }),
        });
        const json = await res.json();
        if (!res.ok) {
          setRunError(json.error || "Erreur au lancement.");
        } else {
          setRunId(json.runId);
          setRunStatus(null);
        }
      } catch (e) {
        setRunError(e.message || "Erreur réseau.");
      }
      setRunLoading(false);
    },
    [buildWorkflowPayload, saveWorkflow, authHeaders]
  );

  // Raccourcis clavier — inactifs pendant la frappe (nom du workflow, prompt
  // d'un nœud, recherche de modèle…) pour ne jamais voler un espace ou un
  // Ctrl+S/D destiné au champ en cours d'édition.
  useEffect(() => {
    const handler = (e) => {
      const tag = document.activeElement?.tagName;
      const typing = tag === "INPUT" || tag === "TEXTAREA" || document.activeElement?.isContentEditable;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        handleSave();
      } else if (mod && e.key.toLowerCase() === "d") {
        // Toujours bloqué ici, même en train de taper : sinon le navigateur
        // reprend la main sur Ctrl/Cmd+D (favori, ou pire — un doublon du
        // texte lui-même, observé en test) au lieu de simplement ne rien
        // faire. On ne duplique le nœud que si on n'est pas en train
        // d'éditer un champ.
        e.preventDefault();
        if (typing) return;
        const sel = nodes.find((n) => n.selected);
        if (sel) duplicateNode(sel);
      } else if (e.code === "Space" && !typing) {
        e.preventDefault();
        handleRun();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [handleSave, handleRun, duplicateNode, nodes]);

  const handleRetryRow = useCallback(
    async (rowIndex) => {
      if (!runId || !supabase) return;
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) return;
      await fetch("/api/workflow/run/retry-row", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}`, ...authHeaders() },
        body: JSON.stringify({ runId, rowIndex }),
      });
      setRunStatus((s) =>
        s ? { ...s, status: "running", rows: s.rows.map((r, i) => (i === rowIndex ? { ...r, status: "running" } : r)) } : s
      );
      setPollEpoch((e) => e + 1);
    },
    [runId, authHeaders]
  );

  const openRuns = useCallback(async () => {
    setRunsOpen((v) => !v);
    if (!activeId || !supabase) return;
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session) return;
    const res = await fetch(`/api/workflow/runs?workflowId=${encodeURIComponent(activeId)}`, {
      headers: { Authorization: `Bearer ${session.access_token}` },
    });
    const json = await res.json();
    if (res.ok) setPastRuns(json.runs || []);
  }, [activeId]);

  const handleLoad = useCallback(
    (w) => {
      setNodes(w.graph?.nodes || []);
      setEdges((w.graph?.edges || []).map((e) => ({ ...EDGE_OPTIONS, ...e })));
      setActiveId(w.id);
      setName(w.name || "Sans titre");
      setVariables(w.graph?.variables || []);
      setLibraryOpen(false);
    },
    [setNodes, setEdges]
  );

  const handleDelete = useCallback(
    (id) => {
      deleteWorkflow(id);
      if (id === activeId) handleNew();
    },
    [deleteWorkflow, activeId, handleNew]
  );

  const cost = useMemo(() => estimateWorkflowCost(nodes), [nodes]);

  // Agrège, par nœud, l'état de toutes les lignes du run affiché — sert au
  // badge spinner/coche/croix sur chaque nœud (voir NodeHeader) sans faire
  // porter cette logique aux composants de nœud eux-mêmes.
  const nodeRunStatus = useMemo(() => {
    if (!runStatus?.rows?.length) return null;
    const map = {};
    for (const row of runStatus.rows) {
      for (const [nid, ns] of Object.entries(row.nodeStates || {})) {
        const agg = map[nid] || { running: 0, success: 0, fail: 0, skipped: 0, pending: 0, error: null };
        const s = ns?.status || "pending";
        agg[s] = (agg[s] || 0) + 1;
        if (s === "fail" && !agg.error) agg.error = ns.error;
        map[nid] = agg;
      }
    }
    return map;
  }, [runStatus]);

  const ctx = useMemo(
    () => ({ updateNodeData, removeNode, folders, createFolder, hasOutgoing, addConnectedNode, uploadImage, modelOrder, setModelOrderList, nodeRunStatus }),
    [updateNodeData, removeNode, folders, createFolder, hasOutgoing, addConnectedNode, uploadImage, modelOrder, setModelOrderList, nodeRunStatus]
  );

  return (
    <WorkflowContext.Provider value={ctx}>
      <div className="wf-shell">
        <div className="wf-toolbar">
          <input
            className="wf-name-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-label="Nom du workflow"
          />
          <div className="wf-toolbar-palette">
            {PALETTE_KINDS.map((kind) => {
              const meta = KIND_META[kind];
              const Icon = meta.Icon;
              return (
                <button
                  key={kind}
                  type="button"
                  className="wf-add-btn"
                  draggable
                  onDragStart={(e) => onPaletteDragStart(e, kind)}
                  onClick={() => addNode(kind)}
                  title="Glisser sur le canvas, ou cliquer pour ajouter"
                >
                  <span className="wf-node-icon wf-node-icon-sm" style={{ background: meta.color }}>
                    <Icon />
                  </span>
                  {meta.label}
                </button>
              );
            })}
          </div>
          <div className="wf-toolbar-actions">
            <div className="wf-lib-wrap">
              <button type="button" className="wf-toolbar-btn" onClick={() => setTemplatesOpen((v) => !v)}>
                Modèles
              </button>
              {templatesOpen && (
                <div className="wf-lib-panel">
                  {TEMPLATES.map((t) => (
                    <button
                      key={t.name}
                      type="button"
                      className="wf-lib-name"
                      onClick={() => handleLoadGraph(t.build(), t.name)}
                    >
                      <span className="wf-lib-name-text">{t.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="wf-lib-wrap">
              <button type="button" className="wf-toolbar-btn" onClick={() => setVariablesOpen((v) => !v)}>
                Variables ({variables.length})
              </button>
              {variablesOpen && (
                <div className="wf-lib-panel wf-vars-panel">
                  <div className="pop-head">
                    ✦ Définies une fois, utilisables dans tous les prompts via {"{nom}"}
                  </div>
                  {variables.map((v, i) => (
                    <div key={i} className="wf-var-row">
                      <input
                        className="wf-var-input"
                        placeholder="nom"
                        value={v.key}
                        onChange={(e) => {
                          const next = [...variables];
                          next[i] = { ...next[i], key: e.target.value.replace(/[^\w-]/g, "") };
                          setVariables(next);
                        }}
                      />
                      <input
                        className="wf-var-input"
                        placeholder="valeur"
                        value={v.value}
                        onChange={(e) => {
                          const next = [...variables];
                          next[i] = { ...next[i], value: e.target.value };
                          setVariables(next);
                        }}
                      />
                      <button
                        type="button"
                        className="wf-lib-del"
                        onClick={() => setVariables(variables.filter((_, j) => j !== i))}
                        aria-label="Supprimer cette variable"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="wf-var-add"
                    onClick={() => setVariables([...variables, { key: "", value: "" }])}
                  >
                    + Ajouter une variable
                  </button>
                </div>
              )}
            </div>
            <div className="wf-lib-wrap">
              <button type="button" className="wf-toolbar-btn" onClick={() => setLibraryOpen((v) => !v)}>
                Charger ({workflows.length})
              </button>
              {libraryOpen && (
                <div className="wf-lib-panel">
                  {workflows.length === 0 && <div className="wf-lib-empty">Aucun workflow enregistré.</div>}
                  {workflows.map((w) => {
                    const kinds = Array.from(new Set((w.graph?.nodes || []).map((n) => n.type)));
                    return (
                      <div key={w.id} className="wf-lib-row">
                        <button type="button" className="wf-lib-name" onClick={() => handleLoad(w)}>
                          <span className="wf-lib-name-text">{w.name}</span>
                          <span className="wf-lib-meta">
                            <span className="wf-lib-dots">
                              {kinds.map((k) => (
                                <span key={k} className="wf-lib-dot" style={{ background: KIND_META[k]?.color }} />
                              ))}
                            </span>
                            {relativeTime(w.updatedAt || w.createdAt)}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="wf-lib-del"
                          onClick={() => handleDelete(w.id)}
                          aria-label={`Supprimer ${w.name}`}
                        >
                          ×
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            <button type="button" className="wf-toolbar-btn" onClick={handleNew}>
              Nouveau
            </button>
            <button type="button" className={`wf-toolbar-btn primary ${justSaved ? "wf-saved" : ""}`} onClick={handleSave}>
              {justSaved ? "✓ Enregistré" : "Enregistrer"}
            </button>
            <button
              type="button"
              className="wf-toolbar-btn"
              onClick={handleDuplicate}
              disabled={!activeId}
              title={activeId ? "Cloner ce workflow sous un nouveau nom" : "Enregistre d'abord ce workflow pour pouvoir le dupliquer"}
            >
              Dupliquer
            </button>
            <span
              className="wf-cost-chip"
              title="Estimation approximative — modèles par défaut si non choisis, hors coût réel des variations non encore exécutées"
            >
              ≈ {cost.total} crédit{cost.total !== 1 ? "s" : ""} · {cost.rowCount} ligne{cost.rowCount !== 1 ? "s" : ""}
            </span>
            <div className="wf-lib-wrap">
              <button type="button" className="wf-toolbar-btn" onClick={openRuns} disabled={!activeId}>
                Runs
              </button>
              {runsOpen && (
                <div className="wf-lib-panel">
                  {pastRuns.length === 0 && <div className="wf-lib-empty">Aucun run pour l'instant.</div>}
                  {pastRuns.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      className="wf-lib-name"
                      onClick={() => {
                        setRunId(r.id);
                        setRunStatus({ rows: r.rows, status: r.status, graph: null });
                        setRunsOpen(false);
                      }}
                    >
                      <span className="wf-lib-name-text">
                        {r.status === "done" ? "✓" : r.status === "failed" ? "✕" : "…"} {r.rows?.length || 0} ligne
                        {(r.rows?.length || 0) !== 1 ? "s" : ""}
                      </span>
                      <span className="wf-lib-meta">{relativeTime(new Date(r.created_at).getTime())}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button
              type="button"
              className="wf-toolbar-btn"
              onClick={() => handleRun(true)}
              disabled={runLoading || !user}
              title={!user ? "Connecte-toi pour lancer un workflow" : "Lancer seulement la première ligne, pour valider avant le batch complet"}
            >
              Aperçu
            </button>
            <button
              type="button"
              className="wf-toolbar-btn wf-run-btn"
              onClick={() => handleRun(false)}
              disabled={runLoading || !user}
              title={!user ? "Connecte-toi pour lancer un workflow" : "Lancer ce workflow sur toutes les lignes de l'Entrée"}
            >
              {runLoading ? "Lancement…" : "Lancer"}
            </button>
          </div>
        </div>

        {!user && (
          <div className="wf-notice">
            Connecte-toi pour synchroniser tes workflows sur tous tes appareils —
            sans compte, ils restent enregistrés seulement sur cet appareil.
          </div>
        )}

        {runError && (
          <div className="wf-notice wf-run-error" role="alert">
            {runError}
          </div>
        )}

        {runStatus && (
          <div className="wf-run-panel">
            <div className="wf-run-panel-head">
              <span>
                Run {runStatus.status === "done" ? "terminé" : runStatus.status === "failed" ? "terminé avec des échecs" : "en cours"}
              </span>
              {(() => {
                const total = runStatus.rows?.length || 0;
                const done = (runStatus.rows || []).filter((r) => r.status !== "running").length;
                const pct = total ? Math.round((done / total) * 100) : 0;
                return total > 0 ? (
                  <span className="wf-run-progress-text">
                    {done}/{total} — {pct}%
                  </span>
                ) : null;
              })()}
              <button type="button" className="wf-run-panel-close" onClick={() => setRunId(null)} aria-label="Fermer">
                ×
              </button>
            </div>
            {runStatus.rows?.length > 0 && (
              <div className="wf-run-progress-bar">
                <div
                  className="wf-run-progress-fill"
                  style={{
                    width: `${Math.round(
                      ((runStatus.rows.filter((r) => r.status !== "running").length) / runStatus.rows.length) * 100
                    )}%`,
                  }}
                />
              </div>
            )}
            <div className="wf-run-rows">
              {(runStatus.rows || []).map((row, i) => {
                const nodeIds = Object.keys(row.nodeStates || {});
                const outputs = nodeIds.filter((id) => row.nodeStates[id]?.items?.length);
                const items = outputs
                  .flatMap((id) => row.nodeStates[id].items)
                  .filter((it) => !hiddenResults.has(it.id));
                const failedNode = nodeIds.find((id) => row.nodeStates[id]?.status === "fail");
                return (
                  <div key={i} className="wf-run-row">
                    <div className="wf-run-row-head">
                      <span className="wf-run-row-value">
                        {row.value}
                        {row.variantLabel && <span className="wf-run-row-variant"> — {row.variantLabel}</span>}
                      </span>
                      <span className={`wf-run-row-status wf-run-row-${row.status}`}>
                        {row.status === "done" ? "✓ Terminé" : row.status === "failed" ? "✕ Échec" : "… En cours"}
                      </span>
                      {row.status === "failed" && (
                        <button type="button" className="wf-run-retry" onClick={() => handleRetryRow(i)}>
                          Relancer
                        </button>
                      )}
                    </div>
                    {failedNode && row.nodeStates[failedNode]?.error && (
                      <div className="wf-node-error">{row.nodeStates[failedNode].error}</div>
                    )}
                    {items.length > 0 && (
                      <div className="wf-run-thumbs">
                        {items.map((it, j) => (
                          <div key={it.id || j} className="wf-run-thumb-wrap">
                            <a href={it.url} target="_blank" rel="noreferrer" className="wf-run-thumb">
                              <img src={it.url} alt="Résultat" />
                            </a>
                            {it.id && (
                              <div className="wf-run-thumb-tools">
                                <button
                                  type="button"
                                  className={`wf-run-thumb-btn ${metaOf(it.id).fav ? "active" : ""}`}
                                  onClick={() => toggleFav(it.id)}
                                  aria-label={metaOf(it.id).fav ? "Retirer des favoris" : "Ajouter aux favoris"}
                                  title="J'aime"
                                >
                                  ♥
                                </button>
                                <button
                                  type="button"
                                  className="wf-run-thumb-btn"
                                  onClick={() => setHiddenResults((prev) => new Set(prev).add(it.id))}
                                  aria-label="Masquer ce résultat"
                                  title="Je n'aime pas — masquer"
                                >
                                  ✕
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="wf-canvas-wrap" onDragOver={onCanvasDragOver} onDrop={onCanvasDrop}>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            isValidConnection={isValidConnection}
            defaultEdgeOptions={EDGE_OPTIONS}
            nodeTypes={NODE_TYPES}
            edgeTypes={EDGE_TYPES}
            connectionLineType={ConnectionLineType.Bezier}
            connectionLineStyle={{ stroke: "var(--accent)", strokeWidth: 2 }}
            deleteKeyCode={["Delete", "Backspace"]}
            minZoom={0.25}
            maxZoom={1.6}
            fitView
            colorMode="dark"
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={18} size={1} />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
      </div>
    </WorkflowContext.Provider>
  );
}

export default function WorkflowCanvas(props) {
  return (
    <ReactFlowProvider>
      <WorkflowCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
