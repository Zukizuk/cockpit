// The cards the agents can see right now (boardAgent keeps it current): a removal of only those may be brought back
// by Claude by name from Recently removed; one with a private card in it only by the user.
export const agentSeen: { ids: ReadonlySet<string> } = { ids: new Set() }
