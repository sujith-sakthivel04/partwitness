export function startInterpretation(draft) {
  draft.opId++;
  return { ...draft };
}

export function applyInterpretation(draft, started, result, render, log = console.info) {
  if (result.opId !== draft.opId) {
    log("PartWitness dropped interpretation: operation superseded.");
    return false;
  }
  if (started.draftVersion !== draft.draftVersion) {
    log("PartWitness dropped interpretation: draft edited.");
    return false;
  }
  render(result);
  return true;
}
