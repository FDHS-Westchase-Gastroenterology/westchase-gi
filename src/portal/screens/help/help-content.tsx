"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { ChevronDown, Search } from "@/design/icons";
import {
  Accordion,
  AccordionHeader,
  AccordionItem,
  AccordionPanel,
  AccordionTrigger,
} from "@/design/ui/accordion";
import { Button } from "@/design/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/design/ui/empty";
import { Input } from "@/design/ui/input";
import type { StaffRole } from "@/platform/session/roles";
import { HelpAnswer } from "@/portal/parts/shell/help-button";
import {
  HELP_GROUPS,
  HELP_TOPICS,
  HELP_TOPIC_ALIASES,
  helpTopicText,
  helpTopicVisible,
} from "@/portal/parts/shell/help-topics";
import type { HelpGroup, HelpTopic } from "@/portal/parts/shell/help-topics";

import { HelpSample } from "./help-samples";

import "./help.css";

/* The Help page's topics (issue #358, Figma U4). Search narrows them across
   titles and answers; each topic opens in place (HIG Disclosure controls)
   to its answer, a live sample that cannot be pressed, and the way to the
   screen it is about. A topic's id is its URL fragment, so a help button's
   "Open in Help ›" or a link from another page lands with it open. */

const QUERY_MAX = 80;

function topicMatches(topic: Readonly<HelpTopic>, words: readonly string[]): boolean {
  const text = helpTopicText(topic);
  return words.every((word) => text.includes(word));
}

function resolveTopicId(hash: string): string {
  const id = decodeURIComponent(hash.replace(/^#/, ""));
  return HELP_TOPIC_ALIASES.get(id) ?? id;
}

function HelpTopicRow({
  topic,
  onOpenChange,
}: Readonly<{ topic: HelpTopic; onOpenChange: (open: boolean) => void }>) {
  return (
    <AccordionItem
      value={topic.id}
      onOpenChange={onOpenChange}
      render={<li id={topic.id} />}
      className="scroll-mt-6"
      data-testid="help-topic"
    >
      <AccordionHeader className="[font:inherit]">
        <AccordionTrigger className="wgi-help-summary" data-help-trigger={topic.id}>
          <span>{topic.title}</span>
          <ChevronDown className="wgi-help-chevron" aria-hidden="true" />
        </AccordionTrigger>
      </AccordionHeader>
      <AccordionPanel>
        <div
          className="flex flex-col items-start gap-3 px-[1.125rem] pb-[1.125rem] text-[0.875rem] leading-[1.45] text-wgi-name"
          data-testid="help-topic-detail"
        >
          <HelpAnswer topic={topic} className="max-w-[44rem]" />
          <HelpSample sample={topic.sample} />
          <Link
            href={topic.show.href}
            className="rounded-[4px] text-[0.875rem] font-medium text-wgi-link underline-offset-[2px] hover:underline"
          >
            {topic.show.label} ›
          </Link>
        </div>
      </AccordionPanel>
    </AccordionItem>
  );
}

export function HelpContent({
  role,
  children,
}: Readonly<{ role: StaffRole; children: ReactNode }>) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string[]>([]);
  const rootRef = useRef<HTMLDivElement>(null);

  const visible = HELP_TOPICS.filter((topic) => helpTopicVisible(topic, role));
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matching = visible.filter((topic) => topicMatches(topic, words));
  const groups: { group: HelpGroup; topics: HelpTopic[] }[] = [];
  for (const group of HELP_GROUPS) {
    const topics = matching.filter((topic) => topic.group === group.id);
    if (topics.length > 0) groups.push({ group, topics });
  }

  // A fragment names a topic to open: on arrival, and when a link on this page changes it.
  useEffect(() => {
    function openFromHash() {
      const id = resolveTopicId(window.location.hash);
      const topic = HELP_TOPICS.find((candidate) => candidate.id === id);
      if (topic === undefined || !helpTopicVisible(topic, role)) return;
      setQuery("");
      setOpen((current) => (current.includes(id) ? current : [...current, id]));
      requestAnimationFrame(() => {
        const row = document.getElementById(id);
        row?.scrollIntoView({ block: "start" });
        rootRef.current
          ?.querySelector<HTMLElement>(`[data-help-trigger="${CSS.escape(id)}"]`)
          ?.focus({ preventScroll: true });
      });
    }
    openFromHash();
    window.addEventListener("hashchange", openFromHash);
    return () => {
      window.removeEventListener("hashchange", openFromHash);
    };
  }, [role]);

  /* The address names the topic opened last, so it can be shared. */
  function nameInAddress(id: string, next: boolean) {
    const url = new URL(window.location.href);
    if (next) url.hash = id;
    else if (resolveTopicId(url.hash) === id) url.hash = "";
    window.history.replaceState(window.history.state, "", url);
  }

  const announcement =
    words.length === 0
      ? ""
      : matching.length === 0
        ? "No topics match"
        : `${String(matching.length)} ${matching.length === 1 ? "topic" : "topics"}`;

  return (
    <div ref={rootRef} className="wgi-help">
      <header className="wgi-help-head">
        <h1 id="help-heading" className="wgi-help-title">
          Help
        </h1>
        <search>
          <label className="wgi-help-search">
            <Search width={18} height={18} aria-hidden="true" />
            <Input
              type="search"
              motion="none"
              value={query}
              placeholder="Search help"
              aria-label="Search help"
              maxLength={QUERY_MAX}
              autoComplete="off"
              spellCheck={false}
              data-testid="help-search"
              onChange={(event) => {
                setQuery(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape" && query !== "") {
                  event.preventDefault();
                  setQuery("");
                }
              }}
            />
          </label>
        </search>
      </header>
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22.5rem]">
        {groups.length === 0 ? (
          <div className="flex min-w-0 flex-col gap-4">
            <Empty className="rounded-2xl border border-wgi-rule bg-white" data-testid="help-empty">
              <EmptyHeader>
                <EmptyTitle>No topics match</EmptyTitle>
                <EmptyDescription>
                  Try a shorter word, such as “book”, “hours” or “call”.
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setQuery("");
                    rootRef.current?.querySelector<HTMLElement>('input[type="search"]')?.focus();
                  }}
                >
                  Clear search
                </Button>
              </EmptyContent>
            </Empty>
          </div>
        ) : (
          <Accordion
            className="flex min-w-0 flex-col gap-4"
            multiple
            hiddenUntilFound
            value={open}
            onValueChange={setOpen}
          >
            {groups.map(({ group, topics }) => (
              <section
                key={group.id}
                className="flex flex-col gap-2"
                aria-labelledby={`help-group-${group.id}`}
                data-help-group={group.id}
              >
                <h2 id={`help-group-${group.id}`} className="wgi-help-band">
                  {group.label}
                </h2>
                <ul className="divide-y divide-wgi-rule overflow-hidden rounded-2xl border border-wgi-rule bg-white">
                  {topics.map((topic) => (
                    <HelpTopicRow
                      key={topic.id}
                      topic={topic}
                      onOpenChange={(next) => {
                        nameInAddress(topic.id, next);
                      }}
                    />
                  ))}
                </ul>
              </section>
            ))}
          </Accordion>
        )}
        <aside className="flex min-w-0 flex-col gap-4" aria-label="More help">
          {children}
        </aside>
      </div>
    </div>
  );
}
