require("dotenv").config();
const express = require("express");
const { OpenAI } = require("openai");
const { Client } = require("@notionhq/client");
const { parseTextToNotionBlocks } = require("./notion_helper");

const app = express();
app.use(express.json());

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
const notionClient = new Client({ auth: process.env.NOTION_TOKEN });

const PORT = process.env.PORT || 3000;

/**
 * Google Sheets webhook 요청 본문 유효성 검사
 * @param {object} body - req.body (webhook 페이로드)
 * @returns {{ valid: boolean, error?: string, data?: object }} 검증 결과 (valid가 false면 error 포함)
 *
 * 검증 규칙:
 * - id: 필수, 숫자 또는 숫자형 문자열 (노션 DB 연번으로 사용)
 * - title: 필수, 비어 있지 않은 문자열 (활동명)
 * - starContent: 필수, 비어 있지 않은 문자열 (AI 분석할 STAR 상세 내용)
 * - period: 선택, 시기 정보 (없으면 "미정")
 * - userKeywords: 선택, 쉼표 구분 키워드 (없으면 빈 배열)
 */
function validateWebhookBody(body) {
  if (!body || typeof body !== "object") {
    return { valid: false, error: "요청 본문이 없거나 객체가 아닙니다." };
  }

  const { id, period, title, starContent, userKeywords } = body;

  // id: 필수, 숫자 또는 숫자로 변환 가능한 문자열
  if (id === undefined || id === null || id === "") {
    return { valid: false, error: "연번(id)은 필수입니다." };
  }
  const idNum = Number(id);
  if (Number.isNaN(idNum) || !Number.isInteger(idNum) || idNum < 0) {
    return { valid: false, error: "연번(id)은 0 이상의 정수여야 합니다." };
  }

  // title: 필수, 비어 있지 않은 문자열
  if (title === undefined || title === null) {
    return { valid: false, error: "활동명(title)은 필수입니다." };
  }
  if (typeof title !== "string" || title.trim().length === 0) {
    return {
      valid: false,
      error: "활동명(title)은 비어 있지 않은 문자열이어야 합니다.",
    };
  }

  // starContent: 필수, 비어 있지 않은 문자열 (AI 분석에 사용)
  if (starContent === undefined || starContent === null) {
    return { valid: false, error: "상세내용(starContent)은 필수입니다." };
  }
  if (typeof starContent !== "string" || starContent.trim().length === 0) {
    return {
      valid: false,
      error: "상세내용(starContent)은 비어 있지 않은 문자열이어야 합니다.",
    };
  }

  return {
    valid: true,
    data: {
      id: idNum,
      period: period != null ? String(period).trim() || "미정" : "미정",
      title: title.trim(),
      starContent: starContent.trim(),
      userKeywords: userKeywords != null ? String(userKeywords) : "",
    },
  };
}

app.post("/webhook/google-sheets", async (req, res) => {
  try {
    // 1. 요청 본문 유효성 검사 → 실패 시 400 Bad Request 반환
    const validation = validateWebhookBody(req.body);
    if (!validation.valid) {
      console.warn("유효성 검사 실패:", validation.error);
      return res.status(400).json({ error: validation.error });
    }

    const { id, period, title, starContent, userKeywords } = validation.data;

    console.log(`--- 신규 생성 시작 (연번: ${id}) ---`);

    // 1. OpenAI 분석 실행
    const completion = await openai.chat.completions.create({
      model: "gpt-4o",
      messages: [
        {
          role: "system",
          content:
            "너는 IT 개발자의 경험 정리를 도와주는 전문 커리어 코치야. 사용자의 STAR 경험을 분석해서 가독성 있게 정리하고 핵심 역량을 뽑아줘야 해.",
        },
        {
          role: "user",
          content: `
              다음 개발 경험을 분석해줘:
              1. 제목: ${title}
              2. 상세내용: ${starContent}
              3. 사용자가 생각한 키워드: ${userKeywords}
  
              요청사항:
              - 상세내용을 S(상황), T(문제/과제), A(행동), R(결과) 단계별로 깔끔하게 요약해줘. 아래 예시 내용을 참고해서 형식을 맞춰줘. (마크다운 불렛 포인트 사용)
              예시 문장:
              S - 대학교 3학년 때...
              - 이 경험에서 느껴지는 핵심 직무 역량 키워드를 3개만 추가로 뽑아줘.
              - 결과는 JSON 형식이 아닌, 가독성 좋은 한글 텍스트로 응답해줘.
            `,
        },
      ],
    });

    const aiResult = completion.choices[0].message.content;
    const aiBlocks = parseTextToNotionBlocks(aiResult);

    // 2. 중복 확인 없이 바로 노션 페이지 생성
    // 연번: Text(rich_text), 활동명: Title, 시기: Select
    const newPage = await notionClient.pages.create({
      parent: { database_id: process.env.NOTION_DATABASE_ID },
      properties: {
        연번: {
          number: id,
        },
        활동명: {
          title: [{ text: { content: title } }],
        },
        시기: {
          select: { name: period },
        },
        기존키워드: {
          multi_select: userKeywords
            .split(",")
            .map((kw) => kw.trim())
            .filter(Boolean)
            .map((name) => ({ name })),
        },
      },
      children: [
        {
          object: "block",
          type: "heading_2",
          heading_2: {
            rich_text: [{ text: { content: "🤖 AI STAR 분석 결과" } }],
          },
        },
        ...aiBlocks,
      ],
    });

    console.log(`--- ✅ 노션 페이지 생성 완료 (ID: ${newPage.id}) ---`);
    res.status(200).json({ message: "성공", pageId: newPage.id });
  } catch (error) {
    console.error("서버 오류 상세:", error);
    res.status(500).send("Internal Server Error");
  }
});

app.listen(PORT, () => console.log(`🚀 서버 실행 중: 포트 ${PORT}`));
