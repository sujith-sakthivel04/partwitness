function catalogSignature(match) {
  const rows = match.candidates ?? (match.catalogRow ? [match.catalogRow] : []);
  return JSON.stringify([match.kind, rows.map(({ manufacturer, partNumber, revision }) =>
    JSON.stringify([manufacturer, partNumber, revision])).sort()]);
}

export function catalogDisagrees(first, second) {
  return catalogSignature(first) !== catalogSignature(second);
}

export function engineLabel(source, configuredRoute) {
  if (source === "in_cloud") return "Read in cloud (redacted) (source: in_cloud)";
  if (source === "on_device") return "Read on device (source: on_device)";
  if (source) return `Inference source (SDK) · ${source}`;
  return `Configured route · ${configuredRoute}`;
}
