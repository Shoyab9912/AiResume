import { AuthenticatedRequest } from "../middlewares/auth.middleware.js";
import asyncHandler from "../utils/asyncHandler.js";
import {
  BadRequestError,
  ForbiddenError,
  UnauthorizedError,
} from "../utils/errors.js";
import { User } from "../models/user.model.js";
import { GoogleGenAI, type Part } from "@google/genai";
import OpenAI from "openai";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import {
  ResumeAnalyserSystemInstruction,
  ResumeAnalyserUserPrompt,
  JobMatcherSystemInstruction,
  JobMatcherUserPrompt,
  InterviewSystemInstruction,
  InterviewUserPrompt,
  BuildResumeSystemInstruction,
  BuildResumeUserPrompt,
} from "../config/prompt.js";
import {
  AnalyzeResumeBody,
  GenerateInterviewBody,
  JobMatcherBody,
  BuildResumeBody,
} from "../validators/resume.validator.js";
import {
  ResumeAnalysisSchema,
  JobMatchSchema,
  InterviewSchema,
  BuiltResumeSchema,
} from "../validators/ai-response.validator.js";
import { env } from "../config/env.js";

const ai = new GoogleGenAI({
  apiKey: env.GOOGLE_API_KEY!,
});
const GEMINI_MODEL = "gemini-3.6-flash";
const GEMINI_TIMEOUT_MS = 22000;

const groq = new OpenAI({
  apiKey: env.GROQ_API_KEY!,
  baseURL: "https://api.groq.com/openai/v1",
});

const GROQ_MODEL = "openai/gpt-oss-20b";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (isRecord(err) && typeof err.message === "string") return err.message;
  return String(err);
}

function getErrorStatus(err: unknown): number | undefined {
  if (!isRecord(err)) return undefined;

  if (typeof err.status === "number") return err.status;
  if (typeof err.statusCode === "number") return err.statusCode;
  if (isRecord(err.error) && typeof err.error.code === "number") {
    return err.error.code;
  }

  const match = getErrorMessage(err).match(/\b(400|429|503)\b/);
  return match ? Number(match[1]) : undefined;
}

async function callGroqFallback(systemInstruction: string, userText: string) {
  const completion = await groq.chat.completions.create(
    {
      model: GROQ_MODEL,
      messages: [
        { role: "system", content: systemInstruction },
        { role: "user", content: userText },
      ],
      response_format: { type: "json_object" },
      temperature: 0.2,
    },
    {
      timeout: 15000,
    },
  );

  const content = completion.choices[0]?.message?.content?.trim();

  if (!content) {
    throw new ApiError(502, "Groq returned an empty response");
  }

  return JSON.parse(content);
}

async function callModel(
  systemInstruction: string,
  userText: string,
  resumeText?: string,
) {
  const combinedText = resumeText
    ? `${userText}\n\nRESUME TEXT:\n${resumeText}`
    : userText;

  const parts: Part[] = [{ text: combinedText }];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);

  try {
    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      config: {
        systemInstruction,
        responseMimeType: "application/json",
        thinkingConfig: { thinkingBudget: 0 },
        abortSignal: controller.signal,
      },
      contents: [{ role: "user", parts }],
    });

    clearTimeout(timer);

    const rawText = response.text?.trim();
    if (!rawText) throw new ApiError(502, "AI returned empty response");
    return JSON.parse(rawText);
  } catch (primaryErr: unknown) {
    clearTimeout(timer);

    const status = getErrorStatus(primaryErr);
    const isOverloadedOrTimeout =
      controller.signal.aborted || status === 503 || status === 429;

    if (isOverloadedOrTimeout) {
      console.warn(
        "[AI] Gemini busy or timed out. Triggering free Groq fallback...",
      );
      try {
        return await callGroqFallback(systemInstruction, combinedText);
      } catch (fallbackErr: unknown) {
        console.error("[Groq Fallback Error]:", fallbackErr);
        throw new ApiError(
          503,
          "All AI services are currently busy. Please try again shortly.",
        );
      }
    }

    throw mapGeminiError(primaryErr);
  }
}

function mapGeminiError(err: unknown): ApiError {
  const code = getErrorStatus(err);

  if (code === 503) {
    return new ApiError(
      503,
      "AI service is currently busy. Please try again in a moment.",
    );
  }

  if (code === 429) {
    return new ApiError(
      429,
      "Too many requests right now. Please try again shortly.",
    );
  }

  if (code === 400) {
    return new BadRequestError(
      "The request data could not be processed. Please check your input and try again.",
    );
  }

  return new ApiError(502, "AI service failed to respond. Please try again.");
}

