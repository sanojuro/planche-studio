"use client";

import { createContext, useContext } from "react";

// Fournit aux nœuds ce qui vient de Planche (dossiers) et la façon de
// modifier leur propre config, sans le faire transiter par `data` (qui doit
// rester du JSON pur pour être sauvegardé tel quel).
export const WorkflowContext = createContext(null);

export function useWorkflowContext() {
  return useContext(WorkflowContext);
}
