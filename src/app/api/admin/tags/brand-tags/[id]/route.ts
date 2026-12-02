import { handleTagVerdict } from "@/lib/tags/verdict-route";

type Ctx = { params: Promise<{ id: string }> };

/** 브랜드 태그 판단(0083): 처음으로, 맞음, 아님, 다른 태그로 바꾸기. 아님도 지우지 않고 남긴다. */
export async function POST(req: Request, { params }: Ctx) {
  return handleTagVerdict(req, params, (repo, id, input, actor) => repo.setBrandTagVerdict(id, input, actor));
}
