import { handleTagVerdict } from "@/lib/tags/verdict-route";

type Ctx = { params: Promise<{ id: string }> };

/** 사진 태그 판단(0083). 규칙은 브랜드 태그와 같다. */
export async function POST(req: Request, { params }: Ctx) {
  return handleTagVerdict(req, params, (repo, id, input, actor) => repo.setAssetTagVerdict(id, input, actor));
}
