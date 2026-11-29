export function makeId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

export function createPrompt({ title, categoryId, content, now }) {
  return {
    id: makeId('prm'),
    categoryId,
    title,
    initialized: false,
    currentVersion: 1,
    updatedAt: now,
    versions: [{ version: 1, content, note: '初始版本', updatedAt: now }]
  };
}

export function removeVersion(prompt, version) {
  if (prompt.versions.length <= 1) return prompt;
  const versions = prompt.versions
    .filter((v) => v.version !== version)
    .map((v, i) => ({ ...v, version: i + 1 }));
  return { ...prompt, versions, currentVersion: versions.length };
}

export function applySave(prompt, { content, note, upgrade, now }) {
  const versions = prompt.versions.slice();
  const current = { ...versions[versions.length - 1] };
  if (upgrade) {
    versions.push({ version: prompt.currentVersion + 1, content, note: note || '', updatedAt: now });
  } else {
    current.content = content;
    if (note) current.note = note;
    current.updatedAt = now;
    versions[versions.length - 1] = current;
  }
  return {
    ...prompt,
    initialized: true,
    currentVersion: upgrade ? prompt.currentVersion + 1 : prompt.currentVersion,
    updatedAt: now,
    versions
  };
}
