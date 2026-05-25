export async function extractDCPassDetails(fileBase64: string, mimeType: string) {
  const response = await fetch("/api/gemini/extract", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ fileBase64, mimeType }),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    if (errorData.isQuotaExceeded || errorData.error === "QUOTA_EXCEEDED" || response.status === 429) {
      const err = new Error(errorData.message || "You have exceeded your Gemini free-tier daily API quota limit. Standard billing settings or waiting will reset it.");
      (err as any).isQuotaExceeded = true;
      throw err;
    }
    throw new Error(errorData.error || `Failed to extract DC Pass details. Server returned status ${response.status}`);
  }

  return await response.json();
}

