export const MAX_RESUME_BYTES = 5 * 1024 * 1024;
export const MAX_RESUME_CHARS = 15000;
export const MIN_RESUME_CHARS = 100;

export function validateResumeFile(file: File): string | null {
  if (file.size === 0) {
    return "The selected file is empty.";
  }

  const isPdf =
    file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");

  if (!isPdf) {
    return "Please upload a PDF file.";
  }

  if (file.size > MAX_RESUME_BYTES) {
    return "File size should be less than 5MB.";
  }

  return null;
}