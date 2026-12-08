// iOS UI 12-05 "다음 박람회에도 나와요": 공개된 것만(진행 예정 박람회는 빼기), 가장 먼저 열리는 참가 하나, 썸네일 순서.
import { describe, expect, it } from "vitest";
import { nextFairView } from "./next-fair";
import type { Repository } from "@/lib/repositories/types";
import type { ProfileField, UpcomingParticipation } from "@/lib/types";

const fair = (id: string, start: string, end = start) => ({ id, slug: id, name: `${id} 페어`, venue: "코엑스", startDate: start, endDate: end });
const up = (
  exhibitorId: string,
  f: ReturnType<typeof fair>,
  booth?: UpcomingParticipation["booth"],
  displayName = `브랜드 ${exhibitorId}`,
): UpcomingParticipation => ({ exhibitorId, participantId: `${exhibitorId}-${f.id}`, displayName, exhibition: f, booth });

const photos = (exhibitorId: string, paths: string[]): ProfileField => ({
  id: `ex:${exhibitorId}:photos`,
  exhibitorId,
  participantId: null,
  field: "photos",
  value: paths.map((path) => ({ path })),
  sources: [],
  status: "reviewed",
  verifiedAt: "t",
  actor: null,
  createdAt: "t",
  updatedAt: "t",
});

function repoWith(o: {
  upcoming: UpcomingParticipation[];
  open: string[];
  names?: Record<string, string>;
  photoFields?: Record<string, ProfileField>;
  permissions?: Record<string, { status: "granted"; allowedUse: string[] }>;
}) {
  const asked: string[][] = [];
  const repo = {
    listUpcomingParticipations: async (ids: string[]) => {
      asked.push(ids);
      return o.upcoming.filter((u) => ids.includes(u.exhibitorId));
    },
    openExhibitionIds: async (ids: string[]) => new Set(ids.filter((id) => o.open.includes(id))),
    getExhibitorNames: async (ids: string[]) => Object.fromEntries(ids.map((id) => [id, o.names?.[id] ?? ""])),
    listBrandPhotoSources: async () => ({ photos: o.photoFields ?? {}, permissions: o.permissions ?? {} }),
  } as unknown as Repository;
  return { repo, asked };
}

const today = "2026-12-08";

describe("nextFairView", () => {
  it("가장 먼저 열리는 열린 박람회 하나, 부스 번호와 주최 측 사진", async () => {
    const { repo } = repoWith({
      upcoming: [
        up("a", fair("late", "2027-03-01"), { id: "b_late", code: "C10", name: "A", images: ["https://img/late.jpg"] }),
        up("a", fair("hometabledeco", "2026-12-18", "2026-12-21"), { id: "b_h", code: "A07", name: "A", images: ["https://img/a07.jpg"] }),
      ],
      open: ["late", "hometabledeco"],
    });
    const v = await nextFairView(repo, ["a"], { today });
    expect(v).toEqual({
      today,
      brands: [
        {
          brandId: "a",
          name: "브랜드 a",
          fair: { slug: "hometabledeco", name: "hometabledeco 페어", startDate: "2026-12-18", endDate: "2026-12-21" },
          booth: { id: "b_h", code: "A07" },
          thumbnailUrl: "https://img/a07.jpg",
        },
      ],
    });
  });

  it("지도 없는 진행 예정 박람회는 브랜드를 드러내지 않고, 다음 열린 박람회가 있으면 그걸 준다", async () => {
    const { repo } = repoWith({
      upcoming: [up("a", fair("dim", "2026-12-10")), up("a", fair("open", "2027-01-10")), up("b", fair("dim", "2026-12-10"))],
      open: ["open"],
    });
    const v = await nextFairView(repo, ["a", "b"], { today });
    expect(v.brands.map((b) => [b.brandId, b.fair.slug])).toEqual([["a", "open"]]);
  });

  it("exclude로 지금 보는 박람회는 뺀다(오늘 끝나는 박람회)", async () => {
    const { repo } = repoWith({ upcoming: [up("a", fair("ending", "2026-12-05", today))], open: ["ending"] });
    expect((await nextFairView(repo, ["a"], { today, excludeFair: "ending" })).brands).toEqual([]);
    expect((await nextFairView(repo, ["a"], { today })).brands).toHaveLength(1);
  });

  it("부스 배정 전이면 booth null, 사진도 없으면 thumbnailUrl null, 표기 이름이 비면 브랜드 이름", async () => {
    const { repo } = repoWith({
      upcoming: [up("a", fair("open", "2027-01-10"), undefined, " ")],
      open: ["open"],
      names: { a: "대표 이름" },
    });
    const [b] = (await nextFairView(repo, ["a"], { today })).brands;
    expect(b).toMatchObject({ name: "대표 이름", booth: null, thumbnailUrl: null });
  });

  it("브랜드 사진이 주최 측 사진보다 먼저", async () => {
    const { repo } = repoWith({
      upcoming: [up("a", fair("open", "2027-01-10"), { id: "b1", name: "A", images: ["https://img/org.jpg"] })],
      open: ["open"],
      photoFields: { a: photos("a", ["https://img/brand.jpg"]) },
      permissions: { "a-open": { status: "granted", allowedUse: ["sent-photo"] } },
    });
    const [b] = (await nextFairView(repo, ["a"], { today })).brands;
    expect(b.thumbnailUrl).toBe("https://img/brand.jpg");
    expect(b.booth).toEqual({ id: "b1", code: null });
  });

  it("허락이 없어도 사람이 확인한 브랜드 사진이 먼저(Ted 12-08 기준)", async () => {
    const { repo } = repoWith({
      upcoming: [up("a", fair("open", "2027-01-10"), { id: "b1", name: "A", images: ["https://img/org.jpg"] })],
      open: ["open"],
      photoFields: { a: photos("a", ["https://img/brand.jpg"]) },
    });
    expect((await nextFairView(repo, ["a"], { today })).brands[0].thumbnailUrl).toBe("https://img/brand.jpg");
  });

  it("주최 측에서 모은 사진 칸(collected)은 브랜드 사진이 아니라 주최 측 부스 사진", async () => {
    const { repo } = repoWith({
      upcoming: [up("a", fair("open", "2027-01-10"), { id: "b1", name: "A", images: ["https://img/org.jpg"] })],
      open: ["open"],
      photoFields: { a: { ...photos("a", ["https://img/brand.jpg"]), status: "collected" } },
    });
    expect((await nextFairView(repo, ["a"], { today })).brands[0].thumbnailUrl).toBe("https://img/org.jpg");
  });

  it("같은 id는 한 번만, 30개까지만 묻는다", async () => {
    const { repo, asked } = repoWith({ upcoming: [], open: [] });
    await nextFairView(repo, [...Array.from({ length: 40 }, (_, i) => `x${i}`), "x0"], { today });
    expect(asked[0]).toHaveLength(30);
  });
});
