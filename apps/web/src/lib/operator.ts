import { colorForId, operatorSchema, randomCallsign, type Operator } from "@nizam/core";

const KEY = "nizam.operator";

/**
 * Who this browser tab is. Kept in sessionStorage so every tab is its own
 * operator (handy for trying collaboration on one machine) and survives a
 * reload. Real identity comes with Keycloak in Plan 03.
 */
export function loadOperator(): Operator {
  try {
    const parsed = operatorSchema.safeParse(JSON.parse(sessionStorage.getItem(KEY) ?? "null"));
    if (parsed.success) return parsed.data;
  } catch {
    // Unavailable or corrupt storage: fall through to a fresh identity.
  }
  const id = globalThis.crypto.randomUUID();
  const operator = { id, name: randomCallsign(), color: colorForId(id) };
  saveOperator(operator);
  return operator;
}

export function saveOperator(operator: Operator): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(operator));
  } catch {
    // Private mode etc.; identity just won't survive a reload.
  }
}
