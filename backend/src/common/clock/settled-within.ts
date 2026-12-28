/**
 * The answer of `work` if it comes within `milliseconds`, else `otherwise`. The work is not stopped: it
 * goes on, so it must be one that nobody has to wait for and that never throws.
 */
export async function settledWithin<T, O>(
  work: Promise<T>,
  milliseconds: number,
  otherwise: O,
): Promise<T | O> {
  let timer: NodeJS.Timeout | undefined;
  const timeUp = new Promise<O>((resolve) => {
    timer = setTimeout(() => resolve(otherwise), milliseconds);
  });
  try {
    return await Promise.race([work, timeUp]);
  } finally {
    clearTimeout(timer);
  }
}
