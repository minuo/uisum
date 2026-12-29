import { apiError, apiOk } from "@/lib/http";
import { ensureSubjectAlias, readSubjectId } from "@/lib/subject";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const subjectId = readSubjectId(request);
  if (!subjectId) return apiError(request, 400, "INVALID_PARAM", "缺少合法 subject_id Cookie");
  await ensureSubjectAlias(subjectId);
  const alias = await prisma.subjectAlias.findUnique({ where: { aliasId: subjectId } });
  return apiOk(request, {
    subject_id: subjectId,
    canonical_subject_id: alias?.canonicalSubjectId ?? subjectId,
  });
}
