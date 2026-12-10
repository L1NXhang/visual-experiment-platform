// Backward-compatible import path for the original M6 adapter.
import { installSolarLabAdapters } from './lab/adapter.js';

export { installSolarLabAdapters };

export function installBinaryLabAdapter() {
  const runtimes = installSolarLabAdapters();
  return runtimes?.M6 ?? window.__vepBinaryRuntime ?? null;
}
