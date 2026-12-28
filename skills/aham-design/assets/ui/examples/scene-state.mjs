// Lets a tool outside the page read and restore the page's business state (filter, selection, results). qa/studio keeps
// two copies of a sample in step with it. State is plain JSON; focus and animation stay with each copy.
//   const changed = shareState(root, { get: () => state, set: next => { …; render(); } });   call changed() after a change
export function shareState(root, { get, set }) {
  root.sceneState = { get: () => structuredClone(get()), set: next => set(structuredClone(next)) };
  return () => root.dispatchEvent(new CustomEvent('aham:change'));
}
// ?fail=once makes the first save of a sample fail, to show recovery.
export function failOnce(search = location.search) {
  let left = new URLSearchParams(search).get('fail') === 'once' ? 1 : 0;
  return () => left-- > 0;
}
export const wait = (ms = 300) => new Promise(r => setTimeout(r, ms));
