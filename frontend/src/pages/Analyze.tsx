import { useState } from "react";
import { useForm } from "react-hook-form";
import { useIsMutating } from "@tanstack/react-query";
import {
  Briefcase,
  CheckCircle2,
  ChevronRight,
  Download,
  Target,
} from "lucide-react";
import { downloadReport } from "../utils/html-report";
import { prioBg, prioColor, scoreBar, scoreColor } from "../utils/ui";
import { extractPdfText } from "../utils/file";
import { extractErrorMessage } from "../utils/error";
import { ScoreRing } from "../ring";
import { useToolForm } from "../hooks/useToolForm";
import { useAiMutations, AI_QUERY_KEYS } from "../hooks/useAiMutations";
import { useCachedResult } from "../hooks/useCachedResult";
import type { Analysis } from "../types";
import { Dropzone } from "../components/ui/Dropzone";
import { ErrorAlert } from "../components/ui/Feedback";
import { AnalyzeSkeleton } from "../components/ui/AnalyzeSkeleton";
import { Textarea } from "../components/ui/Textarea";

interface AnalyzeFormValues {
  jobDescription: string;
}

const Analyze = () => {
  const { file, error, setError, fileRef, handleFileChange, getDropzoneProps } =
    useToolForm();
  const { analyzeResumeMutation } = useAiMutations();
  const { mutate } = analyzeResumeMutation;
  const isPending =
    useIsMutating({ mutationKey: AI_QUERY_KEYS.resumeAnalysis }) > 0;

  const { result, clearResult } = useCachedResult<Analysis>(
    AI_QUERY_KEYS.resumeAnalysis,
  );

  const [isExtracting, setIsExtracting] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<AnalyzeFormValues>({
    defaultValues: {
      jobDescription: "",
    },
  });

  const isBusy = isExtracting || isPending;

  async function onSubmit(formData: AnalyzeFormValues) {
    if (isBusy) return;

    setError("");

    if (!file) {
      setError("Please upload your resume PDF.");
      return;
    }

    setIsExtracting(true);

    try {
      const resumeText = await extractPdfText(file);
      const cleanJd = formData.jobDescription.trim();

      clearResult();
      setIsExtracting(false);

      mutate(
        {
          resumeText,
          ...(cleanJd ? { jobDescription: cleanJd } : {}),
        },
        {
          onError: (err) => setError(extractErrorMessage(err)),
        },
      );
    } catch (err) {
      setIsExtracting(false);
      setError(extractErrorMessage(err));
    }
  }

  return (
    <div className="bg-page min-h-screen pt-20 px-4 md:px-8 pb-12">
      <div className="max-w-3xl mx-auto flex flex-col gap-4">
        <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
          <Dropzone
            file={file}
            loading={isBusy}
            fileRef={fileRef}
            getDropzoneProps={() => getDropzoneProps(isBusy)}
            handleFileChange={handleFileChange}
          />

          {!isBusy && (
            <div className="glass-card p-5 flex flex-col gap-2">
              <div className="flex items-center justify-between mb-1">
                <label
                  htmlFor="job-description"
                  className="text-xs text-white/60 font-semibold uppercase tracking-wider flex items-center gap-1.5"
                >
                  <Briefcase size={14} className="text-indigo-400" />
                  Target Job Description
                </label>
                <span className="text-[11px] text-white/60 font-medium px-2 py-0.5 rounded-full bg-white/5">
                  Optional
                </span>
              </div>
              <Textarea
                id="job-description"
                {...register("jobDescription", {
                  maxLength: {
                    value: 5000,
                    message: "Job description must be 5,000 characters or fewer.",
                  },
                })}
                rows={4}
                placeholder="Paste the job description here to score your resume against specific role requirements and keywords (or leave blank for a general ATS audit)..."
                error={errors.jobDescription?.message}
                className="resize-none"
              />
            </div>
          )}

          <ErrorAlert message={error} />

          {!isBusy && (
            <button
              type="submit"
              className="btn-primary py-3.5 rounded-xl text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer shadow-lg shadow-indigo-500/20"
            >
              <Target size={16} /> Analyze Resume
            </button>
          )}
        </form>

        {isBusy && <AnalyzeSkeleton />}

        {result && !isBusy && (
          <div className="glass-card p-6 flex items-start gap-6 flex-wrap animate-fade-in mt-2">
            <div className="relative flex items-center justify-center shrink-0">
              <ScoreRing score={result.atsScore} />
              <div className="absolute flex flex-col items-center">
                <span
                  className={`text-2xl font-black ${scoreColor(result.atsScore)}`}
                >
                  {result.atsScore}
                </span>
                <span className="text-[10px] text-white/60 font-bold tracking-wider">
                  ATS
                </span>
              </div>
            </div>

            <div className="flex-1 min-w-[250px]">
              <p className="font-semibold mb-1">Overall Analysis</p>
              <p className="text-white/60 text-sm leading-relaxed">
                {result.summary}
              </p>
            </div>

            <div className="w-full glass-card p-6 flex flex-col gap-5 mt-4">
              <p className="text-xs text-white/60 uppercase tracking-widest font-bold">
                Score Breakdown
              </p>
              {Object.entries(result.scoreBreakdown).map(([key, val]) => (
                <div className="flex flex-col gap-1.5" key={key}>
                  <div className="flex justify-between text-sm">
                    <span className="text-white/60 capitalize">{key}</span>
                    <span className={`font-semibold ${scoreColor(val.score)}`}>
                      {val.score} / 100
                    </span>
                  </div>
                  <div className="h-1.5 bg-white/8 rounded-full overflow-hidden">
                    <div
                      className={`h-full bg-gradient-to-r ${scoreBar(val.score)} rounded-full transition-all duration-1000 ease-out`}
                      style={{ width: `${val.score}%` }}
                    />
                  </div>
                  <p className="text-xs text-white/60">{val.feedback}</p>
                </div>
              ))}
            </div>

            <div className="w-full glass-card p-6 flex flex-col gap-3">
              <p className="text-xs text-white/60 uppercase tracking-widest font-bold">
                Strengths
              </p>
              {result.strengths.map((s, i) => (
                <div
                  key={`${i}-${s.slice(0, 20)}`}
                  className="flex items-start gap-2 text-sm text-white/60"
                >
                  <CheckCircle2
                    size={16}
                    className="text-emerald-400 shrink-0 mt-0.5"
                  />
                  <span>{s}</span>
                </div>
              ))}
            </div>

            <div className="w-full glass-card p-6 flex flex-col gap-4">
              <p className="text-xs text-white/60 uppercase tracking-widest font-bold">
                Actionable Suggestions
              </p>
              {result.suggestions.map((s, i) => (
                <div
                  key={`${i}-${s.category}`}
                  className={`p-4 rounded-xl border flex flex-col gap-2 transition-colors ${prioBg[s.priority]}`}
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-white/90">
                      {s.category}
                    </span>
                    <span
                      className={`text-[11px] font-bold uppercase tracking-widest px-2 py-0.5 rounded-full ${prioColor[s.priority]}`}
                    >
                      {s.priority} Priority
                    </span>
                  </div>
                  <p className="text-sm text-white/60">{s.issue}</p>
                  <div className="flex items-start gap-2 text-sm text-indigo-200 mt-1">
                    <ChevronRight
                      size={16}
                      className="shrink-0 mt-0.5 text-indigo-400"
                    />
                    <span className="font-medium">{s.recommendation}</span>
                  </div>
                </div>
              ))}

              <button
                type="button"
                onClick={() => downloadReport(result)}
                className="btn-primary mt-4 flex items-center justify-center gap-2 py-4 rounded-xl text-sm font-bold shadow-lg shadow-indigo-500/20 hover:shadow-indigo-500/40 transition-all cursor-pointer"
              >
                <Download size={18} /> Download Detailed Report
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default Analyze;