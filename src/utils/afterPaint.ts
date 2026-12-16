/** Runs slow work once the screen has updated, so a click shows its result straight away. */
export const afterPaint = (run: () => void) => requestAnimationFrame(() => setTimeout(run));
