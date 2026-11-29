import { useState, useRef, useCallback } from "react";
import { validateResumeFile } from "../utils/validateResumeFile";
import type { DropzoneHandlers } from "../components/ui/Dropzone";


export function useToolForm() {
  const [mode, setMode] = useState<"manual" | "resume" | "improve">("manual");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement | null>(null);

  const handleFileChange = useCallback((f: File): boolean => {
    const validationError = validateResumeFile(f);
    if (validationError) {
      setFile(null);
      setError(validationError);
      return false;
    }

    setError("");
    setFile(f);
    return true;
  }, []);

  const getDropzoneProps = useCallback(
    (loading = false): DropzoneHandlers => ({
      onDragOver: (e) => {
        e.preventDefault();
      },
      onDrop: (e) => {
        e.preventDefault();
        if (loading) return;
        const f = e.dataTransfer.files?.[0];
        if (f) handleFileChange(f);
      },
      onClick: () => {
        if (loading) return;
        fileRef.current?.click();
      },
    }),
    [handleFileChange],
  );

  return {
    mode,
    setMode,
    file,
    setFile,
    error,
    setError,
    fileRef,
    handleFileChange,
    getDropzoneProps,
  };
}