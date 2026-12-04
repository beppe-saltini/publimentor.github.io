import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { z } from "zod";
import { ANTHROPIC_HAIKU_MODEL, responseText } from "@/lib/anthropic-models";
import { claudeJsonFormat } from "@/lib/claude-schema";
import { withLiveModel } from "@/lib/model-resolver";

const keywordsSchema = z.object({ keywords: z.array(z.string()) });

export const dynamic = "force-dynamic";

const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
const ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages";

const requestSchema = z.object({
  text: z.string().min(20, "Text must be at least 20 characters").max(10000),
});

export async function POST(request: Request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (!ANTHROPIC_API_KEY) {
      return NextResponse.json({ error: "AI service not configured" }, { status: 503 });
    }

    const body = await request.json();
    const parseResult = requestSchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: parseResult.error.issues[0].message },
        { status: 400 }
      );
    }

    const { text } = parseResult.data;

    const { response } = await withLiveModel(ANTHROPIC_HAIKU_MODEL, ANTHROPIC_API_KEY, (model) =>
      fetch(ANTHROPIC_API_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": ANTHROPIC_API_KEY,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model,
          max_tokens: 300,
          output_config: { format: claudeJsonFormat(keywordsSchema) },
          messages: [
            {
              role: "user",
              content: `Extract 5-10 specific research keywords from the following text. Focus on scientific terms, methodologies, diseases, genes, proteins, or topics that would be useful for finding peer reviewers.

Return a JSON object {"keywords": [...]} with 5-10 strings.

Text:
${text}`,
            },
          ],
        }),
        signal: AbortSignal.timeout(15000),
      })
    );

    if (!response.ok) {
      const err = await response.text();
      console.error("[SuggestKeywords] API error:", err);
      return NextResponse.json({ error: "AI service error" }, { status: 502 });
    }

    const data = await response.json();
    const content = responseText(data) || "[]";
    try {
      const parsed = keywordsSchema.safeParse(JSON.parse(content));
      if (parsed.success) {
        return NextResponse.json({ keywords: parsed.data.keywords.map((k) => k.trim()).filter(Boolean).slice(0, 10) });
      }
    } catch {
      /* fall through to the lenient parser */
    }

    const jsonMatch = content.match(/\[[\s\S]*\]/);
    if (!jsonMatch) {
      return NextResponse.json({ keywords: [] });
    }

    const keywords: string[] = JSON.parse(jsonMatch[0])
      .filter((k: unknown) => typeof k === "string" && k.trim().length > 0)
      .map((k: string) => k.trim())
      .slice(0, 15);

    return NextResponse.json({ keywords });
  } catch (error) {
    console.error("[SuggestKeywords] Error:", error);
    return NextResponse.json({ error: "Failed to suggest keywords" }, { status: 500 });
  }
}
