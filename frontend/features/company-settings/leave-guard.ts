export type AnchorLike = { href: string; target: string; download?: boolean };
export type ClickLike = { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean; button: number };

/**
 * The in-app path a plain click on this link would open, when that leaves the current page
 * (another path or query on the same origin); otherwise null, so section links, new tabs,
 * downloads, other origins and modified clicks are never interrupted.
 */
export function guardedNavigation(anchor: AnchorLike, current: URL, click: ClickLike): string | null {
  if (click.button !== 0 || click.ctrlKey || click.metaKey || click.shiftKey || click.altKey) return null;
  if (anchor.download || (anchor.target !== "" && anchor.target !== "_self")) return null;
  let target: URL;
  try { target = new URL(anchor.href, current); } catch { return null; }
  if (target.origin !== current.origin || !/^https?:$/.test(target.protocol)) return null;
  if (target.pathname === current.pathname && target.search === current.search) return null;
  return `${target.pathname}${target.search}${target.hash}`;
}
