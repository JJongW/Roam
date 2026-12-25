"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Heart } from "lucide-react";
import { api } from "@/lib/api/client";
import { fairSubtitle, type FairEntry } from "@/lib/exhibition/fair-groups";
import { homeCopy } from "@/lib/copy/home";
import { label } from "@/lib/copy/v1";
import { SCREEN, track } from "@/lib/analytics/app-track";
import type { BrandHeartView } from "@/lib/brands/hearts";
import { loadGuestBrandHearts } from "@/lib/brands/guest-hearts";
import { loadBrandHearts, useBrandHeartStore } from "@/lib/stores/brand-hearts";
import { isHearted, useVisitStore } from "@/lib/stores/visit";

/**
 * 하트 남긴 브랜드가 나오는 박람회(UI 2-05).
 * - 로그인한 분: 계정 목록(GET /api/me/brand-hearts, 19 A, 11-17).
 * - 로그인 안 한 분: 이 브라우저의 하트(부스 하트의 대표 브랜드 + 브랜드 하트)로 공개 API를 부른다(12-13 Ted,
 *   lib/brands/guest-hearts.ts). 브랜드마다 가장 먼저 열리는 박람회 하나만 안다.
 * 못 불러오면 조용히 없다(홈을 막지 않는다).
 */
export function useHeartedBrands(signedIn: boolean | undefined) {
  const [bySlug, setBySlug] = useState<Record<string, string[]>>({});
  useEffect(() => {
    // undefined = 로그인 확인 전. 확인되면 그때 한 번 부른다.
    if (signedIn === undefined) return;
    let alive = true;
    const add = (out: Record<string, string[]>, slug: string, name: string) => {
      const list = (out[slug] ??= []);
      if (name && !list.includes(name)) list.push(name);
    };
    if (signedIn) {
      api
        .get<{ data: BrandHeartView[] }>("/api/me/brand-hearts")
        .then((r) => {
          if (!alive) return;
          const out: Record<string, string[]> = {};
          for (const v of r.data) for (const u of v.upcoming) add(out, u.exhibition.slug, v.name);
          setBySlug(out);
        })
        .catch(() => {});
    } else {
      loadBrandHearts();
      const records = useVisitStore.getState().records;
      loadGuestBrandHearts({
        heartedBoothIds: Object.keys(records).filter((id) => isHearted(records[id])),
        brandHeartIds: Object.keys(useBrandHeartStore.getState().hearts),
      })
        .then((brands) => {
          if (!alive) return;
          const out: Record<string, string[]> = {};
          for (const b of brands) if (b.next) add(out, b.next.fair.slug, b.name);
          setBySlug(out);
        })
        .catch(() => {});
    }
    return () => {
      alive = false;
    };
  }, [signedIn]);
  return { bySlug };
}

export function HeartedBrandCard({
  entry,
  names,
  today,
  signedIn,
}: {
  entry: FairEntry | null;
  names: string[];
  today: string;
  signedIn: boolean;
}) {
  const ok = !!entry && entry.openable && today <= entry.fair.endDate;
  useEffect(() => {
    if (ok)
      track("screen_view", {
        screen: SCREEN.homeLoggedIn,
        props: { brand_count: names.length, signed_in: signedIn },
      });
  }, [ok, names.length, signedIn]);
  if (!ok || !entry) return null;
  const { fair } = entry;
  return (
    <section className="flex flex-col gap-v2-x3">
      <h2 className="text-v2-t4 font-v2-bold text-v2-fg-neutral">{homeCopy.heartedFairsTitle}</h2>
      <div className="flex flex-col overflow-hidden rounded-v2-r4 bg-v2-bg-neutral-muted">
        {fair.coverImageUrl && (
          // eslint-disable-next-line @next/next/no-img-element -- 표지는 외부 주소가 제각각이라 next/image 도메인 목록에 다 넣을 수 없다
          <img src={fair.coverImageUrl} alt="" className="aspect-video w-full bg-v2-bg-neutral-weak object-cover" />
        )}
        <div className="flex flex-col gap-v2-x3 p-v2-x4">
          <div className="flex flex-col gap-v2-x0-5 font-v2-medium">
            <p className="text-v2-t7 font-v2-bold tracking-v2-card-title text-v2-fg-neutral">{fair.name}</p>
            <p className="text-v2-t3 text-v2-fg-neutral-muted">{fairSubtitle(entry, today)}</p>
          </div>
          <p className="text-v2-t3 font-v2-medium text-v2-fg-neutral-muted">{homeCopy.heartedBrands}</p>
          <ul className="flex flex-wrap gap-v2-x1-5">
            {names.slice(0, 3).map((n) => (
              <li
                key={n}
                className="flex items-center gap-v2-x1 rounded-v2-pill bg-v2-bg-brand-weak px-v2-x2 py-v2-x1 text-v2-t3 font-v2-medium text-v2-fg-neutral"
              >
                <Heart aria-hidden className="size-[var(--roam-v2-icon-size-sm)] fill-v2-fg-brand text-v2-fg-brand" />
                {n}
              </li>
            ))}
          </ul>
          <Link
            href={`/exhibitions/${fair.slug}/map`}
            className="flex min-h-v2-x11 items-center justify-center rounded-v2-r2 bg-v2-bg-brand-solid text-v2-t4 font-v2-bold text-v2-fg-on-brand-solid active:bg-v2-bg-brand-solid-pressed"
          >
            {label.seeMap}
          </Link>
        </div>
      </div>
    </section>
  );
}
