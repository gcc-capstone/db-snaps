// Calls to the backend's Google Drive endpoints.

export type DriveUploadResult = { ok: true; webViewLink: string } | { ok: false; error: string }

// Uploads a test file to the user's Motus Snapshots folder in Google Drive.
export async function uploadTestSnapshot(): Promise<DriveUploadResult> {
  try {
    const response = await fetch('/api/drive/test-upload', { method: 'POST' })
    if (response.status === 409) {
      return { ok: false, error: 'Google Drive is not connected' }
    }
    if (!response.ok) {
      return { ok: false, error: `backend returned ${response.status}` }
    }
    const body = (await response.json()) as { webViewLink: string }
    return { ok: true, webViewLink: body.webViewLink }
  } catch {
    return { ok: false, error: 'backend is not running' }
  }
}
