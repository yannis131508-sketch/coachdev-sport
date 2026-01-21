const API_BASE = "http://127.0.0.1:8000";

async function unwrap(r: Response) {
  if (!r.ok) throw new Error(await r.text());
  return r.json();
}

export async function health() {
  return unwrap(await fetch(`${API_BASE}/health`));
}

export async function listActivities() {
  return unwrap(await fetch(`${API_BASE}/activities`));
}

export async function getActivity(id: string) {
  return unwrap(await fetch(`${API_BASE}/activities/${id}`));
}

export async function importActivity(file: File) {
  const fd = new FormData();
  fd.append("file", file);
  return unwrap(await fetch(`${API_BASE}/import`, { method: "POST", body: fd }));
}

export async function getStory(activityId?: string | null) {
  const url = activityId ? `${API_BASE}/analytics/story?activity_id=${encodeURIComponent(activityId)}` : `${API_BASE}/analytics/story`;
  return unwrap(await fetch(url));
}