async function reserveQuotaOrThrow(userId?: string): Promise<{
  userId: string;
  usedFreeCredit: boolean;
}> {
  if (!userId) {
    throw new UnauthorizedError("User session is invalid or expired");
  }

  const now = new Date();

  const proUser = await User.findOne({
    _id: userId,
    subscription: { $gt: now },
  })
    .select("_id")
    .lean();

  if (proUser) {
    return { userId: proUser._id.toString(), usedFreeCredit: false };
  }

  const freeUser = await User.findOneAndUpdate(
    {
      _id: userId,
      $or: [{ subscription: null }, { subscription: { $lte: now } }],
      freeRequestsUsed: { $lt: 3 },
    },
    { $inc: { freeRequestsUsed: 1 } },
    { returnDocument: "after" },
  )
    .select("_id")
    .lean();

  if (!freeUser) {
    const exists = await User.exists({ _id: userId });
    if (!exists) {
      throw new UnauthorizedError("User session is invalid or expired");
    }
    throw new ForbiddenError("Free request limit reached");
  }

  return { userId: freeUser._id.toString(), usedFreeCredit: true };
}

async function refundFreeCreditIfUsed(userId: string, usedFreeCredit: boolean) {
  if (usedFreeCredit) {
    await User.findOneAndUpdate(
      { _id: userId, freeRequestsUsed: { $gt: 0 } },
      { $inc: { freeRequestsUsed: -1 } },
    );
  }
}

export const analyzeResume = asyncHandler(
  async (req: AuthenticatedRequest, res) => {
    const { resumeText, jobDescription } = req.body as AnalyzeResumeBody;

    const { userId, usedFreeCredit } = await reserveQuotaOrThrow(
      req.user?._id?.toString(),
    );

    try {
      const userPrompt = ResumeAnalyserUserPrompt(jobDescription);

      const parsed = await callModel(
        ResumeAnalyserSystemInstruction,
        userPrompt,
        resumeText,
      );

      const result = ResumeAnalysisSchema.safeParse(parsed);

      if (!result.success) {
        throw new ApiError(
          500,
          "AI response failed validation",
          {},
          {
            issues: result.error.issues,
          },
        );
      }

      return res
        .status(200)
        .json(
          new ApiResponse(200, "Resume analyzed successfully", result.data),
        );
    } catch (error: unknown) {
      await refundFreeCreditIfUsed(userId, usedFreeCredit);
      throw error;
    }
  },
);

export const jobMatcher = asyncHandler(
  async (req: AuthenticatedRequest, res) => {
    const data = req.body as JobMatcherBody;

    const { userId, usedFreeCredit } = await reserveQuotaOrThrow(
      req.user?._id?.toString(),
    );

    try {
      const userPrompt = JobMatcherUserPrompt(
        data.mode,
        data.skills,
        data.experience,
      );

      const parsed = await callModel(
        JobMatcherSystemInstruction,
        userPrompt,
        data.mode === "resume" ? data.resumeText : undefined,
      );

      const result = JobMatchSchema.safeParse(parsed);

      if (!result.success) {
        throw new ApiError(
          500,
          "AI response failed validation",
          {},
          {
            issues: result.error.issues,
          },
        );
      }

      return res
        .status(200)
        .json(new ApiResponse(200, "jobs fetched successfully", result.data));
    } catch (error: unknown) {
      await refundFreeCreditIfUsed(userId, usedFreeCredit);
      throw error;
    }
  },
);

export const generateInterview = asyncHandler(
  async (req: AuthenticatedRequest, res) => {
    const data = req.body as GenerateInterviewBody;

    const { userId, usedFreeCredit } = await reserveQuotaOrThrow(
      req.user?._id?.toString(),
    );

    try {
      const userPrompt = InterviewUserPrompt(
        data.mode,
        data.skills,
        data.experience,
      );

      const parsed = await callModel(
        InterviewSystemInstruction(data.round),
        userPrompt,
        data.mode === "resume" ? data.resumeText : undefined,
      );

      const result = InterviewSchema.safeParse(parsed);

      if (!result.success) {
        throw new ApiError(
          500,
          "AI response failed validation",
          {},
          {
            issues: result.error.issues,
          },
        );
      }

      return res
        .status(200)
        .json(
          new ApiResponse(
            200,
            "Interview questions generated successfully",
            result.data,
          ),
        );
    } catch (error: unknown) {
      await refundFreeCreditIfUsed(userId, usedFreeCredit);
      throw error;
    }
  },
);

export const buildResume = asyncHandler(
  async (req: AuthenticatedRequest, res) => {
    const data = req.body as BuildResumeBody;

    const { userId, usedFreeCredit } = await reserveQuotaOrThrow(
      req.user?._id?.toString(),
    );

    try {
      const userPrompt = BuildResumeUserPrompt(data.mode, data.formData);

      const parsed = await callModel(
        BuildResumeSystemInstruction(data.mode),
        userPrompt,
        data.mode === "improve" ? data.resumeText : undefined,
      );

      const result = BuiltResumeSchema.safeParse(parsed);

      if (!result.success) {
        throw new ApiError(
          500,
          "AI response failed validation",
          {},
          {
            issues: result.error.issues,
          },
        );
      }

      return res
        .status(200)
        .json(new ApiResponse(200, "Resume built successfully", result.data));
    } catch (error: unknown) {
      await refundFreeCreditIfUsed(userId, usedFreeCredit);
      throw error;
    }
  },
);