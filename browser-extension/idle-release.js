export const ENGINE_IDLE_MS = 105_000;

export function idleRelease(release, set = setTimeout, clear = clearTimeout) {
  let timer;
  function cancel() {
    clear(timer);
    timer = undefined;
  }
  return {
    cancel,
    schedule() {
      if (timer !== undefined) return;
      timer = set(() => {
        timer = undefined;
        release();
      }, ENGINE_IDLE_MS);
    },
  };
}
