// Time limit for the agent and judge processes the benchmark starts.
export const KILL_GRACE_MS = 2000;

/**
 * Stop a child that overran its time: SIGTERM, then SIGKILL after a grace period. The pipes are closed too, because
 * a grandchild can keep them open and 'close' would never fire. Returns a function that cancels both timers.
 */
export function killAfter(child, ms, onTimeout) {
  let hard;
  const soft = setTimeout(() => {
    onTimeout();
    child.kill('SIGTERM');
    hard = setTimeout(() => {
      process.stderr.write(`[bench] pid ${child.pid} still open ${KILL_GRACE_MS}ms after SIGTERM, killing it\n`);
      child.kill('SIGKILL');
      child.stdout?.destroy();
      child.stderr?.destroy();
    }, KILL_GRACE_MS);
  }, ms);
  return () => { clearTimeout(soft); clearTimeout(hard); };
}
