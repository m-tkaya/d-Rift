/**
 * The page is readable before its scripts are ready. A button pressed in that gap used to do nothing.
 * The inline script holds those presses; the app plays them back in order as soon as it can react to them.
 */
export const EARLY_CLICK_SCRIPT = `(function(){var w=window,q=w.__driftEarlyClicks=[];w.__driftHoldClicks=function(e){var b=e.target&&e.target.closest?e.target.closest("button"):null;if(!b)return;e.preventDefault();e.stopImmediatePropagation();if(!b.disabled&&q.length<20)q.push(b);};w.addEventListener("click",w.__driftHoldClicks,true);})();`;

type EarlyClickWindow = Window & {
  __driftEarlyClicks?: HTMLButtonElement[];
  __driftHoldClicks?: (e: MouseEvent) => void;
};

export function releaseEarlyClicks(): void {
  const w = window as EarlyClickWindow;
  if (w.__driftHoldClicks) w.removeEventListener("click", w.__driftHoldClicks, true);
  delete w.__driftHoldClicks;
  const held = w.__driftEarlyClicks?.splice(0) ?? [];
  for (const button of held) {
    const live = button.isConnected
      ? button
      : button.dataset.testid
        ? document.querySelector<HTMLButtonElement>(`[data-testid="${button.dataset.testid}"]`)
        : null;
    live?.click();
  }
}
