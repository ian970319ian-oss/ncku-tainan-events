// 「想去」清單只存在使用者自己的瀏覽器，不會上傳
const STORE = "saved-events";

function read() {
  try {
    const keys = JSON.parse(localStorage.getItem(STORE));
    return Array.isArray(keys) ? keys : [];
  } catch {
    return []; // 瀏覽器停用儲存空間，或內容損壞
  }
}

export const savedKeys = new Set(read());

export function toggleSaved(key) {
  const adding = !savedKeys.has(key);
  for (const other of read()) savedKeys.add(other); // 併入其他分頁剛存的
  if (adding) savedKeys.add(key);
  else savedKeys.delete(key);
  try {
    localStorage.setItem(STORE, JSON.stringify([...savedKeys]));
  } catch {
    // 存不了時，至少在這個分頁關掉前有效
  }
}
