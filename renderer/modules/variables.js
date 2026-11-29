const PLACEHOLDER = /{{\s*([^{}]+?)\s*}}/g;

export function findVariables(text) {
  const names = [];
  const re = new RegExp(PLACEHOLDER.source, 'g');
  let match;
  while ((match = re.exec(String(text ?? ''))) !== null) {
    if (!names.includes(match[1])) names.push(match[1]);
  }
  return names;
}

export function fillVariables(text, values) {
  return String(text ?? '').replace(new RegExp(PLACEHOLDER.source, 'g'), (whole, name) => {
    if (!Object.prototype.hasOwnProperty.call(values, name)) return whole;
    const value = values[name];
    return value === '' || value === undefined || value === null ? whole : String(value);
  });
}
