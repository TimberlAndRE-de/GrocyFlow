export const levels = ['UNKNOWN', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
/** @param {string} image */
export const informational = (image) =>
  /^postgres(?::18-trixie)?@sha256:[a-f0-9]{64}$/.test(image) ||
  image === 'postgres:18-trixie';

/** @param {string} image @param {string} kind */
export function scanArgs(image, kind) {
  const gate = kind === 'gate',
    sbom = kind === 'sbom';
  if (!['all', 'gate', 'sbom'].includes(kind)) throw Error('Unknown scan');
  return [
    'image',
    '--severity',
    gate ? 'HIGH,CRITICAL' : levels.join(','),
    '--ignore-unfixed=' + gate,
    '--exit-code',
    gate ? '42' : '0',
    '--scanners',
    sbom ? 'vuln' : 'vuln,secret',
    '--format',
    sbom ? 'cyclonedx' : 'json',
    image,
  ];
}

/** @typedef {{outcome:string,reason:string,counts?:number[],secrets?:number,report?:object}} Result */
/** @param {string} kind
 * @param {{status:number|null,stdout?:string,error?:Error,signal?:string|null}} r
 * @returns {Result}
 */
export function evaluate(kind, r) {
  /** @param {string} reason */
  const fail = (reason) => ({ reason, outcome: 'error' });
  if (r.error || r.signal || r.status === null)
    return fail('scanner unavailable or interrupted');
  if (r.status !== 0 && !(kind === 'gate' && r.status === 42))
    return fail('scanner exit ' + r.status);
  try {
    const report = JSON.parse(r.stdout ?? '');
    if (kind === 'sbom') {
      if (
        report.bomFormat !== 'CycloneDX' ||
        !report.components?.length ||
        !Array.isArray(report.components)
      )
        return fail('invalid SBOM');
      return { outcome: 'ok', reason: 'inventory', report };
    }
    if (
      !report.ArtifactName ||
      !Array.isArray(report.Results) ||
      !report.Results.length
    )
      return fail('missing scan results');
    const counts = levels.map(() => 0);
    let secrets = 0;
    for (const row of report.Results) {
      if (!row.Target) throw Error();
      for (const finding of [
        ...(row.Vulnerabilities ?? []),
        ...(row.Secrets ?? []),
      ]) {
        const index = levels.indexOf(finding.Severity);
        if (index < 0 || (kind === 'gate' && index < 3))
          return fail('unexpected severity');
        counts[index]++;
      }
      for (const secret of row.Secrets ?? []) {
        secrets++;
        delete secret.Match;
        delete secret.Code;
      }
    }
    const found = counts.some(Boolean);
    if (kind === 'gate' && found !== (r.status === 42))
      return fail('inconsistent gate result');
    return {
      counts,
      secrets,
      report,
      outcome: found ? 'findings' : 'ok',
      reason: secrets
        ? 'secret detected'
        : found
          ? kind === 'gate'
            ? 'fixable HIGH/CRITICAL'
            : 'full report'
          : 'clean',
    };
  } catch {
    return fail('invalid scanner JSON');
  }
}

/** @param {string} image @param {string} kind @param {Result} result */
export function blocks(image, kind, result) {
  return (
    !informational(image) &&
    (result.outcome === 'error' ||
      (result.secrets ?? 0) > 0 ||
      (kind === 'gate' && result.outcome === 'findings'))
  );
}

/** @param {string} image @param {string} mode @param {string} kind @param {Result} result */
export function summary(image, mode, kind, result) {
  const name = /^[a-zA-Z0-9.:_/@-]+$/.test(image) ? image : 'invalid reference';
  return (
    [
      '| ' + name,
      mode,
      kind,
      informational(image) ? 'informational' : 'blocking',
      kind === 'gate' ? 'HIGH,CRITICAL' : 'all',
      result.counts?.join('/') ?? '-',
      result.secrets ?? '-',
      (blocks(image, kind, result) ? 'BLOCK ' : '') +
        result.outcome +
        ' (' +
        result.reason +
        ')',
      '',
    ].join(' | ') + '\n'
  );
}
