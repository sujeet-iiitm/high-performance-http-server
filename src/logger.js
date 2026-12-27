export function createLogger({ enabled = true } = {}) {
  return function log(level, msg, fields = {}) {
    if (!enabled) return;
    console.log(JSON.stringify({ time: new Date().toISOString(), level, msg, ...fields }));
  };
}