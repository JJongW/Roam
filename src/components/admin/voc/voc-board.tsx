"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { VOC_INBOX_LIMIT, type TopicGroup } from "@/lib/voc/view";
import { VocInbox, type VocInboxItem } from "./voc-inbox";

/**
 * VOC 첫 화면(PRD 인터뷰 9): 의견이 30건까지는 받은함(시안 A), 넘으면 주제 묶음(시안 B)이 먼저.
 * 주제는 AI가 빈칸일 때 붙인다(맥 VOC 워커). 묶음을 누르면 그 원문 목록이 받은함 모양으로 열린다.
 * 묶음 이름과 건수는 원문 목록에서 센다. 이어진 결정은 아직 잇는 표가 없어 보이지 않는다.
 */
export function VocBoard({ items, groups }: { items: VocInboxItem[]; groups: TopicGroup[] }) {
  const topicsFirst = items.length > VOC_INBOX_LIMIT;
  const [view, setView] = useState<"topics" | "inbox">(topicsFirst ? "topics" : "inbox");
  const [topic, setTopic] = useState<string | null>(null);
  const picked = topic ? groups.find((g) => g.topic === topic) : null;
  const pickedItems = picked ? items.filter((i) => picked.ids.includes(i.feedback.id)) : [];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2" role="tablist">
        <TabButton on={view === "topics"} onClick={() => setView("topics")}>
          주제 묶음
        </TabButton>
        <TabButton
          on={view === "inbox"}
          onClick={() => {
            setView("inbox");
            setTopic(null);
          }}
        >
          받은함
        </TabButton>
        <span className="text-xs text-muted-foreground">
          {topicsFirst ? `${VOC_INBOX_LIMIT}건이 넘어 주제 묶음을 먼저 보여요` : `${VOC_INBOX_LIMIT}건까지는 받은함을 먼저 보여요`}
        </span>
      </div>

      {view === "inbox" ? (
        <VocInbox items={items.slice(0, VOC_INBOX_LIMIT)} />
      ) : picked ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => setTopic(null)}>
              주제 묶음으로
            </Button>
            <h2 className="font-semibold">
              {picked.topic}, 원문 {picked.ids.length}건
            </h2>
          </div>
          <VocInbox key={picked.topic} items={pickedItems} />
        </div>
      ) : groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">기록 없음. 의견이 들어오면 주제별로 묶여요.</p>
      ) : (
        <ul className="grid gap-2 md:grid-cols-2">
          {groups.map((g) => (
            <li key={g.topic}>
              <button
                type="button"
                onClick={() => setTopic(g.topic)}
                className="flex w-full min-w-0 flex-col gap-2 rounded-xl border border-border bg-card p-3 text-left hover:bg-secondary/60"
              >
                <span className="flex items-baseline gap-2">
                  <span className="min-w-0 flex-1 break-words font-semibold">{g.topic}</span>
                  <span className="tabular-nums text-lg font-bold">{g.ids.length}</span>
                </span>
                <span className="flex flex-wrap gap-1.5 text-xs text-muted-foreground">
                  {g.sources.map((s) => (
                    <span key={s.name} className="rounded-full bg-secondary px-2 py-0.5">
                      {s.name} {s.count}
                    </span>
                  ))}
                </span>
                <FairBars fairs={g.fairs} total={g.ids.length} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function TabButton({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={on}
      onClick={onClick}
      className={cn("rounded-full px-3 py-1 text-sm", on ? "bg-foreground text-background" : "bg-secondary text-foreground")}
    >
      {children}
    </button>
  );
}

/** 행사별 건수 막대(시안 B). 막대 길이는 그 묶음 안의 비율이다. */
function FairBars({ fairs, total }: { fairs: TopicGroup["fairs"]; total: number }) {
  return (
    <span className="block space-y-1">
      {fairs.map((f) => (
        <span key={f.name} className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)_auto] items-center gap-2 text-xs">
          <span className="truncate text-muted-foreground">{f.name}</span>
          <span className="h-1.5 rounded-full bg-secondary">
            <span className="block h-1.5 rounded-full bg-primary" style={{ width: `${Math.round((f.count / total) * 100)}%` }} />
          </span>
          <span className="tabular-nums">{f.count}</span>
        </span>
      ))}
    </span>
  );
}
