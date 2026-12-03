/**
 * Punto de extensión para IA (opcional, desactivado por defecto). El informe base se genera sin ninguna API.
 * Una IA solo puede reescribir redacción: no puede agregar hallazgos ni datos. `validateRewrite` rechaza
 * cualquier texto que introduzca cifras que no estaban en el original.
 */
export interface Rewriter { rewrite(section: string, original: string, facts: string[]): Promise<string> }

export const identityRewriter: Rewriter = { rewrite: async (_s, original) => original };

const nums = (s: string) => new Set((s.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => n.replace(',', '.')));

export function validateRewrite(original: string, rewritten: string, facts: string[] = []): { ok: boolean; extra: string[] } {
  const allowed = nums([original, ...facts].join(' '));
  const extra = [...nums(rewritten)].filter((n) => !allowed.has(n));
  return { ok: extra.length === 0, extra };
}
