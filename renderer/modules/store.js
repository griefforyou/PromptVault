export const vault = window.vault;

export async function loadData() {
  const data = await vault.loadData();
  applyTheme(data.settings.theme || 'light');
  return data;
}

export async function saveData(data) {
  await vault.saveData(data);
}

export function applyTheme(theme) {
  document.body.dataset.theme = theme;
}
