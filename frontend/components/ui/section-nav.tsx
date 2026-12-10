"use client";
import { Fragment, useSyncExternalStore, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Tab, TabList, TabPanel, Tabs } from "./tabs";

/** UI-00 SectionNav (DESIGN_SYSTEM.md): below 768px the sections are the shared Tabs. */
const tabsQuery = "(max-width: 767px)";
function useTabsLayout() {
  return useSyncExternalStore(
    callback => { const media = window.matchMedia(tabsQuery); media.addEventListener("change", callback); return () => media.removeEventListener("change", callback); },
    () => window.matchMedia(tabsQuery).matches,
    () => false,
  );
}

export type SectionNavItem = { id: string; label: string; content: ReactNode };

/**
 * Sections of one page. From 768px a sticky list at the start scrolls to cards of the same
 * page; below it the same sections are tabs showing one panel. Every `content` is a
 * labelled `section` whose id equals the item id.
 */
export function SectionNav({ label, items, current, onSelect }: { label: string; items: SectionNavItem[]; current: string; onSelect: (id: string) => void }) {
  const tabs = useTabsLayout();
  if (tabs)
    return <Tabs value={current} onValueChange={value => onSelect(String(value))}>
      <TabList aria-label={label}>{items.map(item => <Tab key={item.id} value={item.id}>{item.label}</Tab>)}</TabList>
      {items.map(item => <TabPanel key={item.id} value={item.id} className="mt-4 outline-none">{item.content}</TabPanel>)}
    </Tabs>;
  return <div className="grid items-start gap-6 md:grid-cols-[14rem_minmax(0,1fr)]">
    <nav aria-label={label} className="sticky top-20">
      <ul className="space-y-1">
        {items.map(item => {
          const active = item.id === current;
          return <li key={item.id}>
            <a href={`#${item.id}`} aria-current={active ? "true" : undefined}
              onClick={event => { event.preventDefault(); onSelect(item.id); }}
              className={cn("flex min-h-10 items-center border-s-2 px-3 text-sm font-medium outline-none hover:bg-primary-subtle focus-visible:ring-2 focus-visible:ring-ring",
                active ? "border-primary bg-primary-subtle text-brand-navy" : "border-transparent text-muted-foreground")}>
              {item.label}
            </a>
          </li>;
        })}
      </ul>
    </nav>
    <div className="min-w-0 space-y-6">{items.map(item => <Fragment key={item.id}>{item.content}</Fragment>)}</div>
  </div>;
}
