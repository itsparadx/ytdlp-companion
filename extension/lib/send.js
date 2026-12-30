/** Sends an action to the background worker and unwraps its answer. */
export async function send(type, data = {}) {
  const response = await chrome.runtime.sendMessage({ type, ...data });
  if (response?.error) throw Object.assign(new Error(response.error), { kind: response.kind });
  return response?.result;
}
