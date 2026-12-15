/** Use German product examples instead of exposing asset paths to household users. */
export function iconChoices(types: Array<{ name: string; icon?: string }>) {
  const choices = new Map<string, string>();
  for (const type of types)
    if (type.icon && type.icon !== 'fallback' && !choices.has(type.icon))
      choices.set(type.icon, type.name);
  return [...choices]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label, 'de'));
}
