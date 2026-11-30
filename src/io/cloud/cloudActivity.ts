let pending = 0;
const listeners = new Set<() => void>();
export const subscribeCloudActivity = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export const cloudActivityPending = () => pending > 0;
export async function withCloudActivity<T>(task: () => Promise<T>): Promise<T> {
  if (process.env.TARGET_SYSTEM !== 'web') return task();
  pending++;
  listeners.forEach(listener => listener());
  try { return await task(); }
  finally {
    pending--;
    listeners.forEach(listener => listener());
  }
}
