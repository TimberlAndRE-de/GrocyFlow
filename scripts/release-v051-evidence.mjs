/** @param {string} text */
export function verifiedReferences(text) {
  const rows = text.trim().split('\n');
  const expected = new Set(['0.5.1', '0.5.1-operator', '0.5.1-postgres']);
  const references = rows.map((row) => {
    const match =
      /^ghcr\.io\/timberlandre-de\/grocyflow:(0\.5\.1(?:-operator|-postgres)?) ghcr\.io\/timberlandre-de\/grocyflow@(sha256:[a-f0-9]{64})$/.exec(
        row,
      );
    if (!match || !expected.delete(match[1]))
      throw Error('Incomplete image verification');
    return `ghcr.io/timberlandre-de/grocyflow:${match[1]}@${match[2]}`;
  });
  if (expected.size || references.length !== 3)
    throw Error('Incomplete image verification');
  return ['0.5.1', '0.5.1-operator', '0.5.1-postgres'].map((tag) => {
    const ref = references.find((r) =>
      r.startsWith(`ghcr.io/timberlandre-de/grocyflow:${tag}@`),
    );
    if (!ref) throw Error('Incomplete image verification');
    return ref;
  });
}
