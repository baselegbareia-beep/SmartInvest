/**
 * CPU time this thread has used so far, in milliseconds, for the time budgets of the unit tests.
 * A budget measures the work and not the wait: wall time also counts every moment the machine
 * gave the processor to something else, so on a busy machine (builds, browsers, other test files)
 * a budget failed with the code no slower than before. This thread's CPU time does not grow while
 * it waits. Only this thread: in a pool of worker threads the process's CPU time would include
 * other test files. Where the kernel counts CPU time by its clock tick, this moves in steps of up
 * to a tick (4 ms at 250 Hz); every budget it serves is many ticks long.
 */
export function cpuMs(): number {
  // Node 22 before 22.19 has no clock for one thread. There the process's CPU time stands in: in
  // Vitest's usual pool every test file has a process of its own.
  const { user, system } = typeof process.threadCpuUsage === 'function' ? process.threadCpuUsage() : process.cpuUsage();
  return (user + system) / 1000;
}
